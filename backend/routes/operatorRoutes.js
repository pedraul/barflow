import { Router } from 'express'
import { query, pool } from '../config/database.js'
import { generateQRCodeData } from '../services/qrService.js'
import { logAudit, getClientIp } from '../utils/audit.js'
import authMiddleware from '../middleware/authMiddleware.js'
import { getBranchContext } from '../middleware/branchContext.js'
import { resolveOrderStation } from '../utils/orderStation.js'
import { sealTransactionBy } from '../services/transactionLedger.js'
import { pictureAddress, productPictureSql } from '../utils/productImage.js'
import {
  actorOf, closeOpenWork, logServed, logWorkEvent, mapWork, orderWorkSql, paymentMethodSql, startWork, statusSinceSql, paidSql } from '../services/orderWork.js'
import { needsWaiterConfirmation, tableRegisteredSql } from '../services/paymentService.js'
import { orderLabel } from '../services/orderHistory.js'
import { branchScopeForOrder } from './helpers.js'

const router = Router()

/**
 * GET /api/operator/orders
* Get all QR-source orders for the operator dashboard
  */
router.get('/orders', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `SELECT o.id, o.order_number, o.table_number, o.order_type, o.status, o.source,
              o.total_amount, o.subtotal, o.tax_amount, o.created_at, o.station, o.user_id,
              u.full_name AS waiter_name,
              ${orderWorkSql('o')} AS work,
              ${statusSinceSql('o')} AS status_since,
              ${paymentMethodSql('o')} AS payment_method, ${paidSql('o')} AS is_paid,
              b.name AS business_name,
              b.contact_phone AS business_phone,
              b.contact_email AS business_email,
              b.address AS business_address,
              b.city AS business_city,
              b.country AS business_country,
              b.description AS business_description,
              b.registration_code AS business_registration_code,
              (
                SELECT COALESCE(json_agg(json_build_object(
                  'productId', oi.product_id,
                  'name', p.name,
                  'quantity', oi.quantity,
                  'price', oi.unit_price,
                  'lineTotal', oi.line_total,
                  'imageUrl', ${productPictureSql('p')},
                  'category', p.category
                )), '[]')
                FROM order_items oi
                JOIN products p ON p.id = oi.product_id
                WHERE oi.order_id = o.id
              ) AS items
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       LEFT JOIN businesses b ON b.id = o.business_id
       WHERE o.source IN ('qr', 'waiter') AND o.business_id = $1
         AND ($2::uuid IS NULL OR o.branch_id = $2)
       ORDER BY o.created_at DESC`,
      [scope.businessId, scope.branchId]
    )

    res.json(rows.map((o) => ({ ...mapOperatorOrder(o, req), source: o.source })))
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

/**
 * GET /api/operator/orders/active
* Get all active (Open/Preparing/Paid) QR orders for the operator
  */
router.get('/orders/active', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `SELECT o.id, o.order_number, o.table_number, o.status, 
              o.total_amount, o.created_at, o.station, o.user_id,
              u.full_name AS waiter_name,
              (
                SELECT COALESCE(json_agg(json_build_object(
                  'productId', oi.product_id,
                  'name', p.name,
                  'quantity', oi.quantity,
                  'price', oi.unit_price
                )), '[]')
                FROM order_items oi
                JOIN products p ON p.id = oi.product_id
                WHERE oi.order_id = o.id
              ) AS items
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       WHERE o.source IN ('qr', 'waiter') AND o.status IN ('Open', 'Preparing', 'Paid') AND o.business_id = $1
         AND ($2::uuid IS NULL OR o.branch_id = $2)
       ORDER BY o.created_at ASC`,
      [scope.businessId, scope.branchId]
    )

    res.json(rows.map((o) => mapOperatorOrder(o, req)))
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

/**
 * PATCH /api/operator/orders/:id/route
 * Operator routes order to kitchen or bar
 * Body: { destination: 'kitchen'|'bar' }
 */
