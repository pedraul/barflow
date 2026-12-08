import { query } from '../config/database.js'
import { logAudit, getClientIp } from '../utils/audit.js'
import { actorOf, logWorkEvent, finishWork } from './orderWork.js'
import { confirmCashPayment, initiatePayment } from './paymentService.js'
import { recordOrderEvent } from './orderHistory.js'

/**
 * Tables and their waiters.
 *
 * Each dining table can have one waiter. QR orders placed at the table go to that waiter
 * (orders.user_id). A waiter gets a table by scanning its QR code (when nobody has it), or a
 * manager / owner assigns it. A QR customer's payment is shown to them as confirmed only once
 * the table's waiter scanned the table (see paymentService.needsWaiterConfirmation).
 */

/**
 * Tables 1–100 of every branch are ready-made: their QR codes are printed from My account
 * without adding the tables first. Such a table is registered (gets a dining_tables row) the
 * first time a manager gives it to a waiter or a waiter scans its QR code.
 */
export const READY_MADE_TABLES = 100

export function isReadyMadeTableNumber(value) {
  const text = String(value ?? '').trim()
  if (!/^\d+$/.test(text)) return false
  const number = Number(text)
  return number >= 1 && number <= READY_MADE_TABLES
}

// Orders still in progress at a table: not cancelled, and not paid-and-confirmed.
const ACTIVE_TABLE_ORDER = `o.status <> 'Cancelled' AND (o.status <> 'Paid' OR o.payment_confirmed_at IS NULL)`

function httpError(statusCode, message) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

/** The active waiter of a table, or null. `tableNumber` may be text ("5") or a number. */
export async function findTableWaiter({ businessId, branchId, tableNumber }) {
  const number = String(tableNumber ?? '').trim()
  if (!/^\d+$/.test(number) || !businessId || !branchId) return null
  const { rows } = await query(
    `SELECT t.id AS table_id, u.id AS waiter_id, u.full_name AS waiter_name
     FROM dining_tables t
     JOIN users u ON u.id = t.waiter_id AND u.is_active = TRUE AND u.business_id = t.business_id
     WHERE t.business_id = $1 AND t.branch_id = $2 AND t.table_number = $3::integer`,
    [businessId, branchId, number]
  )
  return rows[0] || null
}

/**
 * Gives the table's in-progress QR orders to `waiter`. With `onlyUnassigned`, orders that
 * already have a waiter keep theirs. Returns the orders that changed hands.
 */
export async function handOverTableOrders({ businessId, branchId, tableNumber, waiter, onlyUnassigned = false, note, by }) {
  const { rows } = await query(
    `UPDATE orders o
     SET user_id = $4
     WHERE o.business_id = $1 AND o.branch_id = $2 AND o.table_number = $3::text
       AND o.source = 'qr'
       AND ${ACTIVE_TABLE_ORDER}
       AND o.user_id IS DISTINCT FROM $4
       AND ($5::boolean = FALSE OR o.user_id IS NULL)
     RETURNING o.id, o.order_number`,
    [businessId, branchId, String(tableNumber), waiter.userId, onlyUnassigned]
  )
  for (const order of rows) {
    await logWorkEvent(null, {
      orderId: order.id,
      businessId,
      branchId,
      station: 'waiter',
      stage: 'assigned',
      actor: waiter,
      note,
    }).catch((error) => console.error('[order work] assignment not logged:', error.message))
    await recordOrderEvent(null, { orderId: order.id, by: by || waiter.userName, note }).catch(() => {})
    // A payment already waiting for confirmation now waits for the new waiter.
    await query(
      `UPDATE order_work_log SET user_id = $2, user_name = $3, user_role = 'waiter'
       WHERE order_id = $1 AND stage = 'payment' AND ended_at IS NULL`,
      [order.id, waiter.userId, waiter.userName]
    ).catch(() => {})
  }
  return rows
}

async function loadTable({ businessId, branchId, tableId = null, tableNumber = null }) {
  if (!tableId && tableNumber == null) return null
  const { rows } = await query(
    `SELECT t.id, t.table_number, t.branch_id, t.business_id, t.created_at, t.waiter_id, t.waiter_assigned_at, t.waiter_assigned_via,
            u.full_name AS waiter_name, u.is_active AS waiter_active, u.role AS waiter_role,
            b.name AS branch_name
     FROM dining_tables t
     LEFT JOIN users u ON u.id = t.waiter_id
     JOIN branches b ON b.id = t.branch_id
     WHERE t.business_id = $1
       AND ($2::uuid IS NULL OR t.branch_id = $2)
       AND ($3::uuid IS NULL OR t.id = $3)
       AND ($4::integer IS NULL OR t.table_number = $4)
     LIMIT 1`,
    [businessId, branchId || null, tableId, tableNumber == null ? null : Number(tableNumber)]
  )
  return rows[0] || null
}

