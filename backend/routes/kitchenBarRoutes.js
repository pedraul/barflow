import { Router } from 'express'
import { query } from '../config/database.js'
import { logAudit, getClientIp } from '../utils/audit.js'
import authMiddleware from '../middleware/authMiddleware.js'
import { getBranchContext } from '../middleware/branchContext.js'
import { pictureAddress, productPictureSql } from '../utils/productImage.js'
import {
  actorOf, finishWork, logWorkEvent, mapWork, orderWorkSql, prepStationFor, prepStationsOf, startWork, toIso,
} from '../services/orderWork.js'

const router = Router()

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
         AND o.status IN ('Open', 'Preparing', 'Ready', 'Paid')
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
         AND o.status IN ('Open', 'Preparing', 'Ready', 'Paid')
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
    if (!['Open', 'Preparing'].includes(order.status)) {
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
    if (order.status === 'Open') {
      const { rows } = await query(
        `UPDATE orders SET status = 'Preparing' WHERE id = $1 AND status = 'Open' RETURNING id`,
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
  return {
    id: o.id,
    orderNumber: o.order_number,
    tableNumber: o.table_number,
    status: o.status,
    source: o.source,
    station: o.station,
    waiterId: o.user_id || null,
    // The waiter who took the order, or (QR orders) the waiter of the table.
    waiterName: o.waiter_name || '',
    customer: o.table_name || null,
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
    completedAt: o.completed_at ? new Date(o.completed_at).toLocaleString() : null,
    work: mapWork(o.work),
  }
}

export default router