router.patch('/orders/:id/route', authMiddleware, async (req, res) => {
  const { destination } = req.body
  const { id } = req.params
  const currentBusinessId = req.user.businessId

  if (!destination || !['kitchen', 'bar', 'both'].includes(destination)) {
    return res.status(400).json({ error: 'Destination must be "kitchen", "bar", or "both"' })
  }

   try {
    const before = await query('SELECT id, status, station, source, order_type FROM orders WHERE id = $1 AND business_id = $2', [id, currentBusinessId])
    console.log('[ROUTE] order before:', before.rows[0])
    if (!before.rows.length || !['qr', 'waiter'].includes(before.rows[0].source)) {
      return res.status(404).json({ error: 'Order not found in your business' })
    }

    const { rows: itemCategories } = await query(
      `SELECT p.category FROM order_items oi
       JOIN products p ON p.id = oi.product_id
       WHERE oi.order_id = $1`,
      [id]
    )
    const routedStation = resolveOrderStation(itemCategories.map((item) => item.category), before.rows[0].order_type)

    const result = await query(
      `UPDATE orders SET station = $2 WHERE id = $1 AND source IN ('qr', 'waiter') AND business_id = $3 RETURNING id`,
      [id, routedStation, currentBusinessId]
    )
    console.log('[ROUTE] update result rows:', result.rows.length, 'destination:', routedStation)

    if (!result.rows.length) {
      return res.status(404).json({ error: 'Order not found in your business' })
    }

    const currentStatusRow = await query('SELECT status FROM orders WHERE id = $1', [id])
    await query(
      `INSERT INTO order_status_history (order_id, status, changed_by, note)
       VALUES ($1, $2, $3, 'Routed to ' || $4 || ' (station updated)')`,
       [id, currentStatusRow.rows[0].status, req.user?.full_name || req.user?.email || 'operator', routedStation]
    )

await logAudit({
       userId: req.user?.id,
       actorName: req.user?.full_name || req.user?.email || 'Operator',
       action: `Routed ${await orderLabel(id)} to ${routedStation}`,
       targetModule: 'Orders',
       ipAddress: getClientIp(req),
       businessId: req.user?.businessId,
     })

    const updated = await query('SELECT status, station FROM orders WHERE id = $1', [id])
    console.log('[ROUTE] order after:', updated.rows[0])
    res.json({ id, status: updated.rows[0]?.status, destination: routedStation, station: updated.rows[0]?.station })
  } catch (error) {
    console.error('[ROUTE] error:', error)
    res.status(500).json({ error: error.message })
  }
})

/**
 * PATCH /api/operator/orders/:id/status
 * Update order status (Ready, Served, Cancelled)
 * Body: { status: 'Ready'|'Served'|'Cancelled' }
 */
