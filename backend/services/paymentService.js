import { query } from '../config/database.js'
import { randomUUID } from 'node:crypto'
import { getMobileMoneyPaymentStatus, requestMobileMoneyPayment } from './mobileMoneyProviders.js'
import { logWorkEvent, startWork } from './orderWork.js'
import { recordOrderEvent } from './orderHistory.js'

/**
 * Payment Service
 * Handles payment processing for the QR self-ordering system
 * Supports: MTN MoMo, Airtel Money, Cash
 */

async function loadPayment(paymentId) {
  const { rows } = await query(
    `SELECT p.*, o.total_amount, o.table_number, o.order_number, o.customer_phone,
            o.source AS order_source, o.payment_confirmed_at, o.branch_id AS order_branch_id,
            o.business_id AS order_business_id,
            o.user_id AS order_waiter_id, w.full_name AS order_waiter_name,
            ${tableRegisteredSql('o')} AS table_registered,
            b.name AS business_name
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     LEFT JOIN users w ON w.id = o.user_id
     JOIN businesses b ON b.id = o.business_id
     WHERE p.id = $1`,
    [paymentId]
  )
  if (!rows.length) throw new Error('Payment not found')
  return rows[0]
}

/**
 * QR orders placed at a table: the customer sees the payment as confirmed only after the
 * table's waiter scanned the table QR. Cash is handed to that waiter, so a cash payment is
 * completed by that scan; mobile money completes when the provider confirms it.
 */
export function needsWaiterConfirmation(order) {
  const source = order?.order_source ?? order?.source
  const table = order?.table_number
  // Only a table that is set up in the branch has a waiter who can scan it.
  return String(source || '').toLowerCase() === 'qr' && table != null && String(table).trim() !== ''
    && order?.table_registered === true
}

/** SQL: whether the order's table is set up in its branch (select it AS table_registered). */
export const tableRegisteredSql = (alias = 'o') => `EXISTS (
  SELECT 1 FROM dining_tables dt
  WHERE dt.business_id = ${alias}.business_id AND dt.branch_id = ${alias}.branch_id
    AND dt.table_number::text = ${alias}.table_number
)`

const waiterOf = (row) => (row?.order_waiter_id
  ? { userId: row.order_waiter_id, userName: row.order_waiter_name || null, userRole: 'waiter' }
  : { userId: null, userName: null, userRole: 'waiter' })

const METHOD_LABELS = { cash: 'cash', mtn_momo: 'MTN MoMo', airtel_money: 'Airtel Money', card: 'card' }
const methodLabel = (method) => METHOD_LABELS[method] || String(method || 'payment')

function awaitingWaiter(payment) {
  return {
    verified: true,
    status: 'awaiting_waiter',
    paid: true,
    waiterName: payment.order_waiter_name || null,
    tableNumber: payment.table_number || null,
    receipt: null,
    smsSent: false,
  }
}

function pendingCash(payment) {
  return {
    verified: false,
    status: 'pending_cash',
    awaitingWaiter: true,
    waiterName: payment.order_waiter_name || null,
    tableNumber: payment.table_number || null,
    receipt: null,
    smsSent: false,
  }
}

