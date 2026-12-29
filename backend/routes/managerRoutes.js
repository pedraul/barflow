import { Router } from 'express'
import { pool, query } from '../config/database.js'
import authMiddleware from '../middleware/authMiddleware.js'
import roleMiddleware from '../middleware/roleMiddleware.js'
import { logAudit, getClientIp, buildAuditVisibilityClause } from '../utils/audit.js'
import { getFinancialSummary } from '../services/financialSummaryService.js'
import { checkSalaryPayoutStatus, initiateSalaryPayout } from '../services/salaryPayoutService.js'
import {
  checkOutboundPayoutStatus,
  createOutboundPayoutRequest,
  initiateOutboundPayout,
} from '../services/outboundPayoutService.js'
import { sealTransaction } from '../services/transactionLedger.js'
import { getBranchContext } from '../middleware/branchContext.js'
import { requireGrant } from '../utils/staffPermissions.js'
import { assignTableWaiter } from '../services/tableService.js'
import { grantedBranches } from '../utils/managerBranches.js'

const router = Router()

const managerOnly = [authMiddleware, roleMiddleware('manager')]
const managerOrOwner = [authMiddleware, roleMiddleware('manager', 'owner')]
const managerOwnerWaiter = [authMiddleware, roleMiddleware('manager', 'owner', 'waiter')]