router.patch('/orders/:id/status', authMiddleware, async (req, res) => {
  const { status } = req.body
  const { id } = req.params
  const currentBusinessId = req.user.businessId

  const validStatuses = ['Ready', 'Served', 'Cancelled']
  if (!status || !validStatuses.includes(status)) {
    return res.status(400).json({ error: `Status must be one of: ${validStatuses.join(', ')}. Use the payment endpoint to mark an order paid.` })
  }

  try {
    // A paid order (paid before it was delivered) that is now served is done: it stays 'Paid'.
    const result = await query(
      `UPDATE orders o SET status = CASE WHEN $1 = 'Served' AND ${paidSql('o')} THEN 'Paid'::order_status ELSE $1::order_status END
       WHERE o.id = $2 AND o.business_id = $3 RETURNING o.id, o.status`,
      [status, id, currentBusinessId]
    )
    if (!result.rows.length) {
      return res.status(404).json({ error: 'Order not found in your business' })
    }

    const actor = actorOf(req)
    // "Delivered by …" for a delivery: anyone can pick an order up, so it says who did.
    await query(
      `INSERT INTO order_status_history (order_id, status, changed_by, note)
       VALUES ($1, $2, $3, $4)`,
      [id, status, actor.userName || 'staff', status === 'Served'
        ? `Delivered by ${actor.userName || 'staff'}`
        : `Status updated to ${status} by ${actor.userName || 'staff'}`]
    )
    // Work log: who delivered it (and how long it waited after being ready), or a cancellation.
    try {
      if (status === 'Served') await logServed(null, { orderId: id, actor, note: 'Picked up and delivered' })
      else if (status === 'Cancelled') await closeOpenWork(null, id, `Order cancelled by ${actor.userName || 'staff'}`)
    } catch (workError) {
      console.error('[order work] status change not logged:', workError.message)
    }

await logAudit({
       userId: req.user?.id,
       actorName: req.user?.full_name || req.user?.email || 'Staff',
       action: status === 'Served' ? `Delivered ${await orderLabel(id)}`
         : status === 'Cancelled' ? `Cancelled ${await orderLabel(id)}`
         : `Changed ${await orderLabel(id)} to ${status}`,
       targetModule: 'Orders',
       ipAddress: getClientIp(req),
       businessId: req.user?.businessId,
     })

    res.json({ id, status: result.rows[0].status })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

/**
  * GET /api/operator/orders/ready
  * Get all Ready orders for the operator to print receipts
  */
router.get('/orders/ready', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `SELECT o.id, o.order_number, o.table_number, o.order_type, o.status, o.source,
              o.total_amount, o.subtotal, o.tax_amount, o.created_at, o.station, o.user_id,
              u.full_name AS waiter_name,
              (
                SELECT COALESCE(json_agg(json_build_object(
                  'productId', oi.product_id,
                  'name', p.name,
                  'quantity', oi.quantity,
                  'price', oi.unit_price,
                  'lineTotal', oi.line_total,
                  'imageUrl', ${productPictureSql('p')},
                  'category', p.category
                )), '[]')
                FROM order_items oi
                JOIN products p ON p.id = oi.product_id
                WHERE oi.order_id = o.id
              ) AS items
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       WHERE o.status = 'Ready' AND o.source IN ('qr', 'waiter') AND o.business_id = $1
         AND ($2::uuid IS NULL OR o.branch_id = $2)
       ORDER BY o.created_at ASC`,
      [scope.businessId, scope.branchId]
    )

    res.json(rows.map((o) => ({ ...mapOperatorOrder(o, req), source: o.source, waiterId: o.user_id })))
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

/**
  * POST /api/operator/orders/:id/mark-paid
  * Operator marks an order as paid
  */
router.post('/orders/:id/mark-paid', authMiddleware, async (req, res) => {
  const { id } = req.params
  const method = String(req.body.method || '').trim().toLowerCase()
  if (!['cash', 'card'].includes(method)) {
    return res.status(400).json({ error: 'Payment method must be cash or card.' })
  }

  let client
  try {
    const scope = await branchScopeForOrder(req, id)
    client = await pool.connect()
    await client.query('BEGIN')
    const result = await client.query(
      `UPDATE orders
       SET status = 'Paid', payment_method = $1, completed_at = NOW()
       WHERE id = $2 AND source IN ('qr', 'waiter') AND business_id = $3
         AND branch_id = $4 AND status <> 'Paid'
       RETURNING id, source, user_id, table_number, order_number, total_amount`,
      [method, id, scope.businessId, scope.branchId]
    )
    if (!result.rows.length) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: 'Order not found in your branch or already paid.' })
    }

    const order = result.rows[0]
    const reference = `POS-${order.id}-${Date.now().toString(36).toUpperCase()}`
    await client.query(
      `INSERT INTO payments (order_id, business_id, branch_id, received_by, method, amount, reference, paid_at, provider_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), 'SUCCESS')`,
      [order.id, scope.businessId, scope.branchId, req.user.id, method, order.total_amount, reference]
    )

    await client.query(
      `INSERT INTO order_status_history (order_id, status, changed_by, note)
       VALUES ($1, 'Paid', $2, 'Marked as paid by operator via ' || $3)`,
      [id, req.user.full_name || req.user.email || 'operator', method]
    )
    await client.query('COMMIT')
    // Payment was written inside the transaction: seal it now that it is committed.
    await sealTransactionBy('payments', 'reference', reference, 'created')

    // Work log. A table QR customer still sees the payment as confirmed only after the
    // table's waiter scans the table; any other order is confirmed now.
    try {
      const actor = actorOf(req)
      const base = { orderId: order.id, businessId: scope.businessId, branchId: scope.branchId }
      await logWorkEvent(null, {
        ...base,
        station: actor.userRole || 'operator',
        stage: 'payment',
        actor,
        note: `Marked paid (${method})`,
      })
      const { rows: registered } = await query(
        `SELECT ${tableRegisteredSql('o')} AS table_registered FROM orders o WHERE o.id = $1`,
        [order.id]
      )
      if (needsWaiterConfirmation({ ...order, table_registered: registered[0]?.table_registered === true })) {
        const { rows: waiterRows } = await query('SELECT full_name FROM users WHERE id = $1', [order.user_id])
        await startWork(null, {
          ...base,
          station: 'waiter',
          stage: 'payment',
          actor: { userId: order.user_id || null, userName: waiterRows[0]?.full_name || null, userRole: 'waiter' },
          note: 'Paid at the cashier; waiting for the waiter to scan the table',
        })
      } else {
        await query('UPDATE orders SET payment_confirmed_at = COALESCE(payment_confirmed_at, NOW()), payment_confirmed_by = COALESCE(payment_confirmed_by, $2) WHERE id = $1', [order.id, req.user.id])
      }
    } catch (workError) {
      console.error('[order work] payment not logged:', workError.message)
    }

await logAudit({
       userId: req.user?.id,
       actorName: req.user?.full_name || req.user?.email || 'Operator',
       action: `Marked ${await orderLabel(id)} as paid (${method})`,
       targetModule: 'Orders',
       ipAddress: getClientIp(req),
       businessId: req.user?.businessId,
     })

    res.json({ id, status: 'Paid', source: order.source, waiterId: order.user_id })
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {})
    res.status(500).json({ error: error.message })
  } finally {
    client?.release()
  }
})
router.get('/qr-codes', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req, {
      requestedBranchId: req.query.branchId,
      allowOwnerAll: true,
    })
    const { rows } = await query(
      `SELECT t.table_number, t.branch_id, b.name AS branch_name, bu.slug AS business_slug
       FROM dining_tables t
       JOIN branches b ON b.id = t.branch_id
       JOIN businesses bu ON bu.id = t.business_id
       WHERE t.business_id = $1 AND b.is_active = TRUE
         AND ($2::uuid IS NULL OR t.branch_id = $2)
       ORDER BY b.is_main DESC, b.created_at, t.table_number`,
      [scope.businessId, scope.branchId]
    )

    res.json(rows.map((table) => {
      const qrData = generateQRCodeData(
        table.table_number,
        table.branch_name,
        scope.businessId,
        table.branch_id,
        table.business_slug
      )
      return {
        tableNumber: table.table_number,
        branchId: table.branch_id,
        branchName: table.branch_name,
        qrData,
        url: qrData.url,
      }
    }))
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