export async function initiatePayment({ orderId, method, customerPhone }) {
  if (!['mtn_momo', 'airtel_money', 'cash'].includes(method)) {
    throw new Error(`Unsupported payment method: ${method}`)
  }
  const { rows: orderRows } = await query(
    `SELECT o.id, o.business_id, o.branch_id, o.total_amount, o.status, o.customer_phone,
            o.source, o.table_number, o.user_id AS order_waiter_id, w.full_name AS order_waiter_name,
            ${tableRegisteredSql('o')} AS table_registered
     FROM orders o
     LEFT JOIN users w ON w.id = o.user_id
     WHERE o.id = $1 LIMIT 1`,
    [orderId]
  )
  const order = orderRows[0]
  if (!order || ['Paid', 'Cancelled'].includes(order.status)) throw new Error('Order not found or no longer payable')

  const amount = Number(order.total_amount)
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Order has an invalid payment amount')
  const phone = String(customerPhone || '').trim()
  if (method !== 'cash' && !phone) throw new Error('A customer mobile number is required')
  const waiterConfirms = needsWaiterConfirmation(order)
  const cashMessage = waiterConfirms
    ? `Hand ${formatCurrency(amount)} in cash to ${order.order_waiter_name || 'your waiter'}. Your payment is confirmed once your waiter scans your table's QR code.`
    : 'Cash payment completed automatically.'

  const { rows: pendingPayments } = await query(
    `SELECT id, reference, method, provider_status
     FROM payments
     WHERE order_id = $1 AND paid_at IS NULL
       AND COALESCE(provider_status, 'PENDING') NOT IN ('FAILED', 'TF', 'CANCELLED')
     LIMIT 1`,
    [order.id]
  )
  if (pendingPayments.length && pendingPayments[0].method === 'cash' && method !== 'cash' && waiterConfirms) {
    // Cash a waiter has not collected yet: the customer may still pay by mobile money instead.
    await query(
      `UPDATE payments SET provider_status = 'CANCELLED'
       WHERE id = $1 AND paid_at IS NULL RETURNING id`,
      [pendingPayments[0].id]
    )
    // Nobody worked on that cash payment: drop its waiting entry.
    await query(
      `DELETE FROM order_work_log WHERE order_id = $1 AND stage = 'payment' AND ended_at IS NULL`,
      [order.id]
    ).catch((error) => console.error('[order work] cash wait not removed:', error.message))
    pendingPayments.shift()
  }
  if (pendingPayments.length) {
    const pending = pendingPayments[0]
    if (pending.method !== method) {
      throw new Error('A payment is already in progress for this order. Check its status before choosing another method.')
    }
    return {
      paymentId: pending.id,
      reference: pending.reference,
      success: true,
      ...(method === 'cash'
        ? await verifyPayment(pending.id)
        : { status: 'pending' }),
      message: method === 'cash'
        ? cashMessage
        : 'A payment request is already in progress. Approve it on your phone or wait for provider confirmation.',
    }
  }

  const reference = randomUUID()
  const { rows: paymentRows } = await query(
    `INSERT INTO payments
       (order_id, business_id, branch_id, method, amount, reference, paid_at, provider, provider_status)
     VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, 'PENDING')
     RETURNING id`,
    [order.id, order.business_id, order.branch_id, method, amount, reference, method === 'cash' ? null : method]
  )
  const paymentId = paymentRows[0].id

  if (method === 'cash') {
    if (phone) await query('UPDATE orders SET customer_phone = $1 WHERE id = $2', [phone, order.id])
    if (waiterConfirms) {
      // The waiter of the table collects the cash; their table scan completes the payment.
      await startWork(null, {
        orderId: order.id,
        businessId: order.business_id,
        branchId: order.branch_id,
        station: 'waiter',
        stage: 'payment',
        actor: waiterOf(order),
        note: 'Customer chose cash; waiting for the waiter to collect it and scan the table',
      }).catch((error) => console.error('[order work] payment wait not logged:', error.message))
      await recordOrderEvent(null, {
        orderId: order.id,
        by: 'Customer',
        note: `Chose to pay ${formatCurrency(amount)} in cash to ${order.order_waiter_name || "the table's waiter"}`,
      }).catch(() => {})
      return {
        paymentId,
        reference,
        success: true,
        message: cashMessage,
        ...pendingCash(order),
      }
    }
    const completed = await verifyPayment(paymentId)
    return {
      paymentId,
      reference,
      success: true,
      message: 'Cash payment completed automatically.',
      ...completed,
    }
  }

  try {
    const providerPayment = await requestMobileMoneyPayment({ method, reference, amount, phone })
    await query(
      `UPDATE payments SET provider = $2, provider_txn_id = $3, provider_status = $4
       WHERE id = $1 RETURNING id`,
      [paymentId, providerPayment.provider, providerPayment.providerTxnId, providerPayment.providerStatus]
    )
    await query('UPDATE orders SET customer_phone = $1 WHERE id = $2', [phone, order.id])
    await recordOrderEvent(null, {
      orderId: order.id,
      by: 'Customer',
      note: `Started a ${methodLabel(method)} payment of ${formatCurrency(amount)}`,
    }).catch(() => {})
  } catch (error) {
    await query(
      `UPDATE payments SET provider_status = 'FAILED', provider_payload = $2
       WHERE id = $1 RETURNING id`,
      [paymentId, JSON.stringify({ error: error.message })]
    )
    throw error
  }

  return {
    paymentId,
    reference,
    success: true,
    message: `A payment request for ${formatCurrency(amount)} was sent to ${phone}. Approve it on your phone; this page will update when the provider confirms it.`,
    status: 'pending',
  }
}