// GET /api/manager/branches — the branches this manager can work in: their own branch first,
// then the ones the owner gave them (Staff access). For the branch picker at the top.
router.get('/branches', ...managerOnly, async (req, res) => {
  try {
    const assignedBranchId = req.user.assignedBranchId || null
    const { rows: own } = assignedBranchId
      ? await query(
        'SELECT id, name, address, is_main FROM branches WHERE id = $1 AND business_id = $2 AND is_active = TRUE',
        [assignedBranchId, req.user.businessId]
      )
      : { rows: [] }
    const extra = await grantedBranches(req.user.id, req.user.businessId)
    res.json({
      assignedBranchId,
      workingBranchId: req.user.branchId || null,
      branches: [...own, ...extra].map((b) => ({
        id: b.id,
        name: b.name,
        address: b.address || '',
        isMain: b.is_main === true,
        isOwn: String(b.id) === String(assignedBranchId),
      })),
    })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.get('/transfers/pending', ...managerOrOwner, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `SELECT t.*, u1.full_name AS from_name, u2.full_name AS to_name,
              COALESCE(t.to_phone, u2.phone) AS recipient_phone
        FROM transfers t
        LEFT JOIN users u1 ON u1.id = t.from_user
        LEFT JOIN users u2 ON u2.id = t.to_user
        WHERE t.status IN ('pending', 'processing') AND t.business_id = $1
          AND ($2::uuid IS NULL OR t.branch_id = $2)
        ORDER BY t.created_at DESC`,
      [scope.businessId, scope.branchId]
    )

await logAudit({
       userId: req.user.id,
       actorName: req.user.full_name || req.user.email,
       action: 'Viewed pending transfers',
       targetModule: 'Transfers',
       ipAddress: getClientIp(req),
       businessId: req.user?.businessId,
     })

    res.json(rows.map((t) => ({
      id: t.id,
      name: t.from_name || 'Unknown',
      phone: t.recipient_phone || '',
      amount: t.amount,
      purpose: t.description || '',
      method: t.payout_method,
      status: t.status,
      payoutReference: t.payout_reference || null,
      providerStatus: t.provider_status || null,
    })))
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.get('/tables', ...managerOrOwner, async (req, res) => {
  try {
    const scope = await getBranchContext(req, {
      requestedBranchId: req.query.branchId,
      allowOwnerAll: false,
    })
    const { rows } = await query(
      `SELECT t.id, t.table_number, t.branch_id, b.name AS branch_name, t.created_at,
              t.waiter_id, t.waiter_assigned_at, t.waiter_assigned_via,
              CASE WHEN u.is_active THEN u.full_name END AS waiter_name,
              assigner.full_name AS assigned_by_name
       FROM dining_tables t
       JOIN branches b ON b.id = t.branch_id
       LEFT JOIN users u ON u.id = t.waiter_id
       LEFT JOIN users assigner ON assigner.id = t.waiter_assigned_by
       WHERE t.business_id = $1 AND t.branch_id = $2
       ORDER BY t.table_number`,
      [scope.businessId, scope.branchId]
    )
    res.json(rows.map((row) => ({
      id: row.id,
      tableNumber: row.table_number,
      branchId: row.branch_id,
      branchName: row.branch_name,
      createdAt: row.created_at,
      // A deactivated waiter no longer holds the table.
      waiterId: row.waiter_name ? row.waiter_id : null,
      waiterName: row.waiter_name || '',
      assignedAt: row.waiter_name ? row.waiter_assigned_at : null,
      assignedVia: row.waiter_name ? row.waiter_assigned_via : null,
      assignedBy: row.waiter_name ? row.assigned_by_name || '' : '',
    })))
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

// GET /api/manager/tables/waiters?branchId= — active waiters of the branch, to assign tables to.
router.get('/tables/waiters', ...managerOrOwner, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: false })
    // onShift: the waiter has clocked in and not out (available right now); listed first.
    const { rows } = await query(
      `SELECT u.id, u.full_name,
              (SELECT COUNT(*)::int FROM dining_tables t WHERE t.waiter_id = u.id AND t.branch_id = $2) AS tables,
              EXISTS (SELECT 1 FROM staff_shifts s WHERE s.user_id = u.id AND s.ended_at IS NULL) AS on_shift
       FROM users u
       WHERE u.business_id = $1 AND u.role = 'waiter' AND u.is_active = TRUE
         AND (u.branch_id = $2 OR u.branch_id IS NULL)
       ORDER BY on_shift DESC, u.full_name`,
      [scope.businessId, scope.branchId]
    )
    res.json(rows.map((u) => ({ id: u.id, name: u.full_name, tables: Number(u.tables) || 0, onShift: u.on_shift === true })))
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

// PATCH /api/manager/tables/:id/waiter  Body: { waiterId | null, branchId? }
// Gives the table (and its QR orders still in progress) to a waiter, or frees it.
router.patch('/tables/:id/waiter', ...managerOrOwner, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.body?.branchId || req.query.branchId, allowOwnerAll: false })
    const waiterId = req.body?.waiterId ? String(req.body.waiterId) : null
    if (!/^[0-9a-f-]{36}$/i.test(String(req.params.id))) return res.status(404).json({ error: 'Table not found in this branch.' })
    if (waiterId && !/^[0-9a-f-]{36}$/i.test(waiterId)) return res.status(400).json({ error: 'Choose a waiter.' })
    const result = await assignTableWaiter(req, scope, { tableId: req.params.id, waiterId })
    res.json(result)
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

// PATCH /api/manager/tables/number/:tableNumber/waiter  Body: { waiterId | null, branchId? }
// The same by table number: a ready-made table (1–100) not used yet is registered when it
// gets its first waiter (My account lists every ready-made table).
router.patch('/tables/number/:tableNumber/waiter', ...managerOrOwner, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.body?.branchId || req.query.branchId, allowOwnerAll: false })
    const waiterId = req.body?.waiterId ? String(req.body.waiterId) : null
    const tableNumber = Number(req.params.tableNumber)
    if (!/^\d+$/.test(String(req.params.tableNumber)) || !Number.isSafeInteger(tableNumber) || tableNumber <= 0) {
      return res.status(404).json({ error: 'Table not found in this branch.' })
    }
    if (waiterId && !/^[0-9a-f-]{36}$/i.test(waiterId)) return res.status(400).json({ error: 'Choose a waiter.' })
    const result = await assignTableWaiter(req, scope, { tableNumber, waiterId })
    res.json(result)
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

// Owners can always add tables; managers only when the owner granted 'manage_tables'.
router.post('/tables', ...managerOrOwner, requireGrant('manage_tables'), async (req, res) => {
  const tableNumber = Number(req.body.tableNumber)
  if (!Number.isSafeInteger(tableNumber) || tableNumber <= 0) {
    return res.status(400).json({ error: 'Enter a whole table number greater than zero.' })
  }

  try {
    const scope = await getBranchContext(req, {
      requestedBranchId: req.body.branchId,
      allowOwnerAll: false,
    })
    const { rows } = await query(
      `INSERT INTO dining_tables (business_id, branch_id, table_number, created_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (business_id, branch_id, table_number) DO NOTHING
       RETURNING id, table_number, branch_id, created_at`,
      [scope.businessId, scope.branchId, tableNumber, req.user.id]
    )
    if (!rows.length) {
      return res.status(409).json({ error: `Table ${tableNumber} already exists in this branch.` })
    }
    const { rows: branchRows } = await query(
      'SELECT name FROM branches WHERE id = $1 AND business_id = $2',
      [scope.branchId, scope.businessId]
    )
    await logAudit({
      userId: req.user.id,
      actorName: req.user.full_name || req.user.email,
      action: `Added Table ${tableNumber} for QR ordering`,
      targetModule: 'Tables',
      ipAddress: getClientIp(req),
      businessId: scope.businessId,
      metadata: { tableNumber, branchId: scope.branchId },
    })
    res.status(201).json({
      id: rows[0].id,
      tableNumber: rows[0].table_number,
      branchId: rows[0].branch_id,
      branchName: branchRows[0]?.name || '',
      createdAt: rows[0].created_at,
    })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

router.post('/transfers/:id/approve', ...managerOrOwner, async (req, res) => {
  try {
    const { id } = req.params
    const { action } = req.body
    const scope = await getBranchContext(req, { requestedBranchId: req.body.branchId || req.query.branchId, allowOwnerAll: true })
    if (!['approved', 'rejected'].includes(action)) {
      return res.status(400).json({ error: 'Action must be "approved" or "rejected".' })
    }
    let result
    if (action === 'approved') {
      result = await initiateOutboundPayout({
        type: 'transfer',
        payoutId: id,
        businessId: scope.businessId,
        branchId: scope.branchId,
        approverId: req.user.id,
      })
    } else {
      const { rows } = await query(
        `UPDATE transfers
         SET status = 'rejected', manager_approval = 1, manager_approved_by = $1, approved_at = NOW()
         WHERE id = $2 AND business_id = $3
           AND ($4::uuid IS NULL OR branch_id = $4) AND status = 'pending'
         RETURNING *`,
        [req.user.id, id, scope.businessId, scope.branchId]
      )
      if (!rows.length) return res.status(404).json({ error: 'Pending transfer not found.' })
      result = rows[0]
    }

    await logAudit({
       userId: req.user.id,
       actorName: req.user.full_name || req.user.email,
       action: action === 'approved'
         ? `Approved transfer ${id}; payout status is ${result.status}`
         : `Rejected transfer ${id}`,
       targetModule: 'Transfers',
       ipAddress: getClientIp(req),
       businessId: req.user?.businessId,
    })

    res.json(result)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.post('/transfers/:id/status', ...managerOrOwner, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.body.branchId || req.query.branchId, allowOwnerAll: true })
    const result = await checkOutboundPayoutStatus({
      type: 'transfer',
      payoutId: req.params.id,
      businessId: scope.businessId,
      branchId: scope.branchId,
    })
    res.json(result)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.get('/withdrawals/pending', ...managerOrOwner, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `SELECT w.*, u.full_name AS initiated_by_name
         FROM withdrawals w
         LEFT JOIN users u ON u.id = w.initiated_by
        WHERE w.status IN ('pending', 'processing') AND w.business_id = $1
          AND ($2::uuid IS NULL OR w.branch_id = $2)
         ORDER BY w.created_at DESC`,
      [scope.businessId, scope.branchId]
    )

    await logAudit({
      userId: req.user.id,
      actorName: req.user.full_name || req.user.email,
      action: 'Viewed pending withdrawals',
      targetModule: 'Withdrawals',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
    })

    res.json(rows.map((w) => ({
      id: w.id,
      phoneNumber: w.phone_number,
      purpose: w.purpose,
      amount: Number(w.amount),
      initiatedBy: w.initiated_by_name,
      createdAt: w.created_at,
      method: w.payout_method,
      status: w.status,
      payoutReference: w.payout_reference || null,
      providerStatus: w.provider_status || null,
    })))
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.post('/withdrawals/:id/approve', ...managerOrOwner, async (req, res) => {
  try {
    const { id } = req.params
    const { action } = req.body
    if (!['approved', 'rejected'].includes(action)) {
      return res.status(400).json({ error: 'Action must be "approved" or "rejected".' })
    }
    const scope = await getBranchContext(req, { requestedBranchId: req.body.branchId || req.query.branchId, allowOwnerAll: true })
    let result
    if (action === 'approved') {
      result = await initiateOutboundPayout({
        type: 'withdrawal',
        payoutId: id,
        businessId: scope.businessId,
        branchId: scope.branchId,
        approverId: req.user.id,
      })
    } else {
      const { rows } = await query(
        `UPDATE withdrawals
         SET status = 'cancelled', approved_by = $1, approved_at = NOW()
         WHERE id = $2 AND business_id = $3
           AND ($4::uuid IS NULL OR branch_id = $4) AND status = 'pending'
         RETURNING *`,
        [req.user.id, id, scope.businessId, scope.branchId]
      )
      if (!rows.length) return res.status(404).json({ error: 'Pending withdrawal not found.' })
      result = rows[0]
    }

    await logAudit({
      userId: req.user.id,
      actorName: req.user.full_name || req.user.email,
      action: action === 'approved'
        ? `Approved withdrawal ${id}; payout status is ${result.status}`
        : `Rejected withdrawal ${id}`,
      targetModule: 'Withdrawals',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
    })

    res.json(result)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.post('/withdrawals/:id/status', ...managerOrOwner, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.body.branchId || req.query.branchId, allowOwnerAll: true })
    const result = await checkOutboundPayoutStatus({
      type: 'withdrawal',
      payoutId: req.params.id,
      businessId: scope.businessId,
      branchId: scope.branchId,
    })
    res.json(result)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// GET /api/manager/refunds
// Full refund history for the manager's business.
router.get('/refunds', ...managerOrOwner, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `SELECT r.id, r.amount, r.reason, r.status, r.recipient_phone, r.payout_method, r.created_at,
              o.order_number
       FROM refunds r
       JOIN orders o ON o.id = r.order_id
       WHERE r.business_id = $1 AND o.business_id = $1
         AND ($2::uuid IS NULL OR o.branch_id = $2)
       ORDER BY r.created_at DESC`,
      [scope.businessId, scope.branchId]
    )
    res.json(rows.map((r) => ({
      id: r.id,
      order: r.order_number || r.order_id,
      amount: Number(r.amount),
      reason: r.reason || '',
      status: r.status,
      phone: r.recipient_phone || '',
      payoutMethod: r.payout_method || '',
      date: r.created_at ? new Date(r.created_at).toLocaleString() : '—',
    })))
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.get('/refunds/pending', ...managerOnly, async (req, res) => {
  try {
    const scope = await getBranchContext(req)
    const { rows } = await query(
      `SELECT r.*, o.id AS order_id, o.order_number
        FROM refunds r
        JOIN orders o ON o.id = r.order_id AND o.business_id = r.business_id
        WHERE r.status IN ('pending', 'processing', 'failed') AND r.business_id = $1 AND o.branch_id = $2
        ORDER BY r.created_at DESC`,
      [scope.businessId, scope.branchId]
    )

await logAudit({
       userId: req.user.id,
       actorName: req.user.full_name || req.user.email,
       action: 'Viewed pending refunds',
       targetModule: 'Refunds',
       ipAddress: getClientIp(req),
       businessId: req.user?.businessId,
     })

    res.json(rows.map((r) => ({
      id: r.id,
      order: r.order_number || r.order_id,
      amount: Number(r.amount),
      reason: r.reason || '',
      phone: r.recipient_phone || '',
      payoutMethod: r.payout_method || '',
      status: r.status,
    })))
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// POST /api/manager/refunds
// Waiters and managers create refund requests; a manager approval initiates the MoMo payout.
router.post('/refunds', ...managerOwnerWaiter, async (req, res) => {
  let client
  try {
    const { orderId, amount, reason } = req.body
    const refundAmount = Number(amount)
    const payoutMethod = req.body.payoutMethod
    if (!orderId || !Number.isFinite(refundAmount) || refundAmount <= 0 || !String(reason || '').trim() || !['mtn_momo', 'airtel_money'].includes(payoutMethod)) {
      return res.status(400).json({ error: 'Order, valid amount, recipient phone, payout provider, and reason are required.' })
    }
    const scope = await getBranchContext(req, {
      requestedBranchId: req.body.branchId || req.query.branchId,
      allowOwnerAll: false,
    })
    client = await pool.connect()
    await client.query('BEGIN')
    const { rows: orderRows } = await client.query(
      `SELECT id, order_number, customer_phone, total_amount, status FROM orders
       WHERE id = $1 AND business_id = $2 AND branch_id = $3
       FOR UPDATE`,
      [orderId, scope.businessId, scope.branchId]
    )
    if (!orderRows.length) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: 'Order not found.' })
    }
    const order = orderRows[0]
    if (order.status !== 'Paid') {
      await client.query('ROLLBACK')
      return res.status(400).json({ error: `Refunds are only allowed for paid orders. Current status: ${order.status}` })
    }
    let payoutRequest
    try {
      payoutRequest = createOutboundPayoutRequest({
        phone: req.body.phone || order.customer_phone,
        amount: refundAmount,
        method: payoutMethod,
      })
    } catch (validationError) {
      await client.query('ROLLBACK')
      return res.status(400).json({ error: validationError.message })
    }
    const refundPhone = payoutRequest.phone
    const { rows: refundRows } = await client.query(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM refunds
       WHERE order_id = $1 AND status IN ('pending', 'processing', 'approved')`,
      [orderId]
    )
    const remaining = Number(order.total_amount) - Number(refundRows[0]?.total || 0)
    if (refundAmount > remaining) {
      await client.query('ROLLBACK')
      return res.status(400).json({ error: `Refund amount cannot exceed the remaining refundable amount of ${Math.max(remaining, 0)}.` })
    }
    const { rows } = await client.query(
      `INSERT INTO refunds (business_id, branch_id, order_id, amount, reason, recipient_phone, payout_method, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', NOW(), NOW()) RETURNING *`,
      [scope.businessId, scope.branchId, orderId, payoutRequest.amount, String(reason).trim(), refundPhone, payoutRequest.method]
    )
    const refund = rows[0]
    await client.query('COMMIT')
    await sealTransaction('refunds', refund.id, 'created')
    await logAudit({
      userId: req.user.id,
      actorName: req.user.full_name || req.user.email,
      action: `Requested refund of ${payoutRequest.amount} for order ${order.order_number || orderId} to ${payoutRequest.method} phone ${refundPhone} (${reason})`,
      targetModule: 'Refunds',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
      metadata: { refundId: refund.id, orderId, amount: payoutRequest.amount, phone: refundPhone, payoutMethod: payoutRequest.method },
    })
    res.status(201).json({
      id: refund.id,
      order: order.order_number || orderId,
      amount: Number(refund.amount),
      reason: refund.reason,
      status: refund.status,
      phone: refundPhone,
      payoutMethod: refund.payout_method,
    })
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {})
    res.status(500).json({ error: error.message })
  } finally {
    client?.release()
  }
})

router.post('/refunds/:id/approve', ...managerOnly, async (req, res) => {
  try {
    const { id } = req.params
    const { action } = req.body
    const scope = await getBranchContext(req)
    if (!['approved', 'rejected'].includes(action)) {
      return res.status(400).json({ error: 'Action must be "approved" or "rejected".' })
    }
    let result
    if (action === 'approved') {
      result = await initiateOutboundPayout({
        type: 'refund',
        payoutId: id,
        businessId: scope.businessId,
        branchId: scope.branchId,
        approverId: req.user.id,
      })
    } else {
      const { rows } = await query(
        `UPDATE refunds SET status = 'rejected', approved_by = $1, approved_at = NOW(), updated_at = NOW()
          WHERE id = $2 AND business_id = $3 AND branch_id = $4 AND status = 'pending' RETURNING *`,
        [req.user.id, id, scope.businessId, scope.branchId],
      )
      if (!rows.length) return res.status(404).json({ error: 'Pending refund not found.' })
      result = rows[0]
    }
await logAudit({
       userId: req.user.id,
       actorName: req.user.full_name || req.user.email,
       action: action === 'approved'
         ? `Initiated mobile-money refund payout ${id}; status is ${result.status}`
         : `Rejected refund ${id}`,
       targetModule: 'Refunds',
       ipAddress: getClientIp(req),
       businessId: req.user?.businessId,
     })
    res.json(result)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.post('/refunds/:id/status', ...managerOnly, async (req, res) => {
  try {
    const scope = await getBranchContext(req)
    const result = await checkOutboundPayoutStatus({
      type: 'refund',
      payoutId: req.params.id,
      businessId: scope.businessId,
      branchId: scope.branchId,
    })
    res.json(result)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.get('/payrolls/pending', ...managerOrOwner, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `SELECT s.*, u.full_name AS user_name
         FROM salary_payments s
         LEFT JOIN users u ON u.id = s.user_id
         WHERE s.status IN ('pending', 'processing', 'failed') AND s.business_id = $1
           AND ($2::uuid IS NULL OR s.branch_id = $2)
         ORDER BY s.created_at DESC`,
      [scope.businessId, scope.branchId]
    )

    await logAudit({
       userId: req.user.id,
       actorName: req.user.full_name || req.user.email,
       action: 'Viewed pending payrolls',
       targetModule: 'Payroll',
       ipAddress: getClientIp(req),
       businessId: req.user?.businessId,
    })

    res.json(rows.map((s) => ({
      id: s.id,
      name: s.user_name || s.name || 'Unknown',
      phone: s.phone || '',
      amount: s.amount,
      netAmount: Number(s.net_amount) || 0,
      method: s.method,
      grossAmount: Number(s.gross_amount) || 0,
      period: s.pay_period || (s.pay_period_start ? new Date(s.pay_period_start).toISOString().slice(0, 7) : '—'),
      status: s.status,
      providerStatus: s.provider_status || null,
    })))
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.post('/payrolls/:id/approve', ...managerOrOwner, async (req, res) => {
  try {
    const { id } = req.params
    const { action } = req.body
    const scope = await getBranchContext(req, { requestedBranchId: req.body.branchId || req.query.branchId, allowOwnerAll: true })
    if (!['approved', 'rejected'].includes(action)) {
      return res.status(400).json({ error: 'Action must be "approved" or "rejected".' })
    }
    let result
    if (action === 'approved') {
      result = await initiateSalaryPayout({
        salaryPaymentId: id,
        businessId: scope.businessId,
        branchId: scope.branchId,
        approverId: req.user.id,
      })
      await logAudit({
        userId: req.user.id,
        actorName: req.user.full_name || req.user.email,
        action: `Started ${result.method} salary payout for ${result.phone}: ${result.amount} (ref: ${result.reference})`,
        targetModule: 'Payroll',
        ipAddress: getClientIp(req),
        businessId: req.user?.businessId,
        metadata: { salaryPaymentId: id, amount: result.amount, reference: result.reference, status: result.status },
      })
    } else {
      const { rows } = await query(
        `UPDATE salary_payments SET status = 'rejected', approved_by = $1, approved_at = NOW()
          WHERE id = $2 AND business_id = $3
            AND ($4::uuid IS NULL OR branch_id = $4) AND status = 'pending'
          RETURNING id, status, user_id, bonus`,
        [req.user.id, id, scope.businessId, scope.branchId],
      )
      if (!rows.length) return res.status(404).json({ error: 'Pending payroll not found.' })
      // The bonus was cleared when the request was made; give it back.
      if (rows[0].user_id && Number(rows[0].bonus) > 0) {
        await query(
          `UPDATE users SET bonus = COALESCE(bonus, 0) + $1, updated_at = NOW() WHERE id = $2 AND business_id = $3`,
          [Number(rows[0].bonus), rows[0].user_id, scope.businessId]
        )
      }
      result = { id: rows[0].id, status: rows[0].status }
    }

    await logAudit({
       userId: req.user.id,
       actorName: req.user.full_name || req.user.email,
       action: `${action === 'approved' ? 'Started payout for' : 'Rejected'} payroll ${id}`,
       targetModule: 'Payroll',
       ipAddress: getClientIp(req),
       businessId: req.user?.businessId,
    })

    res.json(result)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.post('/payrolls/:id/status', ...managerOrOwner, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.body.branchId || req.query.branchId, allowOwnerAll: true })
    const result = await checkSalaryPayoutStatus({
      salaryPaymentId: req.params.id,
      businessId: scope.businessId,
      branchId: scope.branchId,
    })
    await logAudit({
      userId: req.user.id,
      actorName: req.user.full_name || req.user.email,
      action: `Checked salary payout status for payroll ${req.params.id}: ${result.status}`,
      targetModule: 'Payroll',
      ipAddress: getClientIp(req),
      businessId: req.user?.businessId,
      metadata: { salaryPaymentId: req.params.id, status: result.status, providerStatus: result.providerStatus },
    })
    res.json(result)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

router.get('/audit-logs', ...managerOnly, async (req, res) => {
  try {
    const { where, params } = buildAuditVisibilityClause({
      role: req.user?.role,
      businessId: req.user?.businessId,
      userId: req.user?.id,
      actorName: req.user?.full_name || req.user?.email,
    })

    const { rows } = await query(
      `SELECT al.id, al.actor_id AS user_id, al.actor_name AS actor, al.action,
              al.target_module AS targetModule, al.ip_address AS ipAddress, al.created_at,
              u.role AS userRole
       FROM audit_logs al
       LEFT JOIN users u ON u.id = al.actor_id
       ${where}
       ORDER BY al.created_at DESC`,
      params
    )
    res.json(rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      actor: r.actor,
      action: r.action,
      targetModule: r.targetModule,
      ipAddress: r.ipAddress,
      time: new Date(r.created_at).toLocaleString(),
      userRole: r.userRole || 'system',
    })))
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Stock report
router.get('/reports/stock', ...managerOnly, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: false })
    const { rows } = await query(
      `SELECT ROW_NUMBER() OVER (ORDER BY p.name ASC) AS seq,
              p.name, p.category, p.selling_price, p.stock_unit, p.low_stock_threshold,
              COALESCE(bs.quantity, p.quantity, 0) AS quantity, p.created_at
       FROM products p
       LEFT JOIN branch_stock bs ON bs.product_id = p.id AND bs.branch_id = $2
       WHERE p.business_id = $1 AND p.branch_id = $2
       ORDER BY p.name ASC`,
      [scope.businessId, scope.branchId]
    )
    res.json(rows.map(p => ({
      id: String(p.seq).padStart(2, '0'),
      name: p.name,
      category: p.category || '—',
      price: Number(p.selling_price || 0),
      quantity: Number(p.quantity || 0),
      unit: p.stock_unit || 'unit',
      minStockLevel: Number(p.low_stock_threshold) || 0,
      createdAt: p.created_at,
    })))
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Transfers approved report
router.get('/reports/transfers', ...managerOnly, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const { rows } = await query(
      `SELECT t.id, t.amount, t.description, t.status, t.manager_approval, t.approved_at, t.created_at,
              u1.full_name AS from_name, u2.full_name AS to_name, u2.phone AS to_phone
       FROM transfers t
       LEFT JOIN users u1 ON u1.id = t.from_user
       LEFT JOIN users u2 ON u2.id = t.to_user
      WHERE t.business_id = $1 AND ($2::uuid IS NULL OR t.branch_id = $2)
       ORDER BY t.created_at DESC`,
          [scope.businessId, scope.branchId]
    )
    res.json(rows.map(t => ({
      id: t.id,
      from: t.from_name || 'Unknown',
      to: t.to_name || t.to_phone || 'Unknown',
      amount: Number(t.amount || 0),
      description: t.description || '',
      status: t.status,
      managerApproval: t.manager_approval ? 'Approved' : 'Pending',
      approvedAt: t.approved_at,
      createdAt: t.created_at,
    })))
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

        router.get('/reports/payrolls', ...managerOrOwner, async (req, res) => {
  try {
            const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
            const { businessId, branchId } = scope
    const { month } = req.query

    if (month && !/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: 'Month must be in YYYY-MM format (e.g. 2026-08).' })
    }
    const selectedMonth = month || new Date().toISOString().slice(0, 7)

    // All employees (every user) in the business so the report never misses anyone
    const { rows: employees } = await query(
      `SELECT u.id, u.full_name, u.email, u.phone, u.role, u.salary, u.is_active, u.created_at
       FROM users u
      WHERE u.business_id = $1 AND ($2::uuid IS NULL OR u.branch_id = $2)
       ORDER BY u.full_name ASC`,
          [businessId, branchId]
    )

    // Every salary record recorded for this business (permanent history)
    const { rows: payments } = await query(
      `SELECT s.id, s.user_id, s.name, s.phone, s.amount, s.gross_amount, s.net_amount,
              s.status, s.pay_period, s.pay_period_start, s.pay_period_end, s.paid_at,
              s.approved_at, s.created_at, u.full_name AS user_name
       FROM salary_payments s
       LEFT JOIN users u ON u.id = s.user_id
      WHERE s.business_id = $1 AND ($2::uuid IS NULL OR s.branch_id = $2)
       ORDER BY s.created_at DESC`,
          [businessId, branchId]
    )

    const monthOf = (d) => {
      if (!d) return null
      const dt = new Date(d)
      if (Number.isNaN(dt.getTime())) return null
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`
    }

    const monthsBetween = (startDate, endDate) => {
      const months = []
      const start = new Date(startDate)
      const end = new Date(endDate)
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return months
      start.setDate(1)
      start.setHours(0, 0, 0, 0)
      const endMonth = new Date(end.getFullYear(), end.getMonth(), 1)
      const cursor = new Date(start)
      while (cursor <= endMonth) {
        months.push(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`)
        cursor.setMonth(cursor.getMonth() + 1)
      }
      return months
    }

    const PAID_STATUSES = new Set(['Paid', 'approved', 'completed'])

    // Every month appearing in the salary history + the last 6 calendar months, for the dropdown
    const availMonths = new Set([selectedMonth])
    for (const p of payments) {
      for (const d of [p.pay_period_start, p.paid_at, p.approved_at, p.created_at]) {
        const m = monthOf(d)
        if (m) availMonths.add(m)
      }
      if (p.pay_period && p.pay_period.length >= 7) availMonths.add(p.pay_period.slice(0, 7))
    }
    const current = new Date()
    for (let i = 0; i < 6; i++) {
      const d = new Date(current.getFullYear(), current.getMonth() - i, 1)
      availMonths.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
    }
    const months = [...availMonths].filter(Boolean).sort()

    const rows = employees.map((u) => {
      const ups = payments.filter((p) => p.user_id === u.id || (p.user_id == null && p.name && p.name.toLowerCase() === (u.full_name || '').toLowerCase()))
      const paidMonthsSet = new Set(
        ups
          .filter((p) => PAID_STATUSES.has(p.status))
          .map((p) => monthOf(p.pay_period_start || p.paid_at || p.approved_at || p.created_at))
          .filter(Boolean)
      )
      const paidMonths = [...paidMonthsSet].sort()
      const expectedMonths = monthsBetween(u.created_at || current, current)
      const unpaidMonths = expectedMonths.filter((m) => !paidMonthsSet.has(m) && m !== selectedMonth)
      const paidForMonth = paidMonthsSet.has(selectedMonth)
      const sel = ups.find((p) => PAID_STATUSES.has(p.status) && monthOf(p.pay_period_start || p.paid_at || p.created_at) === selectedMonth)

      return {
        id: u.id,
        employee: u.full_name || 'Unknown',
        email: u.email || '',
        phone: u.phone || '',
        role: u.role || '',
        salary: Number(u.salary) || 0,
        isActive: u.is_active !== false,
        amount: sel ? Number(sel.amount) || 0 : 0,
        grossAmount: sel ? Number(sel.gross_amount) || 0 : 0,
        netAmount: sel ? Number(sel.net_amount) || 0 : 0,
        period: sel ? (sel.pay_period || monthOf(sel.pay_period_start) || '—') : '—',
        status: paidForMonth ? 'Paid' : 'Not Paid',
        paidMonths,
        unpaidMonths,
        approvedAt: sel?.approved_at || null,
        createdAt: sel?.created_at || null,
      }
    })

    // Legacy payments linked to a user yet still kept in the report so nothing is lost
    const legacy = payments
      .filter((p) => !p.user_id && p.name)
      .map((p) => ({
        id: p.id,
        employee: p.name || 'Unknown',
        amount: Number(p.amount || 0),
        period: p.pay_period || monthOf(p.pay_period_start) || '—',
        status: p.status || '—',
        approvedAt: p.approved_at,
        createdAt: p.created_at,
      }))

    res.json({ month: selectedMonth, months, employees: rows, legacy })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Refunds approved report
router.get('/reports/refunds', ...managerOnly, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: false })
    const { rows } = await query(
      `SELECT r.id, r.amount, r.reason, r.status, r.approved_by, r.created_at,
              o.id AS order_id, o.order_number
       FROM refunds r
       JOIN orders o ON o.id = r.order_id
       WHERE r.business_id = $1 AND o.business_id = $1 AND o.branch_id = $2
       ORDER BY r.created_at DESC`,
      [scope.businessId, scope.branchId]
    )
    res.json(rows.map(r => ({
      id: r.id,
      order: r.order_number || r.order_id,
      amount: Number(r.amount || 0),
      reason: r.reason || '',
      status: r.status,
      createdAt: r.created_at,
    })))
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Revenue report
router.get('/reports/revenue', ...managerOnly, async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: false })
    const { from, to } = req.query
    const clauses = ['o.business_id = $1', 'o.branch_id = $2', "LOWER(BTRIM(o.status::text)) IN ('paid', 'served')"]
    const params = [scope.businessId, scope.branchId]
    let idx = 3
    if (from) { clauses.push(`o.created_at >= $${idx++}`); params.push(from) }
    if (to) { clauses.push(`o.created_at < $${idx++}`); params.push(to) }
    const where = clauses.join(' AND ')

    const { rows } = await query(
      `SELECT o.id, o.order_number, o.table_number, o.status, o.total_amount, o.source, o.created_at,
              (
                SELECT COALESCE(json_agg(json_build_object(
                  'name', p.name, 'quantity', oi.quantity, 'price', oi.unit_price, 'lineTotal', oi.line_total
                )), '[]')
                FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = o.id
              ) AS items
       FROM orders o
       WHERE ${where}
       ORDER BY o.created_at DESC`,
      params
    )
    const orders = rows.map(o => ({
      id: o.id,
      orderNumber: o.order_number,
      tableNumber: o.table_number,
      status: o.status,
      source: o.source,
      total: Number(o.total_amount || 0),
      items: o.items || [],
      createdAt: o.created_at,
    }))
    const financialSummary = await getFinancialSummary(scope.businessId, scope.branchId)
    const totalRevenue = financialSummary.totalSales
    const bySource = { qr: 0, waiter: 0, other: 0 }
    orders.forEach(o => { const src = o.source === 'qr' || o.source === 'waiter' ? o.source : 'other'; bySource[src] += o.total })
    res.json({
      orders,
      totalRevenue,
      totalSales: financialSummary.totalSales,
      vatTotal: financialSummary.vatTotal,
      netProfit: financialSummary.netProfit,
      bySource,
      totalOrders: orders.length,
    })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

export default router