/**
 * GET /api/operator/routed-report
 * Report of every order the operator routed to the kitchen or bar.
 * Returns the routing event (time sent, destination) joined with order and
 * item details for each item forwarded.
 */
router.get('/routed-report', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `SELECT h.id AS event_id, h.order_id, h.note, h.created_at AS routed_at,
              o.order_number, o.total_amount, o.station,
              oi.quantity AS item_number, oi.unit_price, oi.line_total,
              p.name AS item_name, p.category AS item_category
       FROM order_status_history h
       JOIN orders o ON o.id = h.order_id
       JOIN order_items oi ON oi.order_id = o.id
       JOIN products p ON p.id = oi.product_id
       WHERE h.note LIKE 'Routed to % (station updated)' AND o.business_id = $1
         AND ($2::uuid IS NULL OR o.branch_id = $2)
       ORDER BY h.created_at DESC`,
      [scope.businessId, scope.branchId]
    )

    const events = rows.map((r) => ({
      eventId: r.event_id,
      orderId: r.order_id,
      orderNumber: r.order_number,
      destination: r.note.replace('Routed to ', '').replace(' (station updated)', ''),
      station: r.station,
      amount: Number(r.total_amount),
      itemName: r.item_name,
      itemCategory: r.item_category,
      itemNumber: Number(r.item_number),
      unitPrice: Number(r.unit_price),
      lineTotal: Number(r.line_total),
      timeSent: new Date(r.routed_at).toLocaleString(),
    }))

    const totalAmount = events.reduce((s, e) => s + Number(e.lineTotal || 0), 0)
    const summary = {
      count: events.length,
      totalAmount: Number(totalAmount.toFixed(2)),
      kitchenCount: events.filter((event) => String(event.destination || '').toLowerCase() === 'kitchen').length,
      barCount: events.filter((event) => String(event.destination || '').toLowerCase() === 'bar').length,
    }

    res.json({ summary, count: summary.count, totalAmount: summary.totalAmount, events })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

