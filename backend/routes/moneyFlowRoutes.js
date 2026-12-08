import { Router } from 'express'
import { query } from '../config/database.js'
import authMiddleware from '../middleware/authMiddleware.js'
import roleMiddleware from '../middleware/roleMiddleware.js'
import { getBranchContext } from '../middleware/branchContext.js'

const router = Router()

const MOBILE_MONEY = new Set(['mtn_momo', 'airtel_money', 'momo', 'mobile_money'])
const CARD = new Set(['pos', 'card'])
const METHOD_NAMES = { cash: 'Cash', mtn_momo: 'MTN MoMo', airtel_money: 'Airtel Money', momo: 'Mobile money', mobile_money: 'Mobile money', pos: 'Card (POS)', card: 'Card', transfer: 'Bank transfer', bank: 'Bank transfer' }

/**
 * How a payment came in:
 *  cash          cash, whoever took it
 *  qr            mobile money the customer paid on their own phone after scanning the table's QR code
 *  mobile_money  mobile money taken by staff (waiter / cashier)
 *  card          card machine (POS)
 *  other         anything else (bank transfer...)
 */
function groupOf(method, source) {
  const m = String(method || '').toLowerCase()
  if (m === 'cash') return 'cash'
  if (MOBILE_MONEY.has(m)) return String(source || '').toLowerCase() === 'qr' ? 'qr' : 'mobile_money'
  if (CARD.has(m)) return 'card'
  return 'other'
}

const GROUPS = ['cash', 'qr', 'mobile_money', 'card', 'other']

/**
 * GET /api/money-flow?from=&to=&branchId=
 * Owner / manager: the money received for orders in a period, grouped by how it came in,
 * with who received each payment, when, from which order and which table.
 * Managers see their own branch; an owner sees one branch or all (branchId=all).
 * Refunds, salaries and withdrawals (money going out) are not included.
 */
router.get('/', authMiddleware, roleMiddleware('owner', 'manager'), async (req, res) => {
  try {
    const scope = await getBranchContext(req, { requestedBranchId: req.query.branchId, allowOwnerAll: true })
    const parse = (value, fallback) => {
      const date = value ? new Date(value) : null
      return date && Number.isFinite(date.getTime()) ? date : fallback
    }
    const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0)
    const from = parse(req.query.from, startOfToday)
    const to = parse(req.query.to, new Date(Date.now() + 60 * 1000))
    const LIMIT = 3000

    const { rows } = await query(
      `SELECT p.id, p.method, p.amount, p.paid_at, p.reference, p.provider,
              o.id AS order_id, o.order_number, o.table_number, o.order_type, o.source, o.customer_name,
              o.payment_confirmed_at,
              b.name AS branch_name,
              receiver.full_name AS received_by_name, receiver.role::text AS received_by_role,
              confirmer.full_name AS confirmed_by_name, confirmer.role::text AS confirmed_by_role,
              waiter.full_name AS waiter_name, waiter.role::text AS waiter_role
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       LEFT JOIN branches b ON b.id = o.branch_id
       LEFT JOIN users receiver ON receiver.id = p.received_by
       LEFT JOIN users confirmer ON confirmer.id = o.payment_confirmed_by
       LEFT JOIN users waiter ON waiter.id = o.user_id
       WHERE o.business_id = $1
         AND ($2::uuid IS NULL OR o.branch_id = $2)
         AND p.paid_at IS NOT NULL
         AND p.paid_at >= $3 AND p.paid_at < $4
         AND p.amount > 0
         -- money going out is stored as payments too (refunds); leave it out
         AND COALESCE(p.reference, '') NOT LIKE 'REFUND-%'
         AND COALESCE(p.reference, '') NOT LIKE 'SALARY-%'
         AND COALESCE(p.reference, '') NOT LIKE 'WITHDRAWAL-%'
         AND COALESCE(p.reference, '') NOT LIKE 'TRANSFER-%'
       ORDER BY p.paid_at DESC
       LIMIT ${LIMIT + 1}`,
      [scope.businessId, scope.branchId, from.toISOString(), to.toISOString()]
    )

    const truncated = rows.length > LIMIT
    const payments = rows.slice(0, LIMIT).map((row) => {
      const group = groupOf(row.method, row.source)
      const electronic = group === 'qr' || group === 'mobile_money'
      // Who received it: the staff member recorded on the payment. Without one: for cash (older
      // records), the waiter who confirmed it or looked after the order; for mobile money taken
      // by staff, the order's waiter (the money itself lands in the business account). Mobile
      // money the customer paid on their phone (QR) goes straight to the business account.
      let receivedBy = row.received_by_name || ''
      let receivedByRole = receivedBy ? row.received_by_role || '' : ''
      if (!receivedBy && group === 'cash') {
        receivedBy = row.confirmed_by_name || row.waiter_name || ''
        receivedByRole = row.confirmed_by_name ? row.confirmed_by_role || '' : row.waiter_role || ''
      }
      if (!receivedBy && group === 'mobile_money' && row.waiter_name) {
        receivedBy = row.waiter_name
        receivedByRole = row.waiter_role || ''
      }
      return {
        id: row.id,
        group,
        method: row.method,
        methodName: METHOD_NAMES[String(row.method || '').toLowerCase()] || row.method || '',
        amount: Number(row.amount) || 0,
        paidAt: row.paid_at,
        reference: row.reference || '',
        receivedBy,
        receivedByRole,
        // Mobile money lands in the business's account (no person holds the money).
        intoAccount: electronic,
        confirmedBy: row.confirmed_by_name || '',
        confirmedAt: row.payment_confirmed_at,
        waiterName: row.waiter_name || '',
        orderId: row.order_id,
        orderNumber: row.order_number,
        tableNumber: row.table_number,
        orderType: row.order_type || '',
        source: row.source || '',
        customerName: row.customer_name || '',
        branchName: row.branch_name || '',
      }
    })

    const groups = GROUPS.map((key) => {
      const list = payments.filter((payment) => payment.group === key)
      const byReceiver = new Map()
      for (const payment of list) {
        // '' = no person: mobile money in the business account, or a receiver not recorded.
        const name = payment.receivedBy || ''
        const entry = byReceiver.get(name) || { name, intoAccount: !payment.receivedBy && payment.intoAccount, total: 0, count: 0 }
        entry.total += payment.amount
        entry.count += 1
        byReceiver.set(name, entry)
      }
      return {
        key,
        total: list.reduce((sum, payment) => sum + payment.amount, 0),
        count: list.length,
        receivers: [...byReceiver.values()].sort((a, b) => b.total - a.total),
      }
    })

    res.json({
      from: from.toISOString(),
      to: to.toISOString(),
      branchId: scope.branchId || 'all',
      total: payments.reduce((sum, payment) => sum + payment.amount, 0),
      count: payments.length,
      truncated,
      groups,
      payments,
    })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

export default router
