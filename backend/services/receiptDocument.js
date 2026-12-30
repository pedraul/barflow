import { query } from '../config/database.js'
import { readReceiptSettings } from '../utils/receiptSettings.js'
import { getOrderHistory } from './orderHistory.js'
import { customerProgress, progressSourcesSql } from './orderWork.js'

/**
 * Everything the business's receipt shows for one order: the business's details and receipt
 * layout settings, the order, its payment, who served and who confirmed it, and the order's
 * history (who did what, when — owner and managers only). The same document is drawn for staff and customers
 * (frontend components/BusinessReceipt.jsx).
 */
const iso = (value) => {
  if (!value) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

const METHOD_LABELS = { cash: 'Cash', card: 'Card', mtn_momo: 'MTN MoMo', airtel_money: 'Airtel Money', transfer: 'Transfer' }

// `withHistory`: include the order's full history — only for the owner and managers.
export async function buildReceiptDocument(orderId, { withHistory = false } = {}) {
  const { rows } = await query(
    `SELECT o.id, o.order_number, o.table_number, o.table_name, o.source, o.order_type, o.status,
            o.subtotal, o.tax_amount, o.total_amount, o.created_at, o.completed_at, o.payment_method,
            o.customer_name, o.customer_phone, o.payment_confirmed_at, o.business_id, o.station,
            ${progressSourcesSql('o')},
            waiter.full_name AS waiter_name, confirmer.full_name AS confirmed_by_name,
            b.name AS business_name, b.description AS business_description, b.address AS business_address,
            b.city AS business_city, b.country AS business_country, b.contact_phone AS business_phone,
            b.contact_email AS business_email, b.registration_code AS business_registration_code,
            COALESCE(b.currency_code, 'RWF') AS currency,
            br.name AS branch_name
     FROM orders o
     JOIN businesses b ON b.id = o.business_id
     LEFT JOIN branches br ON br.id = o.branch_id
     LEFT JOIN users waiter ON waiter.id = o.user_id
     LEFT JOIN users confirmer ON confirmer.id = o.payment_confirmed_by
     WHERE o.id = $1`,
    [orderId]
  )
  const order = rows[0]
  if (!order) return null

  const [{ rows: items }, { rows: payments }, { rows: receipts }, settings, history, { rows: served }] = await Promise.all([
    query(
      `SELECT p.name, oi.quantity, oi.unit_price, oi.line_total
       FROM order_items oi JOIN products p ON p.id = oi.product_id
       WHERE oi.order_id = $1
       ORDER BY p.name`,
      [orderId]
    ),
    query(
      `SELECT p.method, p.amount, p.reference, p.paid_at, receiver.full_name AS received_by_name
       FROM payments p
       LEFT JOIN users receiver ON receiver.id = p.received_by
       WHERE p.order_id = $1 AND p.paid_at IS NOT NULL
         AND COALESCE(p.reference, '') NOT LIKE 'REFUND-%'
       ORDER BY p.paid_at DESC
       LIMIT 1`,
      [orderId]
    ),
    query(
      `SELECT receipt_number, created_at FROM receipts WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [orderId]
    ),
    readReceiptSettings(order.business_id),
    withHistory ? getOrderHistory(orderId) : [],
    // Who picked the order up and delivered it (any waiter can).
    query(
      `SELECT user_name, ended_at FROM order_work_log
       WHERE order_id = $1 AND stage = 'serving'
       ORDER BY ended_at DESC NULLS LAST LIMIT 1`,
      [orderId]
    ),
  ])

  const payment = payments[0] || null
  const created = new Date(order.created_at)
  const period = Number.isFinite(created.getTime())
    ? `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, '0')}`
    : 'ORDER'
  const receiptNo = receipts[0]?.receipt_number || `RCP-${period}-${String(order.order_number || '').padStart(4, '0')}`
  const lines = items.map((item) => ({
    name: item.name,
    quantity: Number(item.quantity),
    unitPrice: Number(item.unit_price),
    lineTotal: Number(item.line_total),
  }))
  const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0)
  const paid = order.status === 'Paid' || Boolean(payment)
  const method = payment?.method || order.payment_method || null

  return {
    orderId: order.id,
    orderNumber: order.order_number,
    status: order.status,
    // How far the order got (Open → Preparing → Ready → Served): the customer sees it with the receipt.
    progress: customerProgress(order),
    receiptNo,
    issuedAt: iso(payment?.paid_at) || iso(receipts[0]?.created_at) || iso(order.completed_at) || iso(order.created_at),
    currency: order.currency,
    business: {
      name: order.business_name || '',
      description: order.business_description || '',
      address: [order.business_address, order.business_city, order.business_country].filter(Boolean).join(', '),
      phone: order.business_phone || '',
      email: order.business_email || '',
      tin: order.business_registration_code || '',
      branch: order.branch_name || '',
    },
    settings,
    table: order.table_number || null,
    tableName: order.table_name || '',
    source: order.source,
    orderType: order.source === 'qr' ? 'QR Order' : 'Waiter Order',
    customerName: order.customer_name || '',
    customerPhone: order.customer_phone || '',
    waiterName: order.waiter_name || '',
    items: lines,
    subtotal,
    discount: 0,
    tax: Number(order.tax_amount) || 0,
    total: Number(order.total_amount) || subtotal,
    payment: {
      status: paid ? 'PAID' : 'PENDING',
      method,
      methodLabel: method ? METHOD_LABELS[method] || method : '',
      amountPaid: paid ? Number(payment?.amount ?? order.total_amount) || 0 : 0,
      reference: payment?.reference || '',
      paidAt: iso(payment?.paid_at) || (paid ? iso(order.completed_at) : null),
      receivedBy: payment?.received_by_name || '',
    },
    servedBy: served[0] ? { by: served[0].user_name || '', at: iso(served[0].ended_at) } : null,
    confirmation: order.payment_confirmed_at
      ? { by: order.confirmed_by_name || '', at: iso(order.payment_confirmed_at) }
      : null,
    createdAt: iso(order.created_at),
    history,
  }
}
