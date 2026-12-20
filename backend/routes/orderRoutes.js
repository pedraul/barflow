import { Router } from 'express'
import { pool, query } from '../config/database.js'
import { branchScopeForOrder, mapOrder } from './helpers.js'
import { logAudit, getClientIp } from '../utils/audit.js'
import { createOrderCore, restockOrderItems, addItemsToOrder } from '../services/orderService.js'
import authMiddleware from '../middleware/authMiddleware.js'
import roleMiddleware from '../middleware/roleMiddleware.js'
import { getBranchContext } from '../middleware/branchContext.js'
import {
  actorOf, closeOpenWork, logServed, mapWork, orderWorkSql, paymentMethodSql, statusSinceSql, toIso, WORK_STAGES, paidSql } from '../services/orderWork.js'
import { scanTable } from '../services/tableService.js'
import { getOrderHistory, orderLabel, recordOrderEvent } from '../services/orderHistory.js'
import { buildReceiptDocument } from '../services/receiptDocument.js'
import { needsWaiterConfirmation, tableRegisteredSql } from '../services/paymentService.js'
import { productPictureSql } from '../utils/productImage.js'

const router = Router()

const isWaiter = (req) => String(req.user?.role || '').toLowerCase() === 'waiter'
// Only the owner and managers see an order's full history (who did what, and when).
// Everyone else still sees who is on it right now (preparing, serving, who placed it).
const seesOrderHistory = (req) => ['owner', 'manager'].includes(String(req.user?.role || '').toLowerCase())

// Shared SELECT that joins order items so the response always includes `items`
function ordersSelect(where = '', params = []) {
  return {
    text: `
      SELECT o.*, order_waiter.full_name AS waiter_name, order_branch.name AS branch_name, ${orderWorkSql('o')} AS work,
        ${statusSinceSql('o')} AS status_since, ${paymentMethodSql('o')} AS payment_method, ${paidSql('o')} AS is_paid, (
        SELECT COALESCE(json_agg(json_build_object(
          'productId', oi.product_id, 'image', ${productPictureSql('p')},
          'name', p.name,
          'quantity', oi.quantity,
          'price', oi.unit_price,
          'lineTotal', oi.line_total
        )), '[]')
        FROM order_items oi JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id = o.id
      ) AS items
      FROM orders o
      LEFT JOIN users order_waiter ON order_waiter.id = o.user_id
      LEFT JOIN branches order_branch ON order_branch.id = o.branch_id
      ${where}
      ORDER BY o.created_at DESC
    `,
    params,
  }
}