async function completePayment(payment, providerStatus, providerPayload, { confirmedBy = null } = {}) {
  const existingReceipt = await query(
    `SELECT receipt_data FROM receipts WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [payment.order_id]
  )
  const storedReceipt = existingReceipt.rows[0]?.receipt_data
  if (storedReceipt && storedReceipt.reference !== payment.reference) {
    throw new Error('This order already has a receipt for another payment. Contact the business to reconcile this transaction.')
  }
  const receipt = storedReceipt || await generateReceipt({
      orderId: payment.order_id,
      paymentMethod: payment.method,
      amount: payment.amount,
      reference: payment.reference,
      businessName: payment.business_name,
      tableNumber: payment.table_number,
      orderNumber: payment.order_number,
      customerPhone: payment.customer_phone,
    })
  await query(
    `UPDATE orders
     SET status = 'Paid', payment_method = $2, completed_at = NOW()
     WHERE id = $1 AND status != 'Paid'`,
    [payment.order_id, payment.method]
  )
  // Who: the waiter confirming cash, the customer for mobile money, else the order's waiter.
  const paidBy = confirmedBy?.userName
    || (payment.method === 'cash' ? payment.order_waiter_name || 'Cash' : 'Customer')
  await query(
    `INSERT INTO order_status_history (order_id, status, changed_by, note)
     SELECT $1, 'Paid', $3, 'Paid by ' || $2 || ' (' || $4 || ')'
     WHERE NOT EXISTS (
       SELECT 1 FROM order_status_history WHERE order_id = $1 AND status = 'Paid'
     )`,
    [payment.order_id, methodLabel(payment.method), paidBy, `${formatCurrency(payment.amount)}`]
  )
  await query(
     `UPDATE payments
      SET paid_at = COALESCE(paid_at, NOW()), provider_status = $2, provider_payload = $3
      WHERE id = $1 RETURNING id`,
     [payment.id, providerStatus, JSON.stringify(providerPayload || {})]
  )
  await recordPaymentWork(payment, { confirmedBy })
  return { verified: true, status: 'completed', receipt, smsSent: false }
}

/**
 * Work log + customer confirmation once money is in. Table QR orders wait for the waiter's
 * scan (unless that waiter is the one confirming right now); other orders are confirmed now.
 */
async function recordPaymentWork(payment, { confirmedBy = null } = {}) {
  try {
    const base = {
      orderId: payment.order_id,
      businessId: payment.order_business_id || payment.business_id,
      branchId: payment.order_branch_id || payment.branch_id,
    }
    if (needsWaiterConfirmation(payment) && !confirmedBy) {
      await startWork(null, {
        ...base,
        station: 'waiter',
        stage: 'payment',
        actor: waiterOf(payment),
        note: `Paid by ${methodLabel(payment.method)}; waiting for the waiter to scan the table`,
      })
      return
    }
    if (confirmedBy) return // the table scan records its own confirmation
    await query(
      `UPDATE orders SET payment_confirmed_at = COALESCE(payment_confirmed_at, NOW())
       WHERE id = $1`,
      [payment.order_id]
    )
    await logWorkEvent(null, {
      ...base,
      station: payment.order_waiter_id ? 'waiter' : 'customer',
      stage: 'payment',
      actor: payment.order_waiter_id ? waiterOf(payment) : { userName: 'Customer', userRole: 'customer' },
      note: `Paid by ${methodLabel(payment.method)}`,
    })
  } catch (error) {
    console.error('[order work] payment not logged:', error.message)
  }
}

/**
 * Checks a payment. `customerView` is for the customer's own screens: a table QR order
 * shows as paid ('completed', with its receipt) only after the table's waiter scanned the
 * table; before that it is 'awaiting_waiter'.
 */
export async function verifyPayment(paymentId, { customerView = false } = {}) {
  const payment = await loadPayment(paymentId)
  const waiterConfirms = needsWaiterConfirmation(payment)
  if (payment.paid_at) {
    if (customerView && waiterConfirms && !payment.payment_confirmed_at) return awaitingWaiter(payment)
    const receiptResult = await query(
      `SELECT receipt_data FROM receipts WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [payment.order_id]
    )
    if (!receiptResult.rows[0]?.receipt_data) throw new Error('Payment is marked paid but its receipt is missing')
    return {
      verified: true,
      status: 'completed',
      receipt: receiptResult.rows[0]?.receipt_data || null,
      smsSent: false,
    }
  }
  if (payment.method === 'cash') {
    // A table's cash is completed by its waiter's scan, never automatically.
    if (waiterConfirms) return pendingCash(payment)
    return completePayment(payment, 'CASH_AUTO_COMPLETED', { automatic: true })
  }

  const providerResult = await getMobileMoneyPaymentStatus(payment)
  await query(
    `UPDATE payments SET provider_status = $2, provider_payload = $3 WHERE id = $1 RETURNING id`,
    [paymentId, providerResult.providerStatus, JSON.stringify(providerResult.payload || {})]
  )
  if (providerResult.status === 'completed') {
    const completed = await completePayment(payment, providerResult.providerStatus, providerResult.payload)
    if (customerView && waiterConfirms && !payment.payment_confirmed_at) return awaitingWaiter(payment)
    return completed
  }
  if (providerResult.status === 'failed') {
    return { verified: false, status: 'failed', providerStatus: providerResult.providerStatus, receipt: null, smsSent: false }
  }
  return { verified: false, status: 'pending', providerStatus: providerResult.providerStatus, receipt: null, smsSent: false }
}

