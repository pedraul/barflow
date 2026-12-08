import React, { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { fetchCustomerReceipt } from '../../api/endpoints'
import { useCustomer } from '../../context/CustomerContext'
import { usePreferences } from '../../context/PreferencesContext'
import BusinessReceipt from '../../components/BusinessReceipt'
import CustomerOrderSummary from '../../components/CustomerOrderSummary'
import OrderHistory from '../../components/OrderHistory'

const money = (value) => `${Number(value || 0).toLocaleString('en-RW')} RWF`
const clock = (value) => (value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')

/** "✓ Payment confirmed · 12,500 RWF · Cash — Confirmed by Vin at 16:02" */
export function PaymentConfirmedNote({ amount, method, confirmedBy, confirmedAt }) {
  const { t } = usePreferences()
  return (
    <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
      <p className="font-bold">
        ✓ {t('Payment confirmed')}
        {amount ? ` · ${money(amount)}` : ''}
        {method ? ` · ${t(method)}` : ''}
      </p>
      {(confirmedBy || confirmedAt) && (
        <p className="mt-0.5">
          {t('Confirmed by')} <strong>{confirmedBy || t('your waiter')}</strong>
          {confirmedAt ? ` ${t('at')} ${clock(confirmedAt)}` : ''}
        </p>
      )}
    </div>
  )
}

/** The order as the receipt document describes it, for the customer's order card. */
const orderFromReceipt = (doc) => ({
  orderId: doc.orderId,
  orderNumber: doc.orderNumber,
  tableNumber: doc.table,
  source: doc.source,
  status: doc.status,
  progress: doc.progress,
  total: doc.total,
  createdAt: doc.createdAt,
  waiterName: doc.waiterName,
  items: (doc.items || []).map((item, index) => ({ productId: index, name: item.name, quantity: item.quantity, lineTotal: item.lineTotal })),
})

/**
 * The business's receipt for a customer's paid order. Shown once the table's waiter has
 * scanned the table to confirm the payment; until then it says so and checks again by itself.
 * Above the receipt the customer keeps seeing the order itself (progress, items, waiter, who
 * confirmed the payment), and below it the order's history (who did what, and when).
 * `showOrder={false}` when the page already shows the order (My orders); `printHere={false}`
 * when the page has more than the receipt on it.
 */
export function CustomerReceipt({ orderId, footer = null, showOrder = true, printHere = true }) {
  const { t } = usePreferences()
  const [doc, setDoc] = useState(null)
  const [state, setState] = useState({ loading: true, error: '', code: '' })

  const load = useCallback(async () => {
    try {
      const data = await fetchCustomerReceipt(orderId)
      setDoc(data)
      setState({ loading: false, error: '', code: '' })
      return true
    } catch (err) {
      setState({ loading: false, error: err.message, code: err.response?.data?.code || '' })
      return false
    }
  }, [orderId])

  useEffect(() => {
    let timer = null
    let active = true
    const run = async () => {
      const done = await load()
      // Not confirmed yet: look again in a few seconds.
      if (!done && active) timer = window.setTimeout(run, 5000)
    }
    run()
    return () => { active = false; if (timer) window.clearTimeout(timer) }
  }, [load])

  // Paid while the kitchen / bar was still preparing it: keep the progress up to date until it is ready.
  const stillComing = showOrder && ['Open', 'Preparing'].includes(doc?.progress)
  useEffect(() => {
    if (!stillComing) return undefined
    const interval = window.setInterval(load, 10000)
    return () => window.clearInterval(interval)
  }, [stillComing, load])

  if (state.loading && !doc) return <p className="text-center text-slate-500 py-10">{t('Loading receipt...')}</p>
  if (!doc) {
    return (
      <div className="mx-auto max-w-md rounded-xl bg-white p-6 text-center shadow">
        <h2 className="mb-2 text-lg font-bold">{state.code === 'AWAITING_WAITER' ? t('Waiting for your waiter') : t('Receipt not available yet')}</h2>
        <p className="text-slate-600">{t(state.error || 'Receipt not found.')}</p>
        {state.code === 'AWAITING_WAITER' && <p className="mt-2 text-sm text-slate-500">{t('This page updates by itself.')}</p>}
        {footer}
      </div>
    )
  }

  return (
    <>
      {showOrder && (
        <div className="customer-receipt-order no-print">
          <CustomerOrderSummary order={orderFromReceipt(doc)}>
            <PaymentConfirmedNote
              amount={doc.payment?.amountPaid}
              method={doc.payment?.methodLabel}
              confirmedBy={doc.confirmation?.by}
              confirmedAt={doc.confirmation?.at}
            />
          </CustomerOrderSummary>
        </div>
      )}
      <BusinessReceipt doc={doc} />
      <div className="customer-receipt-actions no-print">
        {printHere ? (
          <button type="button" className="pay-action" onClick={() => window.print()}>{t('Print / save receipt')}</button>
        ) : (
          // Inside another page (My orders): print from the receipt's own page, which prints only the receipt.
          <Link to={`/receipt/${orderId}`} className="pay-action">{t('Print / save receipt')}</Link>
        )}
        {footer}
      </div>
      <div className="customer-receipt-history no-print">
        <OrderHistory history={doc.history || []} collapsible={false} title={t('Order history — who did what, and when')} />
      </div>
    </>
  )
}

export default function ReceiptPage() {
  const { t } = usePreferences()
  const { orderId } = useParams()
  const { businessId, branchId, tableNumber } = useCustomer()
  const menuParams = new URLSearchParams()
  if (tableNumber) menuParams.set('table', String(tableNumber))
  if (businessId) menuParams.set('businessId', businessId)
  if (branchId) menuParams.set('branchId', branchId)
  menuParams.set('browse', '1')

  return (
    <div className="customer-receipt-page" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', alignContent: 'start' }}>
      <CustomerReceipt
        orderId={orderId}
        footer={businessId ? <Link to={`/menu?${menuParams.toString()}`} className="secondary-action">{t('Back to menu')}</Link> : null}
      />
    </div>
  )
}