// GET /api/orders?status=&source=&branchId=&from=&to=&table=
// Returns orders for the current user's business only.
router.get('/', authMiddleware, async (req, res) => {
  const { status, source, branchId, from, to, table } = req.query
  try {
    let scope
    try {
      scope = await getBranchContext(req, { requestedBranchId: branchId, allowOwnerAll: true })
    } catch (error) {
      if (String(req.user?.role || '').toLowerCase() !== 'waiter' || branchId || !req.user?.businessId) {
        throw error
      }
      const { rows: branches } = await query(
        `SELECT id FROM branches
         WHERE business_id = $1 AND COALESCE(is_active, TRUE) = TRUE
         ORDER BY (LOWER(name) = 'main branch') DESC, created_at ASC
         LIMIT 1`,
        [req.user.businessId]
      )
      if (!branches.length) throw error
      scope = { businessId: req.user.businessId, branchId: branches[0].id }
      await query(
        'UPDATE users SET branch_id = $1 WHERE id = $2 AND business_id = $3',
        [scope.branchId, req.user.id, req.user.businessId]
      )
    }
    const clauses = [`o.business_id = $${1}`]
    const params = [scope.businessId]
    let idx = 2
    if (scope.branchId) {
      clauses.push(`o.branch_id = $${idx++}`)
      params.push(scope.branchId)
    }
    if (status) {
      clauses.push(`o.status = $${idx++}`)
      params.push(status)
    }
    if (source) {
      clauses.push(`o.source = $${idx++}`)
      params.push(source)
    }
    if (branchId && !scope.branchId && String(branchId).toLowerCase() !== 'all') {
      clauses.push(`o.branch_id = $${idx++}`)
      params.push(branchId)
    }
    if (table) {
      clauses.push(`o.table_name = $${idx++}`)
      params.push(table)
    }
    if (from) {
      clauses.push(`o.created_at >= $${idx++}`)
      params.push(from)
    }
    if (to) {
      clauses.push(`o.created_at <= $${idx++}`)
      params.push(to)
    }
    const where = `WHERE ${clauses.join(' AND ')}`
    const { text, params: p } = ordersSelect(where, params)
    const { rows } = await query(text, p)
    res.json(rows.map(mapOrder))
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

// GET /api/orders/tables
// Read-only list of the dining tables in the caller's branch, so waiters can
// pick the table an order is for. A waiter gets only the tables assigned to them.
// (Declared before /:id so it isn't shadowed.)
router.get('/tables', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: false })
    const waiterOnly = isWaiter(req) ? req.user.id : null
    const { rows } = await query(
      `SELECT t.id, t.table_number, t.waiter_id, u.full_name AS waiter_name
       FROM dining_tables t
       LEFT JOIN users u ON u.id = t.waiter_id AND u.is_active = TRUE
       WHERE t.business_id = $1 AND t.branch_id = $2
         AND ($3::uuid IS NULL OR t.waiter_id = $3)
       ORDER BY t.table_number`,
      [scope.businessId, scope.branchId, waiterOnly]
    )
    res.json(rows.map((row) => ({
      id: row.id,
      tableNumber: row.table_number,
      waiterId: row.waiter_name ? row.waiter_id : null,
      waiterName: row.waiter_name || '',
    })))
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

// Payment states of an order, for the tracking screens.
const PAYMENT_STATE_SQL = `
  CASE
    WHEN o.status = 'Paid' AND o.payment_confirmed_at IS NOT NULL THEN 'confirmed'
    WHEN o.status = 'Paid' THEN 'awaiting_waiter'
    WHEN EXISTS (
      SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.paid_at IS NULL AND p.method = 'cash'
        AND COALESCE(p.provider_status, 'PENDING') NOT IN ('FAILED', 'TF', 'CANCELLED')
    ) THEN 'cash_pending'
    WHEN EXISTS (
      SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.paid_at IS NULL
        AND COALESCE(p.provider_status, 'PENDING') NOT IN ('FAILED', 'TF', 'CANCELLED')
    ) THEN 'provider_pending'
    ELSE 'unpaid'
  END`

/**
 * GET /api/orders/tracking?branchId=&finished=1
 * View only (manager, owner): every order still in progress (new, preparing, ready, served
 * but unpaid, paid but not yet confirmed by the table's waiter) with who is working on it
 * and since when. finished=1 adds today's paid / cancelled orders.
 */
router.get('/tracking', authMiddleware, roleMiddleware('manager', 'owner'), async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const withFinished = ['1', 'true', 'yes'].includes(String(req.query.finished || '').toLowerCase())
    const { rows } = await query(
      `SELECT o.id, o.order_number, o.table_number, o.table_name, o.status, o.source, o.station, o.order_type,
              o.total_amount, o.created_at, o.completed_at, o.payment_confirmed_at, o.user_id, o.branch_id,
              u.full_name AS waiter_name, b.name AS branch_name,
              confirmer.full_name AS payment_confirmed_by_name,
              (SELECT MAX(h.created_at) FROM order_status_history h
                WHERE h.order_id = o.id AND h.status = o.status::text) AS status_since,
              ${PAYMENT_STATE_SQL} AS payment_state,
              ${paymentMethodSql('o')} AS payment_method, ${paidSql('o')} AS is_paid,
              ${tableRegisteredSql('o')} AS table_registered,
              ${orderWorkSql('o')} AS work,
              (
                SELECT COALESCE(json_agg(json_build_object('productId', oi.product_id, 'image', ${productPictureSql('p')}, 'name', p.name, 'quantity', oi.quantity, 'category', p.category,
                  'price', oi.unit_price, 'lineTotal', oi.line_total)), '[]')
                FROM order_items oi JOIN products p ON p.id = oi.product_id
                WHERE oi.order_id = o.id
              ) AS items
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       LEFT JOIN users confirmer ON confirmer.id = o.payment_confirmed_by
       LEFT JOIN branches b ON b.id = o.branch_id
       WHERE o.business_id = $1
         AND ($2::uuid IS NULL OR o.branch_id = $2)
         AND (
           o.status IN ('Open', 'Preparing', 'Ready', 'Served')
           OR (o.status = 'Paid' AND o.payment_confirmed_at IS NULL)
           OR ($3::boolean AND o.status IN ('Paid', 'Cancelled') AND o.created_at >= date_trunc('day', NOW()))
         )
       ORDER BY o.created_at
       LIMIT 500`,
      [scope.businessId, scope.branchId, withFinished]
    )
    res.json({
      serverTime: new Date().toISOString(),
      orders: rows.map((o) => ({
        id: o.id,
        orderNumber: o.order_number,
        tableNumber: o.table_number,
        tableName: o.table_name,
        status: o.status,
        source: o.source,
        station: o.station,
        orderType: o.order_type,
        total: Number(o.total_amount) || 0,
        branchId: o.branch_id,
        branchName: o.branch_name || '',
        waiterId: o.user_id || null,
        waiterName: o.waiter_name || '',
        arrivedAt: toIso(o.created_at),
        statusSince: toIso(o.status_since) || toIso(o.created_at),
        completedAt: toIso(o.completed_at),
        paymentState: o.payment_state,
        paymentMethod: o.payment_method || null,
        paid: o.is_paid === true || o.status === 'Paid',
        // The table's waiter confirms this order's payment by scanning the table.
        waiterConfirms: needsWaiterConfirmation(o),
        paymentConfirmedAt: toIso(o.payment_confirmed_at),
        paymentConfirmedBy: o.payment_confirmed_by_name || '',
        items: (o.items || []).map((item) => ({
          productId: item.productId,
          image: item.image || null,
          name: item.name,
          quantity: Number(item.quantity),
          category: item.category || '',
          price: Number(item.price || 0),
          lineTotal: Number(item.lineTotal || item.price * item.quantity || 0),
        })),
        work: mapWork(o.work),
      })),
    })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

/**
 * GET /api/orders/work-log?from=&to=&branchId=&userId=&stage=&station=
 * Owner: who worked on which order, at which stage, when and for how long, plus a summary
 * per worker. Dates are ISO strings; the default is the last 7 days.
 */
router.get('/work-log', authMiddleware, roleMiddleware('owner'), async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const to = req.query.to ? new Date(req.query.to) : new Date()
    const from = req.query.from ? new Date(req.query.from) : new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000)
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from > to) {
      return res.status(400).json({ error: 'Choose a valid date range.' })
    }
    const uuid = (value) => (/^[0-9a-f-]{36}$/i.test(String(value || '')) ? String(value) : null)
    const stage = WORK_STAGES.includes(String(req.query.stage || '')) ? String(req.query.stage) : null
    const station = /^[a-z_]{2,20}$/.test(String(req.query.station || '')) ? String(req.query.station) : null

    const { rows } = await query(
      `SELECT w.id, w.station, w.stage, w.user_id, w.started_at, w.ended_at, w.note,
              COALESCE(u.full_name, w.user_name) AS user_name,
              COALESCE(w.user_role, u.role::text) AS user_role,
              EXTRACT(EPOCH FROM (COALESCE(w.ended_at, NOW()) - w.started_at))::bigint AS seconds,
              o.id AS order_id, o.order_number, o.table_number, o.table_name, o.status AS order_status,
              o.total_amount, o.source, b.name AS branch_name,
              (
                SELECT string_agg(p.name || ' ×' || TRIM(TO_CHAR(oi.quantity, 'FM999999990.###')), ', ' ORDER BY p.name)
                FROM order_items oi JOIN products p ON p.id = oi.product_id
                WHERE oi.order_id = o.id
              ) AS items_text
       FROM order_work_log w
       JOIN orders o ON o.id = w.order_id
       LEFT JOIN users u ON u.id = w.user_id
       LEFT JOIN branches b ON b.id = o.branch_id
       WHERE w.business_id = $1
         AND ($2::uuid IS NULL OR o.branch_id = $2)
         AND w.started_at >= $3 AND w.started_at <= $4
         AND ($5::uuid IS NULL OR w.user_id = $5)
         AND ($6::text IS NULL OR w.stage = $6)
         AND ($7::text IS NULL OR w.station = $7)
       ORDER BY w.started_at DESC
       LIMIT 2000`,
      [scope.businessId, scope.branchId, from.toISOString(), to.toISOString(), uuid(req.query.userId), stage, station]
    )

    const entries = rows.map((r) => ({
      id: r.id,
      station: r.station,
      stage: r.stage,
      userId: r.user_id || null,
      userName: r.user_name || (r.station === 'customer' ? 'Customer' : ''),
      userRole: r.user_role || '',
      startedAt: toIso(r.started_at),
      endedAt: toIso(r.ended_at),
      inProgress: !r.ended_at,
      seconds: Math.max(0, Number(r.seconds) || 0),
      note: r.note || '',
      orderId: r.order_id,
      orderNumber: r.order_number,
      tableNumber: r.table_number,
      tableName: r.table_name,
      orderStatus: r.order_status,
      orderTotal: Number(r.total_amount) || 0,
      orderSource: r.source,
      branchName: r.branch_name || '',
      items: r.items_text || '',
    }))

    // Per-worker summary. Instant events (taking / assignment) count, but carry no time.
    const byWorker = new Map()
    for (const e of entries) {
      if (!e.userId && !e.userName) continue
      const key = e.userId || `name:${e.userName}`
      if (!byWorker.has(key)) {
        byWorker.set(key, {
          userId: e.userId, userName: e.userName, userRole: e.userRole,
          orders: new Set(), entries: 0, stages: {},
        })
      }
      const w = byWorker.get(key)
      w.entries += 1
      w.orders.add(e.orderId)
      const s = (w.stages[e.stage] ||= { count: 0, seconds: 0, finished: 0, inProgress: 0 })
      s.count += 1
      if (e.inProgress) s.inProgress += 1
      else { s.finished += 1; s.seconds += e.seconds }
    }
    const summary = [...byWorker.values()].map((w) => ({
      ...w,
      orders: w.orders.size,
      stages: Object.fromEntries(Object.entries(w.stages).map(([key, value]) => [key, {
        ...value,
        averageSeconds: value.finished ? Math.round(value.seconds / value.finished) : 0,
      }])),
    })).sort((a, b) => b.entries - a.entries)

    const { rows: workers } = await query(
      `SELECT id, full_name, role FROM users
       WHERE business_id = $1 AND role <> 'owner' AND ($2::uuid IS NULL OR branch_id = $2 OR branch_id IS NULL)
       ORDER BY full_name`,
      [scope.businessId, scope.branchId]
    )

    res.json({
      from: from.toISOString(),
      to: to.toISOString(),
      entries,
      summary,
      workers: workers.map((u) => ({ id: u.id, name: u.full_name, role: u.role })),
      truncated: rows.length >= 2000,
    })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

/**
 * GET /api/orders/my-tables
 * The tables of the signed-in staff member's branch and what is happening at each.
 * A waiter sees only the tables assigned to them (a free table is taken by scanning its QR
 * code); branchTableCount says how many tables the branch has in all.
 */
router.get('/my-tables', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: false })
    const waiterOnly = isWaiter(req) ? req.user.id : null
    const { rows: countRows } = await query(
      'SELECT COUNT(*)::int AS count FROM dining_tables WHERE business_id = $1 AND branch_id = $2',
      [scope.businessId, scope.branchId]
    )
    const { rows } = await query(
      `SELECT t.id, t.table_number, t.waiter_id, t.waiter_assigned_at, t.waiter_assigned_via,
              CASE WHEN u.is_active THEN u.full_name END AS waiter_name, b.name AS branch_name,
              stats.active_orders, stats.unpaid_total, stats.awaiting_confirmation, stats.awaiting_paid
       FROM dining_tables t
       JOIN branches b ON b.id = t.branch_id
       LEFT JOIN users u ON u.id = t.waiter_id
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS active_orders,
                COALESCE(SUM(o.total_amount) FILTER (WHERE o.status <> 'Paid'), 0) AS unpaid_total,
                COUNT(*) FILTER (WHERE o.source = 'qr' AND o.payment_confirmed_at IS NULL AND (
                  o.status = 'Paid' OR EXISTS (
                    SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.paid_at IS NULL AND p.method = 'cash'
                      AND COALESCE(p.provider_status, 'PENDING') NOT IN ('FAILED', 'TF', 'CANCELLED')
                  )
                ))::int AS awaiting_confirmation,
                -- of those: already paid (the customer waits for the scan to see the receipt)
                COUNT(*) FILTER (WHERE o.source = 'qr' AND o.payment_confirmed_at IS NULL AND o.status = 'Paid')::int AS awaiting_paid
         FROM orders o
         WHERE o.business_id = t.business_id AND o.branch_id = t.branch_id
           AND o.table_number = t.table_number::text
           AND o.status <> 'Cancelled' AND (o.status <> 'Paid' OR o.payment_confirmed_at IS NULL)
           AND o.created_at > NOW() - INTERVAL '24 hours'
       ) stats ON TRUE
       WHERE t.business_id = $1 AND t.branch_id = $2
         AND ($3::uuid IS NULL OR (t.waiter_id = $3 AND u.is_active))
       ORDER BY t.table_number`,
      [scope.businessId, scope.branchId, waiterOnly]
    )
    const me = String(req.user?.id || '')
    res.json({
      branchId: scope.branchId,
      branchName: rows[0]?.branch_name || req.user?.branchName || '',
      branchTableCount: Number(countRows[0]?.count) || 0,
      tables: rows.map((t) => {
        const waiterId = t.waiter_name ? t.waiter_id : null
        return {
          id: t.id,
          tableNumber: t.table_number,
          waiterId,
          waiterName: t.waiter_name || '',
          mine: Boolean(waiterId) && String(waiterId) === me,
          assignedAt: toIso(t.waiter_assigned_at),
          assignedVia: waiterId ? t.waiter_assigned_via || null : null,
          activeOrders: Number(t.active_orders) || 0,
          unpaidTotal: Number(t.unpaid_total) || 0,
          awaitingConfirmation: Number(t.awaiting_confirmation) || 0,
          // Paid orders waiting for the scan; the rest of awaitingConfirmation is cash to collect.
          awaitingPaid: Number(t.awaiting_paid) || 0,
        }
      }),
    })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

/**
 * POST /api/orders/tables/scan
 * A waiter scanned a table's QR code. Body: { businessId, branchId, table, collectCashFor? }
 * (the first three come from the code). Takes a free table, receives its QR orders and
 * confirms the table's payments — see services/tableService.js.
 */
router.post('/tables/scan', authMiddleware, async (req, res) => {
  try {
    const { businessId, branchId, table, collectCashFor } = req.body || {}
    const result = await scanTable(req, { businessId, branchId, tableNumber: table, collectCashFor })
    res.json(result)
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

// GET /api/orders/:id
// Full order detail (header + line items) for any authenticated role.
router.get('/:id', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `SELECT o.*, order_waiter.full_name AS waiter_name, order_branch.name AS branch_name, ${orderWorkSql('o')} AS work,
         ${paymentMethodSql('o')} AS payment_method, ${paidSql('o')} AS is_paid, (
         SELECT COALESCE(json_agg(json_build_object(
           'productId', oi.product_id, 'image', ${productPictureSql('p')},
           'name', p.name,
           'quantity', oi.quantity,
           'price', oi.unit_price,
           'lineTotal', oi.line_total
         )), '[]')
         FROM order_items oi JOIN products p ON p.id = oi.product_id
         WHERE oi.order_id = o.id
       ) AS items
       FROM orders o
       LEFT JOIN users order_waiter ON order_waiter.id = o.user_id
      LEFT JOIN branches order_branch ON order_branch.id = o.branch_id
       WHERE o.id = $1 AND o.business_id = $2
         AND ($3::uuid IS NULL OR o.branch_id = $3)`,
      [req.params.id, scope.businessId, scope.branchId]
    )
    if (!rows.length) {
      return res.status(404).json({ error: 'Order not found' })
    }
    res.json(mapOrder(rows[0]))
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

const isOrderId = (value) => /^[0-9a-f-]{36}$/i.test(String(value))

// The order, if it belongs to the caller's business (and branch, for branch staff).
async function findOrderInScope(req) {
  if (!isOrderId(req.params.id)) return null
  const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
  const { rows } = await query(
    `SELECT id FROM orders WHERE id = $1 AND business_id = $2 AND ($3::uuid IS NULL OR branch_id = $3)`,
    [req.params.id, scope.businessId, scope.branchId]
  )
  return rows[0] || null
}

// GET /api/orders/:id/history — every action on the order: who did it and when (owner and
// managers only). Only for an order id: anything else (e.g. /waiter/history, declared further
// down) goes on to its own route.
router.get('/:id/history', (req, res, next) => (isOrderId(req.params.id) ? next() : next('route')), authMiddleware, async (req, res) => {
  try {
    if (!seesOrderHistory(req)) {
      return res.status(403).json({ error: 'Only the owner and managers can see an order\'s history.' })
    }
    const order = await findOrderInScope(req)
    if (!order) return res.status(404).json({ error: 'Order not found' })
    res.json({ orderId: order.id, history: await getOrderHistory(order.id) })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

// GET /api/orders/:id/receipt — the business's receipt for the order (staff view).
router.get('/:id/receipt', (req, res, next) => (isOrderId(req.params.id) ? next() : next('route')), authMiddleware, async (req, res) => {
  try {
    const order = await findOrderInScope(req)
    if (!order) return res.status(404).json({ error: 'Order not found' })
    res.json(await buildReceiptDocument(order.id, { withHistory: seesOrderHistory(req) }))
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

// POST /api/orders
// Generic order creation used by the Waiter flow (source defaults to 'waiter').
router.post('/', authMiddleware, async (req, res) => {
  const {
    customer,
    customerName,
    items = [],
    status = 'Open',
    source = 'waiter',
    orderType,
    paymentMethod,
    branchId: requestedBranchId,
  } = req.body

  let scope
  try {
    scope = await getBranchContext(req, { requestedBranchId, allowOwnerAll: false })
  } catch (error) {
    return res.status(error.statusCode || 403).json({ error: error.message })
  }
  const businessId = scope.businessId
  const branchId = scope.branchId

  // A waiter works only on the tables assigned to them. A table set up in the branch that is
  // free or another waiter's is refused (a free table is taken by scanning its QR code).
  if (isWaiter(req) && /^\d+$/.test(String(customer ?? '').trim())) {
    try {
      const { rows: tableRows } = await query(
        `SELECT t.waiter_id, CASE WHEN u.is_active THEN u.full_name END AS waiter_name
         FROM dining_tables t LEFT JOIN users u ON u.id = t.waiter_id
         WHERE t.business_id = $1 AND t.branch_id = $2 AND t.table_number = $3::integer`,
        [businessId, branchId, String(customer).trim()]
      )
      const table = tableRows[0]
      if (table && String(table.waiter_id || '') !== String(req.user.id)) {
        return res.status(403).json({
          error: table.waiter_name
            ? `Table ${String(customer).trim()} is ${table.waiter_name}'s table. Choose one of your tables, or ask a manager to give it to you.`
            : `Table ${String(customer).trim()} is not one of your tables yet. Scan its QR code on My tables to take it, or ask a manager.`,
          code: 'NOT_YOUR_TABLE',
        })
      }
    } catch (error) {
      return res.status(500).json({ error: error.message })
    }
  }

  try {
    // Quick dedupe protection: if the same waiter submits the same items
    // for the same table within a short window, return the existing order
    // to avoid duplicates from rapid clicks or retries.
    try {
      const productIds = items.map((i) => i.productId).filter(Boolean)
      if (productIds.length === items.length && items.length > 0) {
        const { rows: recent } = await query(
          `SELECT id FROM orders
           WHERE table_name = $1 AND user_id = $2 AND business_id = $3 AND branch_id = $4
             AND status IN ('Open','Preparing','Pending')
             AND created_at > NOW() - INTERVAL '10 seconds'
           ORDER BY created_at DESC LIMIT 1`,
          [customer, req.user?.id, businessId, branchId]
        )
        if (recent.length) {
          const recentOrderId = recent[0].id
          const { rows: existingItems } = await query('SELECT product_id, quantity FROM order_items WHERE order_id = $1', [recentOrderId])
          const incomingMap = new Map(items.map((it) => [Number(it.productId), Number(it.quantity)]))
          const existingMap = new Map(existingItems.map((it) => [Number(it.product_id), Number(it.quantity)]))
          let identical = true
          if (incomingMap.size !== existingMap.size) identical = false
          if (identical) {
            for (const [k, v] of incomingMap.entries()) {
              if (existingMap.get(k) !== v) { identical = false; break }
            }
          }
          if (identical) {
            const { rows: orderRows } = await query('SELECT * FROM orders WHERE id = $1', [recentOrderId])
            const existingOrder = orderRows[0]
            return res.status(200).json({ id: existingOrder.id, orderNumber: existingOrder.order_number, duplicatePrevented: true })
          }
        }
      }
    } catch (err) {
      console.error('Waiter dedupe check failed', err.message)
    }

    const created = await createOrderCore({
      businessId,
      branchId,
      tableName: customer,
      customerName: customerName || null,
      source,
      status,
      orderType,
      paymentMethod,
      items,
      req,
    })

    res.status(201).json(created)
  } catch (error) {
    const status = error.statusCode === 400 ? 400 : 500
    res.status(status).json({ error: error.message })
  }
})

// The order's flow. Payment has its own endpoints (operator mark-paid, the waiter's table scan),
// so 'Paid' is never a target here. A paid order can still move through the other steps (it may
// be paid before it is prepared): its payment stays, and once it is served it is 'Paid' again
// (paid and delivered = done). Cancelled is final.
const STATUS_FLOW = ['Open', 'Preparing', 'Ready', 'Served', 'Paid']
const STATUS_NAMES = { Open: 'New', Preparing: 'Preparing', Ready: 'Ready', Served: 'Served', Paid: 'Paid' }
// Who may move an order between which statuses ('all' = any status in the flow, either way).
// Kitchen and bar use their own screens (start / ready / undo), which track each station.
const STATUS_MOVERS = {
  owner: 'all',
  manager: 'all',
  operator: 'all',
  waiter: ['Ready', 'Served'],
}

/**
 * PATCH /api/orders/:id/status   body: { status: 'Open' | 'Preparing' | 'Ready' | 'Served' }
 * Moves an order to any step of its flow, forward or back, keeping the work log right:
 * back to New removes the preparation; back to Preparing reopens the stations' last part;
 * back to Ready removes the delivery; Ready closes open preparation; Served records who
 * delivered it. Every change is written to the order's history with who made it.
 */
router.patch('/:id/status', (req, res, next) => (isOrderId(req.params.id) ? next() : next('route')), authMiddleware, async (req, res) => {
  const target = String(req.body?.status || '').trim()
  const role = String(req.user?.role || '').toLowerCase()
  // 'Paid' is in the flow (a paid order can move on) but is never set here: payments do that.
  if (!STATUS_FLOW.includes(target) || target === 'Paid') {
    return res.status(400).json({ error: 'Status must be New, Preparing, Ready or Served. Use the payment buttons to mark an order paid.' })
  }
  const allowed = STATUS_MOVERS[role]
  if (!allowed) {
    return res.status(403).json({ error: ['kitchen', 'bar'].includes(role)
      ? 'Use the kitchen or bar screen to start, finish or undo your part of an order.'
      : 'Your role cannot change the status of orders.' })
  }

  let client = null
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    client = await pool.connect()
    await client.query('BEGIN')
    const { rows } = await client.query(
      `SELECT id, order_number, status FROM orders
       WHERE id = $1 AND business_id = $2 AND ($3::uuid IS NULL OR branch_id = $3)
       FOR UPDATE`,
      [req.params.id, scope.businessId, scope.branchId]
    )
    const order = rows[0]
    if (!order) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: 'Order not found in your branch.' })
    }
    const from = order.status
    if (!STATUS_FLOW.includes(from)) {
      await client.query('ROLLBACK')
      return res.status(409).json({ error: `Order ${order.order_number} is ${from}: its status can no longer be changed.` })
    }
    if (from === target) {
      await client.query('ROLLBACK')
      return res.json({ id: order.id, status: from, unchanged: true })
    }
    if (allowed !== 'all' && !(allowed.includes(from) && allowed.includes(target))) {
      await client.query('ROLLBACK')
      return res.status(403).json({ error: `Your role cannot move an order from ${STATUS_NAMES[from]} to ${STATUS_NAMES[target]}.` })
    }

    const actor = actorOf(req)
    const who = actor.userName || 'staff'
    const fromIdx = STATUS_FLOW.indexOf(from)
    const toIdx = STATUS_FLOW.indexOf(target)
    // Paid (the status, or a received payment) and now served: the order is done = 'Paid'.
    const { rows: paidRows } = await client.query(
      `SELECT ${paidSql('o')} AS paid FROM orders o WHERE o.id = $1`,
      [order.id]
    )
    const finalStatus = target === 'Served' && paidRows[0]?.paid === true ? 'Paid' : target
    if (toIdx > fromIdx) {
      // Forward: Ready closes the preparation still open; Served records the delivery.
      if (fromIdx < 2 && toIdx >= 2) {
        await client.query(
          `UPDATE order_work_log SET ended_at = GREATEST(started_at, NOW())
           WHERE order_id = $1 AND stage = 'preparing' AND ended_at IS NULL`,
          [order.id]
        )
      }
      if (toIdx === 3) await logServed(client, { orderId: order.id, actor, note: 'Delivered' })
    } else {
      // Back: undo what the later steps recorded.
      if (fromIdx >= 3 && toIdx < 3) {
        await client.query(`DELETE FROM order_work_log WHERE order_id = $1 AND stage = 'serving'`, [order.id])
      }
      if (fromIdx >= 2 && toIdx === 1) {
        // Each station's last part is open again.
        await client.query(
          `UPDATE order_work_log SET ended_at = NULL
           WHERE id IN (
             SELECT DISTINCT ON (station) id FROM order_work_log
             WHERE order_id = $1 AND stage = 'preparing'
             ORDER BY station, started_at DESC, created_at DESC
           )`,
          [order.id]
        )
      }
      if (toIdx === 0) {
        await client.query(`DELETE FROM order_work_log WHERE order_id = $1 AND stage = 'preparing'`, [order.id])
      }
    }
    await client.query('UPDATE orders SET status = $2 WHERE id = $1', [order.id, finalStatus])
    await recordOrderEvent(client, {
      orderId: order.id,
      status: finalStatus,
      by: who,
      note: target === 'Served' && toIdx > fromIdx
        ? `Delivered by ${who}`
        : `Status changed from ${STATUS_NAMES[from]} to ${STATUS_NAMES[target]} by ${who}`,
    })
    await client.query('COMMIT')

    await logAudit({
      userId: req.user?.id,
      actorName: who,
      action: `Changed ${await orderLabel(order.id)} from ${STATUS_NAMES[from]} to ${STATUS_NAMES[target]}`,
      targetModule: 'Orders',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
      metadata: { orderId: order.id, from, to: target },
    })

    res.json({ id: order.id, status: finalStatus, from })
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {})
    res.status(error.statusCode || 500).json({ error: error.message })
  } finally {
    client?.release()
  }
})

router.patch('/:id', authMiddleware, async (req, res) => {
  const { status } = req.body
  try {
    const scope = await getBranchContext(req)
    const result = await query(
      'UPDATE orders SET status = $1 WHERE id = $2 AND business_id = $3 AND ($4::uuid IS NULL OR branch_id = $4) RETURNING id',
      [status, req.params.id, scope.businessId, scope.branchId]
    )
    if (!result.rows.length) return res.status(404).json({ error: 'Order not found in your branch.' })

    await recordOrderEvent(null, {
      orderId: req.params.id,
      status,
      by: actorOf(req).userName || 'Staff',
      note: status === 'Served' ? `Delivered by ${actorOf(req).userName || 'staff'}` : `Status changed to ${status}`,
    }).catch(() => {})
    try {
      if (status === 'Served') await logServed(null, { orderId: req.params.id, actor: actorOf(req), note: 'Delivered' })
      else if (status === 'Cancelled') await closeOpenWork(null, req.params.id, `Order cancelled by ${actorOf(req).userName || 'staff'}`)
    } catch (workError) {
      console.error('[order work] status change not logged:', workError.message)
    }

    await logAudit({
      userId: req.user?.id,
      actorName: req.user?.full_name || req.user?.email || 'System',
      action: status === 'Served' ? `Delivered ${await orderLabel(req.params.id)}`
        : status === 'Cancelled' ? `Cancelled ${await orderLabel(req.params.id)}`
        : `Changed ${await orderLabel(req.params.id)} to ${status}`,
      targetModule: 'Orders',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
    })

    res.json({ id: req.params.id, status })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

/**
 * POST /api/orders/:id/add-items
 * Add additional items to an existing order. Items are added to order_items,
 * stock is deducted, and order totals are recalculated.
 * Body: { items: [{ productId, name, quantity, price }] }
 */
router.post('/:id/add-items', authMiddleware, async (req, res) => {
  const { id } = req.params
  const { items } = req.body

  if (!items || !Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: 'items array with products is required' })
  }

  try {
    const scope = await branchScopeForOrder(req, id)
    const result = await addItemsToOrder({
      orderId: id,
      items,
      req,
      businessId: scope.businessId,
      branchId: scope.branchId,
    })

    await logAudit({
      userId: req.user?.id,
      actorName: req.user?.full_name || req.user?.email || 'System',
      action: `Added ${items.length} item(s) to ${await orderLabel(id)}`,
      targetModule: 'Orders',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
    })

    res.json(result)
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

/**
 * PATCH /api/orders/:id/restock
 * Controlled inventory adjustment: restock selected items from an order,
 * update order totals, and record audit trail.
 * Body: { items: [{ productId, quantityToRestock }], reason: string }
 */
router.patch('/:id/restock', authMiddleware, async (req, res) => {
  const { id } = req.params
  const { items, reason } = req.body

  if (!items || !Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: 'items array with modifications is required' })
  }
  if (!reason || !reason.trim()) {
    return res.status(400).json({ error: 'Reason for restocking is required' })
  }

  try {
    const scope = await branchScopeForOrder(req, id)
    const result = await restockOrderItems({
      orderId: id,
      items,
      reason: reason.trim(),
      req,
      businessId: scope.businessId,
      branchId: scope.branchId,
    })

    await logAudit({
      userId: req.user?.id,
      actorName: req.user?.full_name || req.user?.email || 'System',
      action: `Returned ${items.length} item(s) of ${await orderLabel(id)} to stock: ${reason.trim()}`,
      targetModule: 'Orders',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
    })

    res.json({ id, ...result })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

router.delete('/:id', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req)
    const result = await query(
      'DELETE FROM orders WHERE id = $1 AND business_id = $2 AND branch_id = $3 RETURNING id, order_number, table_number',
      [req.params.id, scope.businessId, scope.branchId]
    )
    if (!result.rows.length) return res.status(404).json({ error: 'Order not found in your branch.' })

    await logAudit({
      userId: req.user?.id,
      actorName: req.user?.full_name || req.user?.email || 'System',
      action: `Deleted order ${result.rows[0].order_number}${result.rows[0].table_number ? ` (Table ${result.rows[0].table_number})` : ''}`,
      targetModule: 'Orders',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
    })

    res.json({ id: req.params.id })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

/**
 * GET /api/orders/waiter/history
 * Waiter's own order history with optional date filtering
 * Query: period=today|week|month|all&from=&to=
 */
router.get('/waiter/history', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const userId = req.user.id
    const { period = 'all', from, to } = req.query

    const dateClauses = []
    const params = [userId, scope.businessId, scope.branchId]
    let idx = 4

    if (from) {
      dateClauses.push(`o.created_at >= $${idx++}`)
      params.push(from)
    }
    if (to) {
      dateClauses.push(`o.created_at < $${idx++}`)
      params.push(to)
    }
    if (!from && !to && period !== 'all') {
      const now = new Date()
      let start = new Date()
      if (period === 'today') {
        start.setHours(0, 0, 0, 0)
      } else if (period === 'week') {
        start.setDate(now.getDate() - 7)
        start.setHours(0, 0, 0, 0)
      } else if (period === 'month') {
        start.setMonth(now.getMonth() - 1)
        start.setHours(0, 0, 0, 0)
      }
      dateClauses.push(`o.created_at >= $${idx++}`)
      params.push(start.toISOString())
    }

    const dateFilter = dateClauses.length ? `AND ${dateClauses.join(' AND ')}` : ''

    const { rows } = await query(
      `SELECT o.id, o.order_number, o.table_number, o.table_name, o.status, o.total_amount, o.created_at, o.source,
              o.station, o.order_type,
              u.full_name AS waiter_name,
              ${orderWorkSql('o')} AS work,
              ${statusSinceSql('o')} AS status_since,
              ${paymentMethodSql('o')} AS payment_method, ${paidSql('o')} AS is_paid,
              (
                SELECT COALESCE(json_agg(json_build_object(
                  'productId', p.id, 'image', ${productPictureSql('p')},
                  'name', p.name,
                  'quantity', oi.quantity,
                  'price', oi.unit_price,
                  'lineTotal', oi.line_total
                )), '[]')
                FROM order_items oi
                JOIN products p ON p.id = oi.product_id
                WHERE oi.order_id = o.id
              ) AS items
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       WHERE o.user_id = $1 AND o.source IN ('waiter', 'qr') AND o.business_id = $2
         AND ($3::uuid IS NULL OR o.branch_id = $3)
         ${dateFilter}
       ORDER BY o.created_at DESC`,
      params
    )

    const orders = rows.map((o) => ({
      id: o.id,
      orderNumber: o.order_number,
      tableNumber: o.table_number,
      waiterName: o.waiter_name || '',
      status: o.status,
      source: o.source,
      total: Number(o.total_amount) || 0,
      items: (o.items || []).map((item) => ({
        productId: item.productId,
        image: item.image || null,
        name: item.name,
        quantity: Number(item.quantity),
        price: Number(item.price),
        lineTotal: Number(item.lineTotal || item.price * item.quantity),
      })),
      createdAt: new Date(o.created_at).toISOString(),
      arrivedAt: toIso(o.created_at),
      customer: o.table_name || null,
      station: o.station || null,
      orderType: o.order_type || null,
      statusSince: toIso(o.status_since) || null,
      paymentMethod: o.payment_method || null,
      paid: o.is_paid === true || o.status === 'Paid',
      work: mapWork(o.work),
    }))

    const totalRevenue = orders.reduce((s, o) => s + o.total, 0)

    const orderIds = orders.map((o) => o.id)
    let refundTotal = 0
    if (orderIds.length) {
      const { rows: refundRows } = await query(
        `SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE order_id = ANY($1::uuid[]) AND status = 'approved'`,
        [orderIds]
      )
      refundTotal = Number(refundRows[0]?.total) || 0
    }
    const netRevenue = totalRevenue - refundTotal

    res.json({ orders, totalRevenue: netRevenue, totalOrders: orders.length })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

export default router
