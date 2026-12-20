import { usePreferences } from '../../context/PreferencesContext'
import OrderTicket, { TicketButton } from '../../components/OrderTicket'
import React, { useMemo, useState } from 'react'
import OrderSearchBar from '../../components/OrderSearchBar'
import { filterOrdersBySearch } from '../../utils/orderSearch'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { useOrders } from '../../context/OrdersContext'
import { useNow } from '../../utils/orderWork'

const money = (value) =>
  'RWF ' +
  Number(value || 0).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })

const formatOrderNumber = (value) => String(value || '').padStart(3, '0')

const formatDate = (iso) => {
  if (!iso) return ''
  const date = new Date(iso)
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

const statusStyle = (status) => {
  if (status === 'Paid') return 'bg-emerald-100 text-emerald-700'
  if (status === 'Ready') return 'bg-blue-100 text-blue-700'
  if (status === 'Preparing') return 'bg-amber-100 text-amber-700'
  if (status === 'Open') return 'bg-slate-100 text-slate-700'
  if (status === 'Served') return 'bg-purple-100 text-purple-700'
  if (status === 'Cancelled') return 'bg-rose-100 text-rose-700'
  return 'bg-slate-100 text-slate-700'
}

const isUnpaidStatus = (status) => {
  const normalized = String(status || '').trim().toLowerCase()
  return normalized !== 'paid' && normalized !== 'cancelled'
}

export default function WaiterUnpaidOrders() {
  const { t } = usePreferences()
  // Order tickets run their own clocks (components/LiveTimer.jsx): this page does not tick.
  const now = Date.now()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { orders, loaded, error, refreshOrders } = useOrders()
  const waiterId = user?.id
  const [search, setSearch] = useState('')

  const unpaidOrders = useMemo(
    () => orders.filter(
      (order) => order.waiterId === waiterId && isUnpaidStatus(order.status)
    ),
    [orders, waiterId]
  )
  const shownOrders = filterOrdersBySearch(unpaidOrders, search)

  // A customer's QR order at a table is paid by scanning that table (the customer's phone
  // shows the payment confirmed only after the scan).
  const isTableQrOrder = (order) => order.source === 'qr' && order.tableNumber != null && order.tableNumber !== ''

  const handlePay = (order) => {
    if (isTableQrOrder(order)) {
      navigate(`/waiter/tables?scan=1&expect=${encodeURIComponent(order.tableNumber)}`)
      return
    }
    navigate('/waiter/checkout', {
      state: {
        order,
      },
    })
  }

  return (
    <div className="page waiter-unpaid-orders">
      <div className="user-page-heading">
        <div>
          <p className="eyebrow">{t("Waiter workspace")}</p>
          <h1>{t("Unpaid orders")}</h1>
          <p>{t("All orders that are not yet paid. Tap Pay now to complete payment using the existing checkout flow.")}</p>
        </div>
      </div>

      {error && <div className="subscription-lock" style={{ padding: '12px' }}>{t("Error:")}{' '}{t(error)}</div>}

      {!loaded ? (
        <div className="emptyState" style={{ padding: '60px', textAlign: 'center', color: '#6c757d' }}>{t("Loading unpaid orders...")}</div>
      ) : unpaidOrders.length === 0 ? (
        <div className="emptyState" style={{ padding: '60px', textAlign: 'center', color: '#6c757d' }}>
          <h2 style={{ margin: '0 0 8px' }}>{t("No unpaid orders")}</h2>
          <p>{t("All of your active waiter orders are paid or there are no pending payments yet.")}</p>
        </div>
      ) : (
        <>
        <OrderSearchBar value={search} onChange={setSearch} shown={shownOrders.length} total={unpaidOrders.length} />
        {!shownOrders.length && <div className="emptyState" style={{ padding: '36px', textAlign: 'center', color: '#6c757d' }}><p>{t('No orders match your search.')}</p></div>}
        <div className="order-ticket-grid">
          {shownOrders.map((order) => (
            <OrderTicket
              key={order.id}
              order={order}
              now={now}
              onChanged={refreshOrders}
              onPay={handlePay}
              details={[{ label: t("Total due"), value: money(order.total) }]}
              actions={(
                <TicketButton tone={isTableQrOrder(order) ? 'teal' : 'primary'} onClick={() => handlePay(order)}>
                  {isTableQrOrder(order) ? t("Scan table to take payment") : t("Pay now")}
                </TicketButton>
              )}
            />
          ))}
        </div>
        </>
      )}
    </div>
  )
}