/** Registers ready-made table `tableNumber` (1–100) of an active branch; returns it, or null. */
async function registerReadyMadeTable({ businessId, branchId, tableNumber, createdBy }) {
  if (!isReadyMadeTableNumber(tableNumber) || !businessId || !branchId) return null
  // A table registered meanwhile (by someone else) is kept as it is.
  await query(
    `INSERT INTO dining_tables (business_id, branch_id, table_number, created_by)
     SELECT b.business_id, b.id, $3, $4 FROM branches b
     WHERE b.id = $2 AND b.business_id = $1 AND b.is_active = TRUE
     ON CONFLICT (business_id, branch_id, table_number) DO NOTHING`,
    [businessId, branchId, Number(tableNumber), createdBy || null]
  )
  return loadTable({ businessId, branchId, tableNumber })
}

async function setTableWaiter(table, { waiterId, assignedBy, via }) {
  await query(
    `UPDATE dining_tables
     SET waiter_id = $2,
         waiter_assigned_at = CASE WHEN $2::uuid IS NULL THEN NULL ELSE NOW() END,
         waiter_assigned_by = $3,
         waiter_assigned_via = CASE WHEN $2::uuid IS NULL THEN NULL ELSE $4 END
     WHERE id = $1`,
    [table.id, waiterId || null, assignedBy || null, via]
  )
}

/**
 * Manager / owner: give a table to a waiter (or nobody, with waiterId = null).
 * The table is given by `tableId`, or by `tableNumber`: a ready-made table (1–100) that is not
 * registered yet is registered when it gets its first waiter.
 * `scope` comes from getBranchContext (one branch).
 */
export async function assignTableWaiter(req, scope, { tableId = null, tableNumber = null, waiterId }) {
  let table = await loadTable({
    businessId: scope.businessId,
    branchId: scope.branchId,
    tableId,
    tableNumber: tableId ? null : tableNumber,
  })
  if (!table && (tableId || !isReadyMadeTableNumber(tableNumber))) throw httpError(404, 'Table not found in this branch.')

  let waiter = null
  if (waiterId) {
    const { rows } = await query(
      `SELECT id, full_name, role, is_active, branch_id FROM users
       WHERE id = $1 AND business_id = $2`,
      [waiterId, scope.businessId]
    )
    const user = rows[0]
    if (!user || String(user.role).toLowerCase() !== 'waiter') throw httpError(400, 'Choose a waiter of this business.')
    if (!user.is_active) throw httpError(400, `${user.full_name} is deactivated. Choose an active waiter.`)
    if (user.branch_id && String(user.branch_id) !== String(table?.branch_id || scope.branchId)) {
      throw httpError(400, `${user.full_name} works in another branch. Choose a waiter of ${table?.branch_name || 'this branch'}.`)
    }
    waiter = { userId: user.id, userName: user.full_name, userRole: 'waiter' }
  }

  const manager = actorOf(req)
  if (!table) {
    // A ready-made table nobody has used yet: without a waiter there is nothing to save.
    if (!waiter) {
      return { id: null, tableNumber: Number(tableNumber), branchId: scope.branchId, createdAt: null, waiterId: null, waiterName: '', assignedVia: null, ordersHandedOver: 0 }
    }
    table = await registerReadyMadeTable({ businessId: scope.businessId, branchId: scope.branchId, tableNumber, createdBy: manager.userId })
    if (!table) throw httpError(404, 'Table not found in this branch.')
  }
  await setTableWaiter(table, { waiterId: waiter?.userId || null, assignedBy: manager.userId, via: 'manager' })

  let handedOver = []
  if (waiter) {
    handedOver = await handOverTableOrders({
      businessId: scope.businessId,
      branchId: table.branch_id,
      tableNumber: table.table_number,
      waiter,
      by: manager.userName || 'Manager',
      note: `Table ${table.table_number} assigned to waiter ${waiter.userName}; this order now goes to them`,
    })
  }

  await logAudit({
    userId: manager.userId,
    actorName: manager.userName || 'System',
    action: waiter
      ? `Assigned Table ${table.table_number} to waiter ${waiter.userName}`
      : `Removed the waiter of Table ${table.table_number}${table.waiter_name ? ` (${table.waiter_name})` : ''}`,
    targetModule: 'Tables',
    ipAddress: getClientIp(req),
    businessId: scope.businessId,
    metadata: { tableId: table.id, tableNumber: table.table_number, waiterId: waiter?.userId || null, ordersHandedOver: handedOver.length },
  })

  return {
    id: table.id,
    tableNumber: table.table_number,
    branchId: table.branch_id,
    createdAt: table.created_at,
    waiterId: waiter?.userId || null,
    waiterName: waiter?.userName || '',
    assignedVia: waiter ? 'manager' : null,
    ordersHandedOver: handedOver.length,
  }
}

