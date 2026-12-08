import React, { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useCustomer } from '../../context/CustomerContext'
import { usePreferences } from '../../context/PreferencesContext'
import CustomerOrderSummary from '../../components/CustomerOrderSummary'
import useMyCustomerOrders from '../../hooks/useMyCustomerOrders'
import { untrackCustomerOrders } from '../../utils/customerOrderTracker'

const money = (value) => `${Number(value || 0).toLocaleString('en-RW')} RWF`

const clock = (value) => (value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')

/**
 * Status of the orders this customer placed (tracked on their device).
 * A payment shows as confirmed once the table's waiter scanned the table; confirmed orders
 * disappear a little later. Re-scanning the table QR lands here.
 */
export default function MyOrdersPage() {
  const { t } = usePreferences()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { businessId: ctxBusinessId, tableNumber: ctxTable } = useCustomer()
  const businessId = searchParams.get('businessId') || ctxBusinessId
  const { orders, confirmed, loaded, refresh } = useMyCustomerOrders(businessId)
  // Table just scanned; otherwise the table of this device's orders.
  const headerTable = searchParams.get('table') || [...orders, ...confirmed].find((o) => o.tableNumber)?.tableNumber || ctxTable

  const menuParams = new URLSearchParams(searchParams)
  menuParams.set('browse', '1')
  const menuUrl = `/menu?${menuParams.toString()}`
  const here = `/my-orders?${searchParams.toString()}`

  // Nothing left to track (e.g. everything got paid) — go back to the menu.
  useEffect(() => {
    if (loaded && orders.length === 0 && confirmed.length === 0) navigate(menuUrl, { replace: true })
  }, [loaded, orders.length, confirmed.length, navigate, menuUrl])

  return (
    <div className="customer-storefront min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white px-5 py-3 md:px-8">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-extrabold tracking-tight">{t('My orders')}</h1>
          {headerTable && <p className="text-sm text-slate-500">{t('Table')} {headerTable}</p>}
        </div>
        <button
          type="button"
          onClick={() => navigate(menuUrl)}
          className="rounded-lg bg-gradient-to-r from-amber-500 to-orange-600 px-4 py-2.5 font-bold text-white shadow-sm"
        >{t('Go to menu')}</button>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-6">
        <p className="mb-4 text-sm text-slate-600">
          {t("Your orders update automatically. Your payment is confirmed when your waiter scans your table's QR code.")}
        </p>

        {!loaded ? (
          <div className="py-16 text-center text-slate-500">{t('Loading your orders…')}</div>
        ) : (
          <div className="space-y-4">
            {orders.map((order) => (
              <CustomerOrderSummary key={order.orderId} order={order}>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    {order.paymentState === 'awaiting_waiter' ? (
                      <span className="rounded-lg bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-800">
                        {t('Paid — waiting for')} {order.waiterName || t('your waiter')} {t('to scan your table to confirm it')}
                      </span>
                    ) : order.paymentState === 'cash_pending' ? (
                      <span className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">
                        {t('Cash — waiting for')} {order.waiterName || t('your waiter')} {t('to collect it and scan your table')}
                      </span>
                    ) : order.paymentState === 'provider_pending' ? (
                      <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">{t('Mobile money payment in progress')}</span>
                    ) : (
                      <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">{t('Not paid yet')}</span>
                    )}
                    {order.paymentState !== 'awaiting_waiter' && (
                      <button
                        type="button"
                        className="rounded-lg bg-emerald-700 px-5 py-2.5 font-semibold text-white hover:bg-emerald-800"
                        onClick={() => navigate('/payment', { state: { order, returnTo: here } })}
                      >{order.paymentState === 'unpaid' || !order.paymentState ? t('Pay') : t('Payment options')}</button>
                    )}
                  </div>
              </CustomerOrderSummary>
            ))}

            {confirmed.map((order) => (
              <article key={order.orderId} className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold text-emerald-900">✓ {t('Payment confirmed')}</h2>
                    <p className="text-sm text-emerald-800">
                      {t('Order')} {String(order.orderNumber ?? '').padStart(3, '0')} · {money(order.total)}
                    </p>
                    <p className="mt-1 text-sm text-emerald-800">
                      {t('Confirmed by')} <strong>{order.paymentConfirmedBy || order.waiterName || t('your waiter')}</strong>
                      {order.paymentConfirmedAt ? ` ${t('at')} ${clock(order.paymentConfirmedAt)}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="rounded-lg bg-white px-4 py-2 font-semibold text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-100"
                      onClick={() => navigate(`/receipt/${order.orderId}`)}
                    >{t('View receipt')}</button>
                    <button
                      type="button"
                      className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800"
                      onClick={() => { untrackCustomerOrders([order.orderId]); refresh() }}
                    >{t('Done')}</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  )
}
