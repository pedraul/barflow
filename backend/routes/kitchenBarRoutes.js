import { Router } from 'express'
import { query } from '../config/database.js'
import { logAudit, getClientIp } from '../utils/audit.js'
import authMiddleware from '../middleware/authMiddleware.js'
import { getBranchContext } from '../middleware/branchContext.js'
import { pictureAddress, productPictureSql } from '../utils/productImage.js'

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

/**
 * PATCH /api/kitchen/orders/:id/start
 * Kitchen/Bar starts preparing an order
 */
router.patch('/orders/:id/start', authMiddleware, async (req, res) => {
  const { id } = req.params
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `UPDATE orders SET status = 'Preparing'
       WHERE id = $1 AND business_id = $2 AND ($3::uuid IS NULL OR branch_id = $3) AND status = 'Open'
       RETURNING id`,
      [id, scope.businessId, scope.branchId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Open order not found in your branch.' })

    await query(
      `INSERT INTO order_status_history (order_id, status, changed_by, note)
       VALUES ($1, 'Preparing', 'kitchen_bar', 'Started preparing')`,
      [id]
    )

await logAudit({
      userId: req.user?.id,
      actorName: req.user?.full_name || req.user?.email || 'Kitchen/Bar',
      action: `Started preparing order ${id}`,
      targetModule: 'Orders',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
    })

    res.json({ id, status: 'Preparing' })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

/**
 * PATCH /api/kitchen/orders/:id/ready
 * Kitchen/Bar marks order as ready for serving
 */
router.patch('/orders/:id/ready', authMiddleware, async (req, res) => {
  const { id } = req.params
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `UPDATE orders SET status = 'Ready'
       WHERE id = $1 AND business_id = $2 AND ($3::uuid IS NULL OR branch_id = $3) AND status = 'Preparing'
       RETURNING id`,
      [id, scope.businessId, scope.branchId]
    )
    if (!rows.length) return res.status(404).json({ error: 'Preparing order not found in your branch.' })

    await query(
      `INSERT INTO order_status_history (order_id, status, changed_by, note)
       VALUES ($1, 'Ready', 'kitchen_bar', 'Order ready for serving')`,
      [id]
    )

await logAudit({
      userId: req.user?.id,
      actorName: req.user?.full_name || req.user?.email || 'Kitchen/Bar',
      action: `Marked order ${id} as ready`,
      targetModule: 'Orders',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
    })

    res.json({ id, status: 'Ready' })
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
    waiterName: o.source === 'waiter' ? (o.waiter_name || '') : '',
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
    completedAt: o.completed_at ? new Date(o.completed_at).toLocaleString() : null,
  }
}

export default router
