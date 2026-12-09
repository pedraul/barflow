import React, { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useCustomer } from '../../context/CustomerContext'
import { usePreferences } from '../../context/PreferencesContext'
import CustomerOrderSummary from '../../components/CustomerOrderSummary'
import useMyCustomerOrders from '../../hooks/useMyCustomerOrders'
import { untrackCustomerOrders } from '../../utils/customerOrderTracker'
import { CustomerReceipt, PaymentConfirmedNote } from './ReceiptPage'
import { useOnlyOneOpen } from '../../components/OnlyOneOpen'

/**
 * Status of the orders this customer placed (tracked on their device).
 * A payment shows as confirmed once the table's waiter scanned the table: the order stays on
 * screen with its receipt, and disappears a little later. Re-scanning the table QR lands here.
 */
export default function MyOrdersPage() {
  const { t } = usePreferences()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { businessId: ctxBusinessId, tableNumber: ctxTable } = useCustomer()
  const businessId = searchParams.get('businessId') || ctxBusinessId
  const { orders, confirmed, loaded, refresh } = useMyCustomerOrders(businessId)
  // One receipt open at a time: the first confirmed order's, until the customer picks another
  // (undefined = not picked yet, null = all folded away).
  const [pickedReceipt, setPickedReceipt, receiptsRef] = useOnlyOneOpen(undefined)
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
          <div className="space-y-4" ref={receiptsRef}>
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

            {/* Confirmed by the waiter: the order stays on screen (progress, items, waiter) with its receipt. */}
            {confirmed.map((order) => {
              const receiptOpen = (pickedReceipt === undefined ? confirmed[0]?.orderId : pickedReceipt) === order.orderId
              return (
                <CustomerOrderSummary key={order.orderId} order={order}>
                  <PaymentConfirmedNote
                    amount={order.total}
                    confirmedBy={order.paymentConfirmedBy || order.waiterName}
                    confirmedAt={order.paymentConfirmedAt}
                  />
                  <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      aria-expanded={receiptOpen}
                      className="rounded-lg bg-white px-4 py-2 font-semibold text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-100"
                      onClick={() => setPickedReceipt(receiptOpen ? null : order.orderId)}
                    >{receiptOpen ? t('Hide receipt') : t('Show receipt')}</button>
                    <button
                      type="button"
                      className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800"
                      onClick={() => { untrackCustomerOrders([order.orderId]); refresh() }}
                    >{t('Done')}</button>
                  </div>
                  {receiptOpen && (
                    <div className="customer-order-receipt-inline">
                      <CustomerReceipt orderId={order.orderId} showOrder={false} printHere={false} />
                    </div>
                  )}
                </CustomerOrderSummary>
              )
            })}
          </div>
        )}
      </main>
    </div>
  )
}