/** The in-progress orders at a table, with their payment state, for the waiter's scan screen. */
export async function tableOrders({ businessId, branchId, tableNumber }) {
  const { rows } = await query(
    `SELECT o.id, o.order_number, o.status, o.total_amount, o.created_at, o.source, o.user_id,
            o.payment_method, o.payment_confirmed_at, u.full_name AS waiter_name,
            pending.method AS pending_method
     FROM orders o
     LEFT JOIN users u ON u.id = o.user_id
     LEFT JOIN LATERAL (
       SELECT p.method FROM payments p
       WHERE p.order_id = o.id AND p.paid_at IS NULL
         AND COALESCE(p.provider_status, 'PENDING') NOT IN ('FAILED', 'TF', 'CANCELLED')
       LIMIT 1
     ) pending ON TRUE
     WHERE o.business_id = $1 AND o.branch_id = $2 AND o.table_number = $3::text
       AND ${ACTIVE_TABLE_ORDER}
       AND o.created_at > NOW() - INTERVAL '24 hours'
     ORDER BY o.created_at`,
    [businessId, branchId, String(tableNumber)]
  )
  return rows.map((o) => ({
    id: o.id,
    orderNumber: o.order_number,
    status: o.status,
    source: o.source,
    total: Number(o.total_amount) || 0,
    createdAt: o.created_at ? new Date(o.created_at).toISOString() : null,
    waiterId: o.user_id || null,
    waiterName: o.waiter_name || '',
    paymentState: o.status === 'Paid'
      ? (o.payment_confirmed_at ? 'confirmed' : 'awaiting_waiter')
      : o.pending_method === 'cash' ? 'cash_pending'
      : o.pending_method ? 'provider_pending'
      : 'unpaid',
    paymentMethod: o.pending_method || o.payment_method || null,
  }))
}

/**
 * A waiter scanned a table's QR code (business, branch and table come from the code).
 *  - a table without a waiter becomes theirs;
 *  - a table of another active waiter is refused (a manager reassigns it);
 *  - QR orders without a waiter go to them;
 *  - payments at the table are confirmed: cash the customer chose to pay is recorded as
 *    received by this waiter, and paid orders (mobile money, cashier) are confirmed, which is
 *    when the customer's screen shows the payment as confirmed.
 * `collectCashFor` lists unpaid QR orders of the table the waiter just took cash for.
 */
