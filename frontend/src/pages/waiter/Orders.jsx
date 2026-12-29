import { usePreferences } from '../../context/PreferencesContext'
import OrderTicket, { TicketButton } from '../../components/OrderTicket'
import React, { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import * as api from '../../api/endpoints'
import { useOrders } from '../../context/OrdersContext'
import { useAuth } from '../../context/AuthContext'
import { useLiveRefresh } from '../../live/liveUpdates'
import { useNow } from '../../utils/orderWork'
import OrderSearchBar from '../../components/OrderSearchBar'
import { filterOrdersBySearch } from '../../utils/orderSearch'

export default function WaiterOrders() {
  // Reload when someone else in the business changes data (web or app).
  useLiveRefresh(() => loadOrders())
  const { t } = usePreferences()
  // Order tickets run their own clocks (components/LiveTimer.jsx): this page does not tick.
  const now = Date.now()
  const [orders, setOrders] = useState([])
  const [readyOrders, setReadyOrders] = useState([])
  const [myTables, setMyTables] = useState([])
  const [selectedPickupTable, setSelectedPickupTable] = useState(null)
  const navigate = useNavigate()
  const location = useLocation()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [delivering, setDelivering] = useState(null)
  const [refunding, setRefunding] = useState(null)
  const [refundOrder, setRefundOrder] = useState(null)
  const [refundAmount, setRefundAmount] = useState('')
  const [refundPhone, setRefundPhone] = useState('')
  const [refundPayoutMethod, setRefundPayoutMethod] = useState('mtn_momo')
  const [refundError, setRefundError] = useState('')
  const [refundMsg, setRefundMsg] = useState(null)
  const [activeTab, setActiveTab] = useState(location.state?.orderFilter || 'my')
  const [search, setSearch] = useState('')
  const { trackOrder } = useOrders()
  const { user } = useAuth()
  const currentWaiterId = user?.id

  const loadOrders = async () => {
    try {
      const [kitchen, bar, operatorData, tableData] = await Promise.all([
        api.fetchKitchenOrders(user?.branchId),
        api.fetchBarOrders(user?.branchId),
        api.fetchOperatorOrders().catch(() => []),
        api.fetchMyTables(),
      ])
      const assignedTables = (tableData.tables || []).filter((table) => table.mine)
      setMyTables(assignedTables)
      const assignedTableNumbers = new Set(assignedTables.map((table) => String(table.tableNumber)))
      const combined = [...kitchen, ...bar, ...operatorData]
      const seen = new Map()
      for (const o of combined) {
        if (!seen.has(o.id)) seen.set(o.id, o)
      }
      const allOrders = Array.from(seen.values()).filter((o) => o.status !== 'Cancelled')
      allOrders.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
      setOrders(allOrders)

      const readyFromStations = new Map()
      for (const order of [...kitchen, ...bar]) {
        if (String(order.status || '').trim().toLowerCase() === 'ready') {
          readyFromStations.set(order.id, order)
        }
      }
      // Ready for this waiter to pick up: the orders they took (with or without a table), the
      // orders of the tables assigned to them, and ready orders nobody looks after yet (such as a
      // QR order from a table without a waiter). Assigned tables alone left out a waiter's own
      // orders, so a waiter without assigned tables saw nothing to pick up.
      setReadyOrders(
        Array.from(readyFromStations.values())
          .filter((order) => order.waiterId === currentWaiterId || !order.waiterId
            || assignedTableNumbers.has(String(order.tableNumber ?? '')))
          .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
      )
      setError(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const myOrders = orders.filter((o) => o.waiterId === currentWaiterId)
  // Pickup tab: the waiter's tables (even with nothing ready yet), then every other table with a
  // ready order for them; orders without a table are grouped under "No table" (key '').
  const pickupGroups = (() => {
    const groups = new Map()
    for (const table of myTables) groups.set(String(table.tableNumber), { key: String(table.tableNumber), mine: true, count: 0 })
    for (const order of readyOrders) {
      const key = order.tableNumber != null ? String(order.tableNumber) : ''
      if (!groups.has(key)) groups.set(key, { key, mine: false, count: 0 })
      groups.get(key).count += 1
    }
    return [...groups.values()]
  })()
  const myPaidOrders = myOrders.filter((o) => o.status === 'Paid')
  const tabOrders = activeTab === 'ready'
    ? selectedPickupTable == null
      ? []
      : readyOrders.filter((order) => String(order.tableNumber ?? '') === selectedPickupTable)
    : activeTab === 'paid' ? myPaidOrders
    : activeTab === 'my' ? myOrders
    : activeTab === 'open' ? myOrders.filter((order) => String(order.status || '').trim().toLowerCase() === 'open')
    : activeTab === 'served' ? myOrders.filter((order) => String(order.status || '').trim().toLowerCase() === 'served')
    : myOrders
  const displayOrders = filterOrdersBySearch(tabOrders, search)

  useEffect(() => {
    loadOrders()
    // Changes arrive at once through live updates; this is only a backup reload.
    const interval = setInterval(loadOrders, 15000)
    return () => clearInterval(interval)
  }, [])

  const handleDeliver = async (orderId) => {
    setDelivering(orderId)
    try {
      const result = await api.updateOperatorOrderStatus(orderId, 'Served')
      const delivered = orders.find((o) => o.id === orderId)
      if (delivered) {
        trackOrder({
          id: result.id ?? delivered.id,
          items: delivered.items,
          total: delivered.total,
          status: 'Served',
          createdAt: delivered.createdAt,
          source: 'qr',
        })
      }
      loadOrders()
    } catch (err) {
      alert(t("Error delivering order:") + ' ' + t(err.message))
    } finally {
      setDelivering(null)
    }
  }

  // Paying from a ticket: a customer's QR order at a table is paid by scanning that table
  // (their phone shows the payment confirmed only after the scan); others go to checkout.
  const payOrder = (order) => {
    if (order.source === 'qr' && order.tableNumber != null) {
      navigate(`/waiter/tables?scan=1&expect=${encodeURIComponent(order.tableNumber)}`)
      return
    }
    navigate('/payment', {
      state: {
        order: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          tableNumber: order.tableNumber,
          total: order.total,
          items: order.items,
          status: order.status,
        },
        returnTo: '/waiter/orders',
      },
    })
  }

  const openRefund = (order) => {
    setRefundOrder(order)
    setRefundAmount(String(order.total || ''))
    setRefundPhone(order.customerPhone || '')
    setRefundPayoutMethod('mtn_momo')
    setRefundError('')
  }

  const handleRefund = async (event) => {
    event.preventDefault()
    const order = refundOrder
    const amount = Number(refundAmount)
    if (!order || !Number.isFinite(amount) || amount <= 0 || amount > Number(order.total) || !refundPhone.trim()) {
      setRefundError(t('Enter a valid refund amount and recipient phone number.'))
      return
    }
    setRefunding(order.id)
    setRefundError('')
    setRefundMsg(null)
    try {
      const result = await api.createManagerRefund({
        orderId: order.id,
        amount,
        phone: refundPhone.trim(),
        payoutMethod: refundPayoutMethod,
        reason: 'Refunded by waiter',
      })
      setRefundMsg(`${t('Refund request for')} ${formatCurrency(amount)} ${t('for order')} ${formatOrderNumber(order.orderNumber)} ${t('sent for manager approval to')} ${result.phone || refundPhone.trim()}.`)
      setRefundOrder(null)
      loadOrders()
    } catch (err) {
      setRefundError(err.response?.data?.error || err.message)
    } finally {
      setRefunding(null)
    }
  }

  return (
    <div className="page waiter-orders">
      <div className="user-page-heading">
        <div>
          <p className="eyebrow">{t("Waiter workspace")}</p>
          <h1>{t("My Orders")}</h1>
          <p>{t("View and manage your open orders, or pick up ready orders for delivery.")}</p>
        </div>
      </div>

      {error && <div className="subscription-lock" style={{ padding: '12px' }}>{t("Error:")}{' '}{t(error)}</div>}
      {refundMsg && <div className="subscription-lock" style={{ padding: '12px', background: '#e7f5ff', color: '#004085' }}>{refundMsg}</div>}

      {loading && orders.length === 0 ? (
        <div className="emptyState" style={{ padding: '60px', textAlign: 'center', color: '#6c757d' }}>{t("Loading orders...")}</div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
            <button onClick={() => setActiveTab('my')} className={`px-4 py-2 rounded-lg text-sm font-semibold ${activeTab === 'my' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{t("My Orders (")}{myOrders.length})</button>
            <button onClick={() => { setActiveTab('ready'); setSelectedPickupTable(null) }} className={`px-4 py-2 rounded-lg text-sm font-semibold ${activeTab === 'ready' ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700'}`}>{t("Ready order pickup (")}{readyOrders.length})</button>
            <button onClick={() => setActiveTab('open')} className={`px-4 py-2 rounded-lg text-sm font-semibold ${activeTab === 'open' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{t("Open / pending")}</button>
            <button onClick={() => setActiveTab('served')} className={`px-4 py-2 rounded-lg text-sm font-semibold ${activeTab === 'served' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{t("Served")}</button>
            <button onClick={() => setActiveTab('paid')} className={`px-4 py-2 rounded-lg text-sm font-semibold ${activeTab === 'paid' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{t("Paid by Operator (")}{myPaidOrders.length})</button>
          </div>
          {activeTab === 'ready' && selectedPickupTable == null ? (
            pickupGroups.length ? (
              <div className="my-tables-grid waiter-pickup-tables">
                {pickupGroups.map((group) => (
                  <button
                    type="button"
                    key={group.key || 'no-table'}
                    className={`my-table-card${group.mine ? ' is-mine' : ''} waiter-pickup-table`}
                    onClick={() => setSelectedPickupTable(group.key)}
                  >
                    <span className="my-table-number">{group.key ? `${t('Table')} ${group.key}` : t('No table')}</span>
                    <span className="my-table-stats">{group.count} {t('ready order(s)')}</span>
                  </button>
                ))}
              </div>
            ) : <p>{t('No ready orders to pick up right now.')}</p>
          ) : (
            <>
              <OrderSearchBar value={search} onChange={setSearch} shown={displayOrders.length} total={tabOrders.length} />
              {activeTab === 'ready' && (
                <div className="waiter-pickup-heading">
                  <button type="button" className="secondary-action" onClick={() => setSelectedPickupTable(null)}>{t('← All tables')}</button>
                  <h2>{selectedPickupTable ? `${t('Table')} ${selectedPickupTable}` : t('No table')}</h2>
                </div>
              )}
              {displayOrders.length ? (
                <div className="order-ticket-grid">
                  {displayOrders.map((order) => {
                    const canDeliver = order.status === 'Ready'
                    const isPaidByOperator = order.status === 'Paid' && order.waiterId === currentWaiterId
                    const isTableQr = order.source === 'qr' && order.tableNumber != null
                    return (
                      <OrderTicket
                        key={order.id}
                        order={order}
                        now={now}
                        onChanged={loadOrders}
                        onPay={payOrder}
                        tags={isPaidByOperator ? <span className="ot-tag">{t("Paid by Operator")}</span> : null}
                        actions={(canDeliver || order.status === 'Served' || order.status === 'Paid') ? (
                          <>
                            {canDeliver && (
                              <TicketButton tone="success" onClick={() => handleDeliver(order.id)} disabled={delivering === order.id}>
                                {delivering === order.id ? t("Delivering...") : t("✓ Mark as served")}
                              </TicketButton>
                            )}
                            {order.status === 'Served' && (
                              <TicketButton
                                tone={isTableQr ? 'teal' : 'primary'}
                                title={isTableQr ? t("The customer's payment is confirmed when you scan their table's QR code.") : undefined}
                                onClick={() => payOrder(order)}
                              >{isTableQr ? t("Scan table to take payment") : t("Pay")}</TicketButton>
                            )}
                            {order.status === 'Paid' && (
                              <TicketButton tone="danger" onClick={() => openRefund(order)} disabled={refunding === order.id}>
                                {refunding === order.id ? t("Refunding...") : t("↩ Refund")}
                              </TicketButton>
                            )}
                          </>
                        ) : null}
                      />
                    )
                  })}
                </div>
              ) : (
                <div className="emptyState" style={{ padding: '36px', textAlign: 'center', color: '#6c757d' }}>
                  {search.trim() && tabOrders.length
                    ? <p>{t('No orders match your search.')}</p>
                    : activeTab === 'ready'
                    ? <p>{t('No ready orders for this table.')}</p>
                    : orders.length === 0
                      ? <><h2 style={{ margin: '0 0 8px' }}>{t("No orders yet")}</h2><p>{t("Create a new order from the New Order page.")}</p></>
                      : <p>{t('No orders to show.')}</p>}
                </div>
              )}
            </>
          )}
          </>
        )}

      {refundOrder && (
        <div className="waiter-refund-overlay">
          <form className="waiter-refund-dialog" onSubmit={handleRefund} role="dialog" aria-modal="true" aria-labelledby="waiter-refund-title">
            <h2 id="waiter-refund-title">{t('Refund order')} {formatOrderNumber(refundOrder.orderNumber)}</h2>
            <p>{t('Choose the amount and the phone number for the refund.')}</p>
            <label>
              {t('Amount to refund')}
              <input
                type="number"
                min="1"
                max={Number(refundOrder.total)}
                step="any"
                required
                value={refundAmount}
                onChange={(event) => setRefundAmount(event.target.value)}
              />
            </label>
            <label>
              {t('Recipient phone number')}
              <input
                type="tel"
                required
                value={refundPhone}
                onChange={(event) => setRefundPhone(event.target.value)}
                placeholder={t('Enter phone number')}
              />
            </label>
            <label>
              {t('Mobile money provider')}
              <select value={refundPayoutMethod} onChange={(event) => setRefundPayoutMethod(event.target.value)}>
                <option value="mtn_momo">{t('MTN MoMo')}</option>
                <option value="airtel_money">{t('Airtel Money')}</option>
              </select>
            </label>
            {refundError && <p className="error-box" role="alert">{t(refundError)}</p>}
            <div className="waiter-refund-actions">
              <button type="button" className="secondary-action" onClick={() => setRefundOrder(null)} disabled={Boolean(refunding)}>{t('Cancel')}</button>
              <button type="submit" className="pay-action" disabled={Boolean(refunding)}>{refunding ? t('Submitting...') : t('Submit refund request')}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

function formatCurrency(amount) {
  return 'RWF ' + Number(amount).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })
}

function formatOrderNumber(number) {
  return String(number ?? 0).padStart(3, '0')
}
