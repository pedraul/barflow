import React, { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { fetchCustomerReceipt } from '../../api/endpoints'
import { useCustomer } from '../../context/CustomerContext'
import { usePreferences } from '../../context/PreferencesContext'
import BusinessReceipt from '../../components/BusinessReceipt'
import OrderHistory from '../../components/OrderHistory'

/**
 * The business's receipt for a customer's paid order, with the order's history (who did
 * what, and when). Shown once the table's waiter has scanned the table to confirm the
 * payment; until then it says so and checks again by itself.
 */
export function CustomerReceipt({ orderId, footer = null }) {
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
      <BusinessReceipt doc={doc} />
      <div className="customer-receipt-actions no-print">
        <button type="button" className="pay-action" onClick={() => window.print()}>{t('Print / save receipt')}</button>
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