export async function scanTable(req, { businessId, branchId, tableNumber, collectCashFor = [] }) {
  const me = actorOf(req)
  if (String(req.user?.role || '').toLowerCase() !== 'waiter') {
    throw httpError(403, 'Only waiters scan tables.')
  }
  const sameId = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase()
  if (!businessId || !sameId(businessId, req.user?.businessId)) {
    throw httpError(403, 'This QR code belongs to another business.')
  }
  businessId = req.user.businessId
  const number = String(tableNumber ?? '').trim()
  if (!/^\d+$/.test(number)) throw httpError(400, 'This is not a table QR code.')
  if (branchId && req.user?.branchId && !sameId(branchId, req.user.branchId)) {
    throw httpError(403, 'This table belongs to another branch.')
  }
  const tableBranchId = req.user?.branchId || branchId
  if (!tableBranchId) throw httpError(400, 'This QR code does not say which branch the table is in.')

  // A ready-made table (1–100) scanned for the first time is registered here.
  const table = await loadTable({ businessId, branchId: tableBranchId, tableNumber: number })
    || await registerReadyMadeTable({ businessId, branchId: tableBranchId, tableNumber: number, createdBy: me.userId })
  if (!table) throw httpError(404, `Table ${number} is not set up in your branch. Ask a manager to add it.`)

  const otherWaiterHasIt = table.waiter_id && String(table.waiter_id) !== String(me.userId)
    && table.waiter_active && String(table.waiter_role).toLowerCase() === 'waiter'
  if (otherWaiterHasIt) {
    throw httpError(409, `Table ${number} is assigned to ${table.waiter_name}. Ask a manager to give it to you.`)
  }

  const scope = { businessId, branchId: table.branch_id }
  let claimed = false
  if (String(table.waiter_id || '') !== String(me.userId)) {
    await setTableWaiter(table, { waiterId: me.userId, assignedBy: me.userId, via: 'scan' })
    claimed = true
  }
  const handedOver = await handOverTableOrders({
    ...scope,
    tableNumber: number,
    waiter: me,
    onlyUnassigned: !claimed,
    by: me.userName,
    note: `Took Table ${number} by scanning it; this order now goes to ${me.userName}`,
  })

  // Cash the waiter just took for orders the customer had not paid on their phone.
  const cashIds = Array.isArray(collectCashFor) ? collectCashFor.map(String) : []
  for (const orderId of cashIds) {
    const { rows } = await query(
      `SELECT id FROM orders
       WHERE id::text = $1 AND business_id = $2 AND branch_id = $3 AND table_number = $4::text
         AND source = 'qr' AND status NOT IN ('Paid', 'Cancelled')`,
      [orderId, businessId, scope.branchId, number]
    )
    if (!rows.length) throw httpError(400, `That order is not an unpaid order of Table ${number}.`)
    await initiatePayment({ orderId, method: 'cash', customerPhone: '' })
  }

  // Payments waiting for this waiter's confirmation.
  const { rows: waiting } = await query(
    `SELECT o.id, o.order_number, o.status, o.total_amount, o.payment_method,
            pending.id AS pending_payment_id, pending.method AS pending_method
     FROM orders o
     LEFT JOIN LATERAL (
       SELECT p.id, p.method FROM payments p
       WHERE p.order_id = o.id AND p.paid_at IS NULL AND p.method = 'cash'
         AND COALESCE(p.provider_status, 'PENDING') NOT IN ('FAILED', 'TF', 'CANCELLED')
       LIMIT 1
     ) pending ON TRUE
     WHERE o.business_id = $1 AND o.branch_id = $2 AND o.table_number = $3::text
       AND o.source = 'qr'
       AND o.status <> 'Cancelled'
       AND o.payment_confirmed_at IS NULL
       AND o.created_at > NOW() - INTERVAL '24 hours'
       AND (o.status = 'Paid' OR pending.id IS NOT NULL)
     ORDER BY o.created_at`,
    [businessId, scope.branchId, number]
  )

  const confirmed = []
  for (const order of waiting) {
    let method = order.payment_method
    if (order.status !== 'Paid' && order.pending_payment_id) {
      await confirmCashPayment(order.pending_payment_id, scope, { confirmedBy: me })
      method = 'cash'
    }
    const { rows: updated } = await query(
      `UPDATE orders SET payment_confirmed_at = NOW(), payment_confirmed_by = $2
       WHERE id = $1 AND payment_confirmed_at IS NULL AND status = 'Paid'
       RETURNING id`,
      [order.id, me.userId]
    )
    if (!updated.length) continue
    const note = `${method === 'cash' ? 'Cash received' : 'Payment confirmed'} at Table ${number} (QR scan)`
    const closed = await finishWork(null, { orderId: order.id, station: 'waiter', stage: 'payment', note })
    if (closed) {
      await query(
        `UPDATE order_work_log SET user_id = $2, user_name = $3, user_role = 'waiter' WHERE id = $1`,
        [closed.id, me.userId, me.userName]
      )
    } else {
      await logWorkEvent(null, { orderId: order.id, ...scope, station: 'waiter', stage: 'payment', actor: me, note })
    }
    await query(
      `INSERT INTO order_status_history (order_id, status, changed_by, note)
       VALUES ($1, 'Paid', $2, $3)`,
      [order.id, me.userName || 'waiter', `Payment confirmed by ${me.userName} (Table ${number} scan)`]
    )
    confirmed.push({ id: order.id, orderNumber: order.order_number, total: Number(order.total_amount) || 0, method })
  }

  const parts = []
  if (claimed) parts.push(`took Table ${number}`)
  if (handedOver.length) parts.push(`received ${handedOver.length} order(s)`)
  if (confirmed.length) parts.push(`confirmed payment of order(s) ${confirmed.map((o) => o.orderNumber).join(', ')}`)
  await logAudit({
    userId: me.userId,
    actorName: me.userName || 'Waiter',
    action: `Scanned Table ${number}${parts.length ? `: ${parts.join('; ')}` : ''}`,
    targetModule: 'Tables',
    ipAddress: getClientIp(req),
    businessId,
    metadata: { tableId: table.id, tableNumber: Number(number), claimed, confirmedOrders: confirmed.map((o) => o.id) },
  })

  return {
    table: {
      id: table.id,
      tableNumber: Number(number),
      branchId: table.branch_id,
      branchName: table.branch_name,
      waiterId: me.userId,
      waiterName: me.userName,
    },
    claimed,
    ordersReceived: handedOver.length,
    confirmed,
    orders: await tableOrders({ ...scope, tableNumber: number }),
  }
}