export async function confirmCashPayment(paymentId, { businessId, branchId }, { confirmedBy = null } = {}) {
  const payment = await loadPayment(paymentId)
  if (payment.method !== 'cash' || payment.business_id !== businessId || payment.branch_id !== branchId) {
    throw new Error('Cash payment not found for this branch')
  }
  if (payment.paid_at) return verifyPayment(paymentId)
  if (confirmedBy) {
    await query('UPDATE payments SET received_by = $2 WHERE id = $1 AND received_by IS NULL RETURNING id', [paymentId, confirmedBy.userId])
  }
  return completePayment(
    payment,
    'CASH_RECEIVED',
    { confirmedBy: confirmedBy ? { userId: confirmedBy.userId, name: confirmedBy.userName } : 'staff' },
    { confirmedBy }
  )
}

/**
 * Generate a receipt after successful payment
 */
async function generateReceipt({ orderId, paymentMethod, amount, reference, businessName, tableNumber, orderNumber, customerPhone }) {
  const receiptNumber = 'RCP-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 6).toUpperCase()

  // Get order items
  const itemsResult = await query(
    `SELECT p.name, oi.quantity, oi.unit_price, oi.line_total
     FROM order_items oi
     JOIN products p ON p.id = oi.product_id
     WHERE oi.order_id = $1`,
    [orderId]
  )

  const orderDetails = await query(
    `SELECT o.table_number, o.order_number, o.source,
            u.full_name AS waiter_name
     FROM orders o
     LEFT JOIN users u ON u.id = o.user_id
     WHERE o.id = $1`,
    [orderId]
  )
  const waiterName = orderDetails.rows[0]?.waiter_name || null

  let resolvedBusinessName = businessName
  if (!resolvedBusinessName) {
    const businessResult = await query(
      `SELECT b.name
       FROM orders o
       JOIN businesses b ON b.id = o.business_id
       WHERE o.id = $1`,
      [orderId]
    )
    resolvedBusinessName = businessResult.rows[0]?.name || 'BarFlow'
  }

  const receiptData = {
    receiptNumber,
    businessName: resolvedBusinessName,
    tableNumber: tableNumber || orderDetails.rows[0]?.table_number || 'N/A',
    orderNumber: orderNumber || orderDetails.rows[0]?.order_number || 'N/A',
    paymentMethod,
    amount,
    reference,
    customerPhone: customerPhone || 'N/A',
    waiterName: waiterName || (orderDetails.rows[0]?.source === 'waiter' ? 'Waiter' : 'Operator'),
    items: itemsResult.rows.map(item => ({
      name: item.name,
      quantity: Number(item.quantity),
      unitPrice: Number(item.unit_price),
      lineTotal: Number(item.line_total),
    })),
    total: amount,
    date: new Date().toLocaleString(),
  }

  // Save receipt to database
  await query(
    `INSERT INTO receipts (order_id, receipt_number, payment_method, amount_paid, customer_phone, receipt_data)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [orderId, receiptNumber, paymentMethod, amount, customerPhone, JSON.stringify(receiptData)]
  )

  return receiptData
}

function formatCurrency(amount) {
  return 'RWF ' + Number(amount).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
}

export default {
  initiatePayment,
  verifyPayment,
  confirmCashPayment,
}
