import { query } from '../config/database.js'
import { mapWork, toIso } from '../services/orderWork.js'
import { getBranchContext } from '../middleware/branchContext.js'

/**
 * The branch scope for working on one order. An owner has no branch of their own, so the
 * order's own branch is used (unless the request names one); everyone else keeps theirs.
 */
export async function branchScopeForOrder(req, orderId) {
  let requestedBranchId = req.query?.branchId || req.body?.branchId || null
  const role = String(req.user?.role || '').toLowerCase()
  if (role === 'owner' && (!requestedBranchId || requestedBranchId === 'all')) {
    const { rows } = await query('SELECT branch_id FROM orders WHERE id = $1 AND business_id = $2', [orderId, req.user?.businessId])
    requestedBranchId = rows[0]?.branch_id || null
  }
  return getBranchContext(req, { requestedBranchId })
}

let cachedBusinessId = null
export async function getBusinessId() {
  if (cachedBusinessId) return cachedBusinessId
  const { rows } = await query('SELECT id FROM businesses LIMIT 1')
  cachedBusinessId = rows[0]?.id
  return cachedBusinessId
}

export const mapUser = (u) => ({
  id: u.id,
  name: u.full_name,
  email: u.email,
  phone: u.phone || '',
  role: u.role,
  branch: u.branch_name || '',
  branchId: u.branch_id || null,
  status: u.is_active ? 'Active' : 'Inactive',
  salary: Number(u.salary) || 0,
  bonus: Number(u.bonus) || 0,
  promotion: u.promotion || '',
  lastLogin: u.last_login ? new Date(u.last_login).toLocaleString() : 'Never',
})

export const mapOrder = (o) => {
  const legacyTableNumber = /^\d+$/.test(String(o.table_name || ''))
    ? Number(o.table_name)
    : null
  const tableNumber = o.table_number ?? legacyTableNumber
  const waiterName = o.waiter_name || o.waiterName || ''
  const walkInName = /^(walk[ -]?in)( customer)?$/i.test(String(o.table_name || '').trim())
  const displayName = o.source === 'waiter' && walkInName && waiterName
    ? `Waiter: ${waiterName}`
    : o.table_name || 'Walk-in'

  return {
    id: o.id,
    orderNumber: o.order_number,
    tableNumber,
    tableName: tableNumber != null ? `Table ${tableNumber}` : displayName,
    customer: displayName,
    customerName: o.customer_name || '',
    customerPhone: o.customer_phone || '',
    items: (o.items || []).map((item) => ({
      productId: item.productId,
      image: item.image || null,
      name: item.name,
      quantity: Number(item.quantity),
      price: Number(item.price),
      lineTotal: Number(item.lineTotal || item.price * item.quantity || 0),
    })),
    total: Number(o.total_amount) || 0,
    status: o.status,
    createdAt: new Date(o.created_at).toLocaleString(),
    arrivedAt: toIso(o.created_at),
    statusSince: o.status_since ? toIso(o.status_since) : null,
    paymentMethod: o.payment_method || null,
    paid: o.is_paid === true || o.status === 'Paid',
    source: o.source || 'waiter',
    station: o.station || null,
    orderType: o.order_type || null,
    branchId: o.branch_id || null,
    branchName: o.branch_name || '',
    waiterId: o.waiter_id || o.user_id || null,
    waiterName,
    work: mapWork(o.work),
  }
}
