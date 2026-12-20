import { Router } from 'express'
import { query } from '../config/database.js'
import authMiddleware from '../middleware/authMiddleware.js'
import { serializeAuditLogs, buildAuditVisibilityClause, getClientIp } from '../utils/audit.js'

import authRoutes from './authRoutes.js'
import userRoutes from './userRoutes.js'
import orderRoutes from './orderRoutes.js'
import salaryRoutes from './salaryRoutes.js'
import subscriptionRoutes from './subscriptionRoutes.js'
import paymentRoutes from './paymentRoutes.js'
import inventoryRoutes from './inventoryRoutes.js'
import productRoutes from './productRoutes.js'
import reportRoutes from './reportRoutes.js'
import backupRoutes from './backupRoutes.js'
import ownerRoutes from './ownerRoutes.js'
import customerRoutes from './customerRoutes.js'
import operatorRoutes from './operatorRoutes.js'
import receiptSettingsRoutes from './receiptSettingsRoutes.js'
import kitchenBarRoutes from './kitchenBarRoutes.js'
import managerRoutes from './managerRoutes.js'
import platformRoutes from './platformRoutes.js'
import accountantRoutes from './accountantRoutes.js'
import branchRoutes from './branchRoutes.js'
import shiftRoutes from './shiftRoutes.js'
import staffPermissionRoutes from './staffPermissionRoutes.js'
import activityRoutes from './activityRoutes.js'
import moneyFlowRoutes from './moneyFlowRoutes.js'
import { liveStream } from '../services/liveUpdates.js'

const router = Router()

router.get('/health', (_req, res) => {
  res.json({ status: 'ok' })
})

// There is deliberately no address that empties the database or shows its internals: the
// former POST /reset (wiped every business, no sign-in) and GET /_debug/db were removed.
// To start a local database over, drop and recreate it, then run `npm run db:bootstrap`.

router.get('/dashboard/:role', (req, res) => {
  const { role } = req.params
  res.json({ role, message: `Dashboard data for ${role}` })
})

router.get('/audit-logs/me', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id
    const { rows } = await query(
      `SELECT id, actor_id AS user_id, actor_name AS actor, action,
              target_module AS targetModule, ip_address AS ipAddress, created_at
       FROM audit_logs
       WHERE actor_id = $1 OR actor_name = $2
       ORDER BY created_at DESC`,
      [userId, req.user.full_name || req.user.email]
    )
    res.json(
      rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        actor: r.actor,
        action: r.action,
        targetModule: r.targetModule,
        ipAddress: r.ipAddress,
        time: new Date(r.created_at).toLocaleString(),
      }))
    )
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.get('/audit-logs', authMiddleware, async (req, res) => {
  try {
    const { where, params } = buildAuditVisibilityClause({
      role: req.user?.role,
      businessId: req.user?.businessId,
      userId: req.user?.id,
      actorName: req.user?.full_name || req.user?.email,
    })

    const { rows } = await query(
      `SELECT id,
              actor_id AS user_id,
              actor_name AS actor,
              action,
              target_module AS targetModule,
              ip_address AS ipAddress,
              created_at
       FROM audit_logs al ${where} ORDER BY created_at DESC`,
      params
    )
    res.json(
      rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        actor: r.actor,
        action: r.action,
        targetModule: r.targetModule,
        ipAddress: r.ipAddress,
        time: new Date(r.created_at).toLocaleString(),
      }))
    )
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.get('/audit-logs/export', authMiddleware, async (req, res) => {
  try {
    const { format = 'csv' } = req.query
    const { where, params } = buildAuditVisibilityClause({
      role: req.user?.role,
      businessId: req.user?.businessId,
      userId: req.user?.id,
      actorName: req.user?.full_name || req.user?.email,
    })

    const { rows } = await query(
      `SELECT actor_id AS user_id,
              actor_name AS actor,
              action,
              target_module AS targetModule,
              ip_address AS ipAddress,
              created_at,
              business_id,
              metadata
       FROM audit_logs al ${where} ORDER BY created_at DESC`,
      params
    )

    const normalizedFormat = String(format || 'csv').toLowerCase()
    const payload = serializeAuditLogs(rows, normalizedFormat)
    const isExcel = normalizedFormat === 'xls' || normalizedFormat === 'xlsx'
    const isJson = normalizedFormat === 'json'
    const contentType = isJson ? 'application/json' : (isExcel ? 'application/vnd.ms-excel' : 'text/csv')
    const extension = isJson ? 'json' : (isExcel ? 'xls' : 'csv')

    res.setHeader('Content-Type', contentType)
    res.setHeader('Content-Disposition', `attachment; filename="audit-logs-${new Date().toISOString().slice(0, 10)}.${extension}"`)
    res.send(payload)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// An activity entry written by a screen. Only signed-in staff, always in their own business and
// under their own name (it used to be open to anyone and wrote into the first business found).
router.post('/audit-logs', authMiddleware, async (req, res) => {
  const { action, type = 'activity' } = req.body || {}
  const text = String(action || '').trim()
  if (!text) return res.status(400).json({ error: 'Action is required.' })
  if (!req.user?.businessId) return res.status(403).json({ error: 'Only business accounts can add activity entries.' })
  try {
    const { rows } = await query(
      `INSERT INTO audit_logs (business_id, actor_id, actor_name, action, entity_type, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        req.user.businessId,
        req.user.id,
        req.user.full_name || req.user.email || 'User',
        text.slice(0, 500),
        String(type || 'activity').slice(0, 50),
        getClientIp(req),
      ]
    )
    res.status(201).json({ id: rows[0].id })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Live updates: an open connection that says when someone else in the business changed data.
router.get('/live', authMiddleware, liveStream)

router.use('/auth', authRoutes)
router.use('/users', userRoutes)
router.use('/branches', branchRoutes)
router.use('/orders', orderRoutes)
router.use('/salary-payments', salaryRoutes)
router.use('/subscription', subscriptionRoutes)
router.use('/payments', paymentRoutes)
router.use('/inventory', inventoryRoutes)
router.use('/products', productRoutes)
router.use('/reports', reportRoutes)
router.use('/backup', backupRoutes)
router.use('/shifts', shiftRoutes)
router.use('/staff-permissions', staffPermissionRoutes)
router.use('/activity', activityRoutes)
router.use('/money-flow', moneyFlowRoutes)

// Mount Owner-specific routes under /api/v1/owner
router.use('/v1/owner', ownerRoutes)

// QR Self-Ordering System Routes
router.use('/customer', customerRoutes)
router.use('/operator', operatorRoutes)
router.use('/operator', receiptSettingsRoutes)
router.use('/kitchen', kitchenBarRoutes)
router.use('/bar', kitchenBarRoutes)

// Manager approval routes
router.use('/manager', managerRoutes)

// Accountant routes
router.use('/accountant', accountantRoutes)

// SaaS Platform routes (super admin)
router.use('/platform', platformRoutes)

export default router