router.get('/dashboard', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const counts = await query(
      `SELECT UPPER(LEFT(TRIM(status::text), 1)) || LOWER(SUBSTRING(TRIM(status::text) FROM 2)) AS status,
              COALESCE(source, 'other') AS source,
              COUNT(*) AS count
       FROM orders
      WHERE business_id = $1 AND ($2::uuid IS NULL OR branch_id = $2)
       GROUP BY UPPER(LEFT(TRIM(status::text), 1)) || LOWER(SUBSTRING(TRIM(status::text) FROM 2)), COALESCE(source, 'other')`,
          [scope.businessId, scope.branchId]
    )
    const todaySales = await query(
      `SELECT COALESCE(SUM(total_amount), 0) AS total FROM orders WHERE created_at::date = CURRENT_DATE AND status IN ('Paid', 'Served') AND business_id = $1 AND ($2::uuid IS NULL OR branch_id = $2)`,
      [scope.businessId, scope.branchId]
    )
    const todayRefunds = await query(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE status = 'approved' AND COALESCE(approved_at, created_at)::date = CURRENT_DATE AND business_id = $1 AND ($2::uuid IS NULL OR branch_id = $2)`,
      [scope.businessId, scope.branchId]
    )
    const totalOrders = await query(
      `SELECT COUNT(*) AS count FROM orders WHERE business_id = $1 AND ($2::uuid IS NULL OR branch_id = $2)`,
      [scope.businessId, scope.branchId]
    )
    const paidOrders = await query(
      `SELECT COALESCE(SUM(total_amount), 0) AS total, COUNT(*) AS count FROM orders WHERE status = 'Paid' AND created_at::date = CURRENT_DATE AND business_id = $1 AND ($2::uuid IS NULL OR branch_id = $2)`,
      [scope.businessId, scope.branchId]
    )
    const qrSales = await query(
      `SELECT COALESCE(SUM(total_amount), 0) AS total FROM orders WHERE source = 'qr' AND status IN ('Paid', 'Served') AND business_id = $1 AND ($2::uuid IS NULL OR branch_id = $2)`,
      [scope.businessId, scope.branchId]
    )
    const waiterSales = await query(
      `SELECT COALESCE(SUM(total_amount), 0) AS total FROM orders WHERE source = 'waiter' AND status IN ('Paid', 'Served') AND business_id = $1 AND ($2::uuid IS NULL OR branch_id = $2)`,
      [scope.businessId, scope.branchId]
    )
    const recent = await query(
      `SELECT o.id, o.order_number, o.table_number, o.status, o.total_amount, o.created_at, o.station, o.source,
              o.user_id,
              u.full_name AS waiter_name,
        (
          SELECT COALESCE(json_agg(json_build_object(
            'productId', oi.product_id, 'name', p.name, 'quantity', oi.quantity, 'price', oi.unit_price, 'lineTotal', oi.line_total, 'imageUrl', ${productPictureSql('p')}, 'category', p.category
          )), '[]')
          FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = o.id
        ) AS items
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
      WHERE o.business_id = $1 AND ($2::uuid IS NULL OR o.branch_id = $2)
       ORDER BY o.created_at DESC LIMIT 20`,
          [scope.businessId, scope.branchId]
    )
    const { rows: business } = await query(
      `SELECT name, currency_code, address, city, country, contact_phone, contact_email, registration_code, NULL::text AS tax_id, description
       FROM businesses WHERE id = $1`,
      [scope.businessId]
    )

    const stats = { newOrders: 0, preparing: 0, ready: 0 }
    const sourceBreakdown = { qr: 0, waiter: 0, other: 0 }
    const statusBreakdown = { Open: 0, Preparing: 0, Ready: 0, Served: 0, Paid: 0, Cancelled: 0 }
    for (const row of counts.rows) {
      if (row.status === 'Open') stats.newOrders += Number(row.count)
      else if (row.status === 'Preparing') stats.preparing += Number(row.count)
      else if (row.status === 'Ready') stats.ready += Number(row.count)
      const source = row.source === 'qr' || row.source === 'waiter' ? row.source : 'other'
      sourceBreakdown[source] += Number(row.count)
      statusBreakdown[row.status] = (Number(statusBreakdown[row.status]) || 0) + Number(row.count)
    }

    const activeOrders = stats.newOrders + stats.preparing + stats.ready

    const totalTodayRefunds = Number(todayRefunds.rows[0]?.total || 0)
    const netTodaySales = (Number(todaySales.rows[0]?.total || 0)) - totalTodayRefunds
    const netPaidOrdersTotal = (Number(paidOrders.rows[0]?.total || 0)) - totalTodayRefunds

    res.json({
      stats,
      activeOrders,
      todaySales: netTodaySales,
      totalOrders: Number(totalOrders.rows[0]?.count || 0),
      paidOrdersCount: Number(paidOrders.rows[0]?.count || 0),
      paidOrdersTotal: netPaidOrdersTotal,
      qrSales: Number(qrSales.rows[0]?.total || 0),
      waiterSales: Number(waiterSales.rows[0]?.total || 0),
      sourceBreakdown,
      statusBreakdown,
      businessName: business.length ? business[0].name : 'BarFlow',
      currencyCode: business.length ? business[0].currency_code : 'RWF',
      businessAddress: business.length ? business[0].address : '',
      businessCity: business.length ? business[0].city : '',
      businessCountry: business.length ? business[0].country : 'Rwanda',
      businessPhone: business.length ? business[0].contact_phone : '',
      businessEmail: business.length ? business[0].contact_email : '',
      businessRegistrationCode: business.length ? business[0].registration_code : '',
      businessTaxId: business.length ? business[0].tax_id : '',
      businessDescription: business.length ? business[0].description || '' : '',
      orders: recent.rows.map((o) => ({ ...mapOperatorOrder(o, req), source: o.source })),
    })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

function mapOperatorOrder(o, req) {
  const createdAt = o.created_at ? new Date(o.created_at) : null
  return {
    id: o.id,
    orderNumber: o.order_number,
    tableNumber: o.table_number,
    orderType: o.order_type,
    status: o.status,
    total: Number(o.total_amount),
    subtotal: Number(o.subtotal || 0),
    tax: Number(o.tax_amount || 0),
    station: o.station || null,
    waiterId: o.user_id || null,
    waiterName: o.waiter_name || '',
    work: mapWork(o.work),
    arrivedAt: createdAt && Number.isFinite(createdAt.getTime()) ? createdAt.toISOString() : null,
    statusSince: o.status_since ? new Date(o.status_since).toISOString() : null,
    paymentMethod: o.payment_method || null,
    paid: o.is_paid === true || o.status === 'Paid',
    businessName: o.business_name || '',
    businessPhone: o.business_phone || '',
    businessEmail: o.business_email || '',
    businessAddress: o.business_address || '',
    businessCity: o.business_city || '',
    businessCountry: o.business_country || '',
    businessDescription: o.business_description || '',
    businessRegistrationCode: o.business_registration_code || '',
    items: (o.items || []).map((item) => ({
      productId: item.productId,
      name: item.name,
      quantity: Number(item.quantity),
      price: Number(item.price),
      lineTotal: Number(item.lineTotal || item.price * item.quantity),
      imageUrl: pictureAddress(req, item.imageUrl),
      category: item.category || '',
    })),
    createdAt: createdAt && Number.isFinite(createdAt.getTime()) ? createdAt.toISOString() : null,
  }
}

export default router
