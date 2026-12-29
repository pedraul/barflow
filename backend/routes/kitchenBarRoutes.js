import { Router } from 'express'
import { pool, query } from '../config/database.js'
import { logAudit, getClientIp } from '../utils/audit.js'
import authMiddleware from '../middleware/authMiddleware.js'
import { getBranchContext } from '../middleware/branchContext.js'
import { pictureAddress, productPictureSql } from '../utils/productImage.js'
import {
  actorOf, finishWork, logWorkEvent, mapWork, orderWorkSql, paymentMethodSql, prepStationFor, prepStationsOf, startWork,
  statusSinceSql, toIso, paidSql } from '../services/orderWork.js'

const router = Router()

// The orders a kitchen / bar screen shows: new, preparing and ready ones, and paid ones still
// waiting for delivery. An order that has been served and paid has been through every step, so it
// leaves the screen; so does a paid order from more than 12 hours ago (finished long since).
const ON_STATION_SCREEN_SQL = `(o.status IN ('Open', 'Preparing', 'Ready')
         OR (o.status = 'Paid'
             AND o.created_at > NOW() - INTERVAL '12 hours'
             AND NOT EXISTS (SELECT 1 FROM order_work_log served
                             WHERE served.order_id = o.id AND served.stage = 'serving')))`

/**
 * GET /api/kitchen/orders
 * Food orders routed to the kitchen (station = 'kitchen' or 'both').
 * Includes all sources (waiter + qr) so food is always sent to the kitchen.
 */
router.get('/orders', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `SELECT o.id, o.order_number, o.table_number, o.table_name, o.status, o.source, o.station, o.total_amount, o.created_at, o.user_id,
              (SELECT u.full_name FROM users u WHERE u.id = o.user_id) AS waiter_name,
              ${orderWorkSql('o')} AS work,
              ${statusSinceSql('o')} AS status_since,
              ${paymentMethodSql('o')} AS payment_method, ${paidSql('o')} AS is_paid,
              EXISTS (SELECT 1 FROM order_status_history h WHERE h.order_id = o.id AND h.status::text IN ('Ready', 'Served')) AS reached_ready,
              o.customer_name,
              (
                SELECT COALESCE(json_agg(json_build_object(
                  'productId', p.id,
                  'name', p.name,
                  'quantity', oi.quantity,
                  'price', oi.unit_price,
                  'lineTotal', oi.line_total,
                  'imageUrl', ${productPictureSql('p')}
                )), '[]')
                FROM order_items oi
                JOIN products p ON p.id = oi.product_id
                WHERE oi.order_id = o.id
              ) AS items
       FROM orders o
       WHERE LOWER(o.station) IN ('kitchen', 'both')
         AND ${ON_STATION_SCREEN_SQL}
         AND o.business_id = $1
         AND ($2::uuid IS NULL OR o.branch_id = $2)
       ORDER BY 
         CASE o.status 
           WHEN 'Open' THEN 1
           WHEN 'Preparing' THEN 2 
           WHEN 'Ready' THEN 3
           WHEN 'Paid' THEN 4
         END,
         o.created_at ASC`,
      [scope.businessId, scope.branchId]
    )

     res.json(rows.map((o) => mapKitchenBarOrder(o, req)))
   } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
   }
 })

/**
 * GET /api/bar/orders
 * Drink orders routed to the bar (station = 'bar' or 'both').
 * Includes all sources (waiter + qr) so drinks are always sent to the bar.
 */
router.get('/bar-orders', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `SELECT o.id, o.order_number, o.table_number, o.table_name, o.status, o.source, o.station, o.total_amount, o.created_at, o.user_id,
              (SELECT u.full_name FROM users u WHERE u.id = o.user_id) AS waiter_name,
              ${orderWorkSql('o')} AS work,
              ${statusSinceSql('o')} AS status_since,
              ${paymentMethodSql('o')} AS payment_method, ${paidSql('o')} AS is_paid,
              EXISTS (SELECT 1 FROM order_status_history h WHERE h.order_id = o.id AND h.status::text IN ('Ready', 'Served')) AS reached_ready,
              o.customer_name,
              (
                SELECT COALESCE(json_agg(json_build_object(
                  'productId', p.id,
                  'name', p.name,
                  'quantity', oi.quantity,
                  'price', oi.unit_price,
                  'lineTotal', oi.line_total,
                  'imageUrl', ${productPictureSql('p')}
                )), '[]')
                FROM order_items oi
                JOIN products p ON p.id = oi.product_id
                WHERE oi.order_id = o.id
              ) AS items
       FROM orders o
       WHERE LOWER(o.station) IN ('bar', 'both')
         AND ${ON_STATION_SCREEN_SQL}
         AND o.business_id = $1
         AND ($2::uuid IS NULL OR o.branch_id = $2)
       ORDER BY
         CASE o.status
           WHEN 'Open' THEN 1
           WHEN 'Preparing' THEN 2
           WHEN 'Ready' THEN 3
           WHEN 'Paid' THEN 4
         END,
         o.created_at ASC`,
      [scope.businessId, scope.branchId]
    )

    res.json(rows.map((o) => mapKitchenBarOrder(o, req)))
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

const STATION_NAMES = { kitchen: 'Kitchen', bar: 'Bar' }

async function loadStationOrder(req) {
  const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
  const { rows } = await query(
    `SELECT id, business_id, branch_id, order_number, table_number, status, station
     FROM orders
     WHERE id = $1 AND business_id = $2 AND ($3::uuid IS NULL OR branch_id = $3)`,
    [req.params.id, scope.businessId, scope.branchId]
  )
  return rows[0] || null
}

async function stationPrepEntries(orderId) {
  const { rows } = await query(
    `SELECT id, station, user_id, user_name, started_at, ended_at
     FROM order_work_log
     WHERE order_id = $1 AND stage = 'preparing'
     ORDER BY started_at`,
    [orderId]
  )
  return rows
}

/**
 * PATCH /api/kitchen/orders/:id/start   (also /api/bar/orders/:id/start)
 * The signed-in kitchen / bar worker starts preparing their station's part of the order.
 * Body (optional): { station: 'kitchen' | 'bar' } for orders that go to both.
 */
router.patch('/orders/:id/start', authMiddleware, async (req, res) => {
  const { id } = req.params
  try {
    const order = await loadStationOrder(req)
    if (!order) return res.status(404).json({ error: 'Order not found in your branch.' })
    const station = prepStationFor(order, req)
    const stationName = STATION_NAMES[station]
    // A paid order may not be prepared yet (paid first): it can still be started.
    if (!['Open', 'Preparing', 'Paid'].includes(order.status)) {
      return res.status(409).json({ error: `Order ${order.order_number} is already ${order.status}.` })
    }

    const entries = (await stationPrepEntries(order.id)).filter((w) => w.station === station)
    const open = entries.find((w) => !w.ended_at)
    if (open) {
      if (String(open.user_id) === String(req.user?.id)) {
        return res.json({ id, status: order.status, station, alreadyStarted: true })
      }
      return res.status(409).json({ error: `${open.user_name || 'Someone'} is already preparing this order at the ${stationName.toLowerCase()}.` })
    }
    if (entries.some((w) => w.ended_at)) {
      return res.status(409).json({ error: `The ${stationName.toLowerCase()} part of order ${order.order_number} is already ready.` })
    }

    const actor = actorOf(req)
    const entry = await startWork(null, {
      orderId: order.id,
      businessId: order.business_id,
      branchId: order.branch_id,
      station,
      stage: 'preparing',
      actor,
    })
    if (!entry) return res.status(409).json({ error: 'Someone else just started preparing this order. Refresh the screen.' })

    let status = order.status
    if (order.status === 'Open' || order.status === 'Paid') {
      const { rows } = await query(
        `UPDATE orders SET status = 'Preparing' WHERE id = $1 AND status IN ('Open', 'Paid') RETURNING id`,
        [order.id]
      )
      if (rows.length) status = 'Preparing'
    }
    await query(
      `INSERT INTO order_status_history (order_id, status, changed_by, note)
       VALUES ($1, 'Preparing', $2, $3)`,
      [order.id, actor.userName || 'kitchen_bar', `${stationName}: started preparing by ${actor.userName || 'staff'}`]
    )

    await logAudit({
      userId: req.user?.id,
      actorName: actor.userName || 'Kitchen/Bar',
      action: `Started preparing order ${order.order_number} (${stationName})`,
      targetModule: 'Orders',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
      metadata: { orderId: order.id, station },
    })

    res.json({ id, status, station, startedAt: toIso(entry.started_at), preparedBy: actor.userName || '' })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

/**
 * PATCH /api/kitchen/orders/:id/ready   (also /api/bar/orders/:id/ready)
 * The station's part is ready. The order becomes Ready once every station it needs is done.
 */
router.patch('/orders/:id/ready', authMiddleware, async (req, res) => {
  const { id } = req.params
  try {
    const order = await loadStationOrder(req)
    if (!order) return res.status(404).json({ error: 'Order not found in your branch.' })
    const station = prepStationFor(order, req)
    const stationName = STATION_NAMES[station]
    if (order.status === 'Open') {
      return res.status(409).json({ error: `Start preparing order ${order.order_number} first.` })
    }
    if (!['Preparing', 'Paid'].includes(order.status)) {
      return res.status(409).json({ error: `Order ${order.order_number} is already ${order.status}.` })
    }

    const actor = actorOf(req)
    let entry = await finishWork(null, { orderId: order.id, station, stage: 'preparing' })
    if (!entry) {
      const done = (await stationPrepEntries(order.id)).some((w) => w.station === station && w.ended_at)
      if (done) return res.status(409).json({ error: `The ${stationName.toLowerCase()} part of order ${order.order_number} is already ready.` })
      if (order.status === 'Paid') return res.status(409).json({ error: `Order ${order.order_number} is already paid.` })
      // Started before preparation was tracked: time it from when the order went to Preparing.
      const { rows } = await query(
        `SELECT MAX(created_at) AS at FROM order_status_history WHERE order_id = $1 AND status = 'Preparing'`,
        [order.id]
      )
      entry = await logWorkEvent(null, {
        orderId: order.id,
        businessId: order.business_id,
        branchId: order.branch_id,
        station,
        stage: 'preparing',
        actor,
        startedAt: rows[0]?.at || null,
        note: 'Start was not recorded',
      })
    }

    // Ready once every station the order needs has finished its part.
    const entries = await stationPrepEntries(order.id)
    const waitingFor = prepStationsOf(order).filter((s) => !entries.some((w) => w.station === s && w.ended_at))
    let status = order.status
    if (order.status === 'Preparing' && !waitingFor.length) {
      const { rows } = await query(
        `UPDATE orders SET status = 'Ready' WHERE id = $1 AND status = 'Preparing' RETURNING id`,
        [order.id]
      )
      if (rows.length) status = 'Ready'
    }
    await query(
      `INSERT INTO order_status_history (order_id, status, changed_by, note)
       VALUES ($1, $2, $3, $4)`,
      [
        order.id,
        status,
        actor.userName || 'kitchen_bar',
        status === 'Ready'
          ? `${stationName}: order ready for serving (${actor.userName || 'staff'})`
          : `${stationName} part ready (${actor.userName || 'staff'}); waiting for ${waitingFor.map((s) => STATION_NAMES[s].toLowerCase()).join(' and ') || 'payment'}`,
      ]
    )

    await logAudit({
      userId: req.user?.id,
      actorName: actor.userName || 'Kitchen/Bar',
      // Shift performance counts actions shaped 'Marked order % as ready'.
      action: `Marked order ${order.order_number} as ready`,
      targetModule: 'Orders',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
      metadata: { orderId: order.id, station, orderStatus: status },
    })

    res.json({ id, status, station, waitingFor, endedAt: toIso(entry?.ended_at) })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

/**
 * PATCH /api/kitchen/orders/:id/undo   (also /api/bar/orders/:id/undo)
 * Takes back the station's last step on the order while nothing happened after it (no pickup,
 * payment or cancellation):
 *   started → the start is removed; the order is New again when no station has started it.
 *   ready   → the station's part is open again; a Ready order goes back to Preparing.
 * Body (optional): { station: 'kitchen' | 'bar' } for orders that go to both.
 */
router.patch('/orders/:id/undo', authMiddleware, async (req, res) => {
  const { id } = req.params
  let client = null
  try {
    const order = await loadStationOrder(req)
    if (!order) return res.status(404).json({ error: 'Order not found in your branch.' })
    const station = prepStationFor(order, req)
    const stationName = STATION_NAMES[station]
    if (!['Preparing', 'Ready'].includes(order.status)) {
      return res.status(409).json({ error: `Order ${order.order_number} is already ${order.status}: this step can no longer be undone.` })
    }

    client = await pool.connect()
    await client.query('BEGIN')
    const { rows: locked } = await client.query('SELECT status FROM orders WHERE id = $1 FOR UPDATE', [order.id])
    const status = locked[0]?.status
    const { rows: picked } = await client.query(
      `SELECT 1 FROM order_work_log WHERE order_id = $1 AND stage = 'serving' LIMIT 1`,
      [order.id]
    )
    if (!['Preparing', 'Ready'].includes(status) || picked.length) {
      await client.query('ROLLBACK')
      return res.status(409).json({ error: `Order ${order.order_number} has already moved on: this step can no longer be undone.` })
    }
    const { rows: entries } = await client.query(
      `SELECT id, station, ended_at FROM order_work_log
       WHERE order_id = $1 AND stage = 'preparing'
       ORDER BY started_at, created_at`,
      [order.id]
    )
    const mine = entries.filter((w) => w.station === station)
    const last = mine[mine.length - 1]
    if (!last) {
      await client.query('ROLLBACK')
      return res.status(409).json({ error: `Nothing to undo: the ${stationName.toLowerCase()} has not started order ${order.order_number}.` })
    }

    const actor = actorOf(req)
    const who = actor.userName || 'staff'
    let newStatus = status
    let undone
    if (!last.ended_at) {
      // Undo "start preparing".
      await client.query('DELETE FROM order_work_log WHERE id = $1', [last.id])
      const othersStarted = entries.some((w) => w.id !== last.id)
      if (status === 'Preparing' && !othersStarted) {
        await client.query(`UPDATE orders SET status = 'Open' WHERE id = $1`, [order.id])
        newStatus = 'Open'
      }
      undone = 'start'
    } else {
      // Undo "mark as ready".
      await client.query('UPDATE order_work_log SET ended_at = NULL WHERE id = $1', [last.id])
      if (status === 'Ready') {
        await client.query(`UPDATE orders SET status = 'Preparing' WHERE id = $1`, [order.id])
        newStatus = 'Preparing'
      }
      undone = 'ready'
    }
    await client.query(
      `INSERT INTO order_status_history (order_id, status, changed_by, note)
       VALUES ($1, $2, $3, $4)`,
      [
        order.id,
        newStatus,
        actor.userName || 'kitchen_bar',
        undone === 'start'
          ? `${stationName}: "start preparing" undone by ${who}${newStatus === 'Open' ? ' — waiting to be prepared again' : ''}`
          : `${stationName}: "ready" undone by ${who} — preparing again`,
      ]
    )
    await client.query('COMMIT')

    await logAudit({
      userId: req.user?.id,
      actorName: actor.userName || 'Kitchen/Bar',
      action: undone === 'start'
        ? `Undid start preparing of order ${order.order_number} (${stationName})`
        : `Undid ready of order ${order.order_number} (${stationName})`,
      targetModule: 'Orders',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
      metadata: { orderId: order.id, station, orderStatus: newStatus },
    })

    res.json({ id, status: newStatus, station, undone })
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {})
    res.status(error.statusCode || 500).json({ error: error.message })
  } finally {
    client?.release()
  }
})

/**
 * GET /api/kitchen/completed
 * Get completed orders (history)
 */
router.get('/completed', authMiddleware, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `SELECT o.id, o.order_number, o.table_number, o.status, o.total_amount, o.created_at, o.completed_at,
              (
                SELECT COALESCE(json_agg(json_build_object(
                  'name', p.name,
                  'quantity', oi.quantity
                )), '[]')
                FROM order_items oi
                JOIN products p ON p.id = oi.product_id
                WHERE oi.order_id = o.id
              ) AS items
       FROM orders o
       WHERE o.source = 'qr' AND o.status IN ('Served', 'Paid') AND o.business_id = $1
         AND ($2::uuid IS NULL OR o.branch_id = $2)
       ORDER BY o.completed_at DESC
       LIMIT 50`,
      [scope.businessId, scope.branchId]
    )

    res.json(rows.map((o) => mapKitchenBarOrder(o, req)))
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

function mapKitchenBarOrder(o, req) {
  const work = mapWork(o.work)
  // Customers often pay first (QR menu with MoMo, waiter checkout). For the kitchen and bar such an
  // order is still new until a station starts it: listed as 'Open', it shows under New (with its
  // Paid badge) instead of under "Paid - waiting for delivery", where nobody would prepare it.
  // Start / Ready work on it as on any paid order; the order itself stays paid.
  // (reached_ready is loaded only by the two lists above; the completed list is left as it is.)
  const paidNotStarted = o.status === 'Paid' && o.reached_ready === false
    && !work.some((w) => w.stage === 'preparing')
  return {
    id: o.id,
    orderNumber: o.order_number,
    tableNumber: o.table_number,
    status: paidNotStarted ? 'Open' : o.status,
    source: o.source,
    station: o.station,
    waiterId: o.user_id || null,
    // The waiter who took the order, or (QR orders) the waiter of the table.
    waiterName: o.waiter_name || '',
    customer: o.table_name || null,
    customerName: o.customer_name || '',
    total: Number(o.total_amount || 0),
    items: (o.items || []).map((item) => ({
      productId: item.productId,
      name: item.name,
      quantity: Number(item.quantity),
      price: Number(item.price || 0),
      lineTotal: Number(item.lineTotal || item.price * item.quantity || 0),
      imageUrl: pictureAddress(req, item.imageUrl),
    })),
    createdAt: new Date(o.created_at).toLocaleString(),
    arrivedAt: toIso(o.created_at),
    statusSince: toIso(o.status_since) || null,
    paymentMethod: o.payment_method || null,
    paid: o.is_paid === true || o.status === 'Paid',
    completedAt: o.completed_at ? new Date(o.completed_at).toLocaleString() : null,
    work,
  }
}

export default router
