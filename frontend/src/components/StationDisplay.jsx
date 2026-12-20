import React, { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import * as api from '../api/endpoints'
import { useAuth } from '../context/AuthContext'
import { useOwner } from '../context/OwnerContext'
import { usePreferences } from '../context/PreferencesContext'
import { orderStatusColors } from '../utils/orderStatus'
import { useLiveRefresh } from '../live/liveUpdates'
import OrderTicket, { TicketButton, TicketNote } from './OrderTicket'
import { stationState, useNow } from '../utils/orderWork'
import OrderSearchBar from './OrderSearchBar'
import { filterOrdersBySearch } from '../utils/orderSearch'

const STATUS_FILTERS = [
  { key: 'new', label: 'New', status: 'Open' },
  { key: 'preparing', label: 'Preparing', status: 'Preparing' },
  { key: 'ready', label: 'Ready', status: 'Ready' },
  { key: 'paid', label: 'Paid', status: 'Paid' },
]

/**
 * Shared order-fulfilment board for a preparation station (Kitchen or Bar).
 * The logic is identical; the two stations only differ by theme props, so the
 * kitchen and bar stay "the same" under the hood but "different" on screen.
 */
export default function StationDisplay({
  title,
  accent = '#fd7e14',
  stationLabel = 'Kitchen',
  fetchOrders,
  newHeading = '🆕 New Orders',
  preparingHeading = '👨‍🍳 In Progress',
  readyHeading = '✅ Ready for Serving',
  paidHeading = '💳 Paid — Waiting for Delivery',
  newAlert = '🔔 New Order Received!',
  startLabel = '▶ Start Preparing',
  readyLabel = '✓ Mark as Ready',
  showImage = false,
  station: stationProp,
}) {
  // 'kitchen' or 'bar': the part of an order this screen prepares (orders can go to both).
  const station = stationProp || (String(stationLabel).toLowerCase() === 'bar' ? 'bar' : 'kitchen')
  // Order tickets run their own clocks (components/LiveTimer.jsx): this page does not tick.
  const now = Date.now()
  // Reload when someone else in the business changes data (web or app).
  useLiveRefresh(() => loadOrders())
  const { user } = useAuth()
  const { activeBranchId } = useOwner()
  const { t } = usePreferences()
  const [searchParams] = useSearchParams()
  const statusFilter = (searchParams.get('status') || '').toLowerCase()
  const branchId = String(user?.role || '').toLowerCase() === 'owner'
    ? activeBranchId
    : user?.branchId
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [soundAlert, setSoundAlert] = useState(false)
  const activeBranchRef = useRef(branchId)

  const loadOrders = async () => {
    try {
      const data = await fetchOrders(branchId)
      if (activeBranchRef.current !== branchId) return
      setOrders(data)
      setError(null)
      const newOrders = data.filter((o) => o.status === 'Open')
      if (newOrders.length > 0) {
        setSoundAlert(true)
        setTimeout(() => setSoundAlert(false), 3000)
      }
    } catch (err) {
      if (activeBranchRef.current !== branchId) return
      setError(err.message)
    } finally {
      if (activeBranchRef.current === branchId) setLoading(false)
    }
  }

  useEffect(() => {
    activeBranchRef.current = branchId
    setOrders([])
    setLoading(true)
    setError(null)
    loadOrders()
    // Changes arrive at once through live updates; this is only a backup reload.
    const interval = setInterval(loadOrders, 15000)
    return () => clearInterval(interval)
  }, [fetchOrders, branchId])

  // One step at a time per order (start, ready, undo), so a double tap does not send two.
  const [busyId, setBusyId] = useState(null)
  const [search, setSearch] = useState('')
  const runStep = async (id, step) => {
    setBusyId(id)
    try {
      await step(id, branchId, station)
      await loadOrders()
    } catch (err) {
      alert(`${t('Error:')} ${t(err.message)}`)
    } finally {
      setBusyId(null)
    }
  }
  const handleStart = (id) => runStep(id, api.startPreparing)
  const handleReady = (id) => runStep(id, api.markAsReady)
  const handleUndo = (id) => runStep(id, api.undoStationStep)

  if (loading && orders.length === 0) {
    return (
      <div style={styles.loadingScreen}>
        <div style={{ ...styles.spinner, borderTop: `4px solid ${accent}` }} />
        <h2>{t('Loading')} {t(stationLabel)} {t('Orders...')}</h2>
      </div>
    )
  }

  // An order going to both stations stays 'Preparing' until both finished: here it is new
  // until this station starts, and 'waiting for the other station' once this part is done.
  // The search bar narrows every section (and the counters) to the matching orders.
  const searching = search.trim() !== ''
  const searched = filterOrdersBySearch(orders, search)
  // A paid order may not be prepared yet (paid first): it still goes through this station. One
  // that has not been served and came in within 12 hours is new until started, then preparing.
  // (Older paid orders without kitchen work are finished ones and stay with the paid orders.)
  const PAID_WORK_WINDOW_MS = 12 * 3600 * 1000
  const servedAlready = (o) => (o.work || []).some((w) => w.stage === 'serving')
  const arrivedMs = (o) => new Date(o.arrivedAt || o.createdAt).getTime()
  const paidToStart = (o) => o.status === 'Paid' && !servedAlready(o) && stationState(o, station) === 'new'
    && Number.isFinite(arrivedMs(o)) && now - arrivedMs(o) < PAID_WORK_WINDOW_MS
  const paidInWork = (o) => o.status === 'Paid' && !servedAlready(o) && stationState(o, station) === 'preparing'
  const newOrders = searched.filter((o) => o.status === 'Open' || (o.status === 'Preparing' && stationState(o, station) === 'new') || paidToStart(o))
  const preparingOrders = searched.filter((o) => (o.status === 'Preparing' && stationState(o, station) !== 'new') || paidInWork(o))
  const readyOrders = searched.filter((o) => o.status === 'Ready')
  const paidOrders = searched.filter((o) => o.status === 'Paid' && !paidToStart(o) && !paidInWork(o))

  // Status filter from the counters (?status=new|preparing|ready|paid).
  const filter = STATUS_FILTERS.some((f) => f.key === statusFilter) ? statusFilter : ''
  const show = (key) => !filter || filter === key
  const counts = { new: newOrders.length, preparing: preparingOrders.length, ready: readyOrders.length, paid: paidOrders.length }
  const activeFilter = STATUS_FILTERS.find((f) => f.key === filter)

  const undoButton = (order) => (
    <TicketButton tone="undo" onClick={() => handleUndo(order.id)} disabled={busyId === order.id} title={t('Take back the last step on this order')}>
      ↶ {t('Undo')}
    </TicketButton>
  )

  const renderOrderCard = (order, actions, note = null) => (
    <OrderTicket
      key={order.id}
      order={order}
      now={now}
      station={station}
      showImage={showImage}
      actions={actions}
      note={note}
      branchId={branchId}
      onChanged={loadOrders}
    />
  )

  return (
    <div style={styles.container}>
      {soundAlert && newOrders.length > 0 && (
        <div style={{ ...styles.alertBanner, backgroundColor: accent }}>{t(newAlert)}</div>
      )}

      <div style={styles.header}>
        <h1 style={styles.title}>{t(title)}</h1>
        <nav style={styles.stats} aria-label={t('Filter orders by status')}>
          {STATUS_FILTERS.map((f) => {
            const active = filter === f.key
            const c = orderStatusColors(f.status)
            return (
              <Link
                key={f.key}
                to={{ search: active ? '' : `?status=${f.key}` }}
                aria-current={active ? 'true' : undefined}
                title={active ? t('Show all orders') : `${t('Show only')} ${t(f.label)}`}
                style={{
                  ...styles.stat,
                  textDecoration: 'none',
                  cursor: 'pointer',
                  border: `2px solid ${c.solid}`,
                  backgroundColor: active ? c.solid : '#ffffff',
                  color: active ? '#ffffff' : c.text,
                }}
              >
                {t(f.label)}: {counts[f.key]}
              </Link>
            )
          })}
          {filter && (
            <Link to={{ search: '' }} style={{ ...styles.stat, textDecoration: 'none', color: '#334155', border: '2px solid #cbd5e1' }}>
              {t('Show all')}
            </Link>
          )}
        </nav>
      </div>

      {error && <div style={styles.errorBox}>{t('Error:')} {error}</div>}

      {orders.length > 0 && (
        <OrderSearchBar value={search} onChange={setSearch} shown={searched.length} total={orders.length} />
      )}
      {searching && orders.length > 0 && searched.length === 0 && (
        <div style={styles.emptyState}>
          <h2>{t('No orders match your search.')}</h2>
        </div>
      )}

      {show('new') && newOrders.length > 0 && (
        <div style={styles.section}>
          <h2 style={styles.sectionTitle}>{t(newHeading)}</h2>
          <div className="order-ticket-grid" style={{ '--ot-accent': accent }}>
            {newOrders.map((order) =>
              renderOrderCard(
                order,
                <TicketButton tone="accent" onClick={() => handleStart(order.id)} disabled={busyId === order.id}>
                  {t(startLabel)}
                </TicketButton>
              )
            )}
          </div>
        </div>
      )}

      {show('preparing') && preparingOrders.length > 0 && (
        <div style={styles.section}>
          <h2 style={styles.sectionTitle}>{t(preparingHeading)}</h2>
          <div className="order-ticket-grid">
            {preparingOrders.map((order) =>
              stationState(order, station) === 'done'
                ? renderOrderCard(
                  order,
                  undoButton(order),
                  <TicketNote tone="warning">{t('Your part is ready — waiting for the other station')}</TicketNote>
                )
                : renderOrderCard(
                  order,
                  <>
                    {undoButton(order)}
                    <TicketButton tone="primary" onClick={() => handleReady(order.id)} disabled={busyId === order.id}>
                      {t(readyLabel)}
                    </TicketButton>
                  </>
                )
            )}
          </div>
        </div>
      )}

      {show('ready') && readyOrders.length > 0 && (
        <div style={styles.section}>
          <h2 style={{ ...styles.sectionTitle, color: '#28a745' }}>{t(readyHeading)}</h2>
          <div className="order-ticket-grid">
            {readyOrders.map((order) =>
              renderOrderCard(order, undoButton(order), <TicketNote tone="success">{t('Ready! 🎉')}</TicketNote>)
            )}
          </div>
        </div>
      )}

      {filter && counts[filter] === 0 && !(searching && searched.length === 0) && (
        <div style={styles.emptyState}>
          <h2>{t('No')} {t(activeFilter.label).toLowerCase()} {t('orders right now')}</h2>
          <Link to={{ search: '' }} style={{ color: accent, fontWeight: 700 }}>{t('Show all orders')}</Link>
        </div>
      )}

      {show('paid') && paidOrders.length > 0 && (
        <div style={styles.section}>
          <h2 style={{ ...styles.sectionTitle, color: '#0d6efd' }}>{t(paidHeading)}</h2>
          <div className="order-ticket-grid">
            {paidOrders.map((order) =>
              renderOrderCard(order, null, <TicketNote tone="info">{t('Paid • awaiting pickup')}</TicketNote>)
            )}
          </div>
        </div>
      )}

      {orders.length === 0 && (
        <div style={styles.emptyState}>
          <h2>{t('No orders yet')}</h2>
          <p>{t('Waiting for new')} {t(stationLabel.toLowerCase())} {t('orders to come in...')}</p>
        </div>
      )}
    </div>
  )
}

const styles = {
  container: {
    maxWidth: '1200px',
    margin: '0 auto',
    padding: '20px',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    backgroundColor: '#f8f9fa',
    minHeight: '100vh',
  },
  loadingScreen: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '100vh',
    gap: '16px',
  },
  spinner: {
    width: '40px',
    height: '40px',
    border: '4px solid #f3f3f3',
    borderRadius: '50%',
    animation: 'spin 1s linear infinite',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '20px',
    paddingBottom: '16px',
    borderBottom: '2px solid #dee2e6',
  },
  title: {
    fontSize: '28px',
    fontWeight: '700',
    color: '#1a1a2e',
    margin: 0,
  },
  stats: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '10px',
  },
  stat: {
    padding: '8px 16px',
    backgroundColor: 'white',
    borderRadius: '8px',
    fontWeight: '600',
    fontSize: '14px',
    boxShadow: '0 2px 4px rgba(0,0,0,0.05)',
  },
  alertBanner: {
    color: 'white',
    padding: '12px 20px',
    borderRadius: '8px',
    fontSize: '18px',
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: '16px',
    animation: 'pulse 1s ease-in-out 3',
  },
  errorBox: {
    backgroundColor: '#fce4e4',
    color: '#cc0000',
    padding: '12px',
    borderRadius: '8px',
    marginBottom: '16px',
  },
  section: {
    marginBottom: '32px',
  },
  sectionTitle: {
    fontSize: '22px',
    fontWeight: '700',
    color: '#1a1a2e',
    marginBottom: '16px',
  },
  ordersGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
    gap: '16px',
  },
  orderCard: {
    backgroundColor: 'white',
    borderRadius: '12px',
    padding: '20px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
  },
  orderHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '16px',
  },
  orderNumber: {
    fontSize: '18px',
    fontWeight: '700',
    color: '#1a1a2e',
  },
  tableBadge: {
    backgroundColor: '#e9ecef',
    padding: '6px 12px',
    borderRadius: '6px',
    fontSize: '14px',
    fontWeight: '600',
  },
  queueBadge: {
    backgroundColor: '#1a1a2e',
    color: 'white',
    padding: '4px 10px',
    borderRadius: '6px',
    fontSize: '12px',
    fontWeight: '700',
    marginRight: '8px',
  },
  itemsList: {
    marginBottom: '16px',
  },
  orderTotalRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTop: '2px solid #1a1a2e',
    paddingTop: '10px',
    marginBottom: '12px',
  },
  orderTotalLabel: {
    fontWeight: '700',
    fontSize: '16px',
    color: '#1a1a2e',
  },
  orderTotalValue: {
    fontWeight: '800',
    fontSize: '18px',
    color: '#1a1a2e',
  },
  itemRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '6px 0',
    borderBottom: '1px solid #f0f0f0',
    fontSize: '16px',
  },
  itemName: {
    flex: 1,
    fontWeight: 500,
  },
  itemQty: {
    fontWeight: '700',
    color: '#e63946',
    minWidth: '30px',
  },
  itemPrice: {
    fontWeight: '700',
    color: '#1a1a2e',
    minWidth: '90px',
    textAlign: 'right',
  },
  itemImage: {
    width: '50px',
    height: '50px',
    borderRadius: '8px',
    overflow: 'hidden',
    flexShrink: 0,
  },
  thumbImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
  },
  thumbPlaceholder: {
    width: '50px',
    height: '50px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '24px',
    backgroundColor: '#f0f0f0',
    borderRadius: '8px',
  },
  itemInfo: {
    flex: 1,
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  startBtn: {
    width: '100%',
    padding: '12px',
    color: 'white',
    border: 'none',
    borderRadius: '8px',
    fontSize: '16px',
    fontWeight: '600',
    cursor: 'pointer',
  },
  readyBtn: {
    width: '100%',
    padding: '12px',
    color: 'white',
    border: 'none',
    borderRadius: '8px',
    fontSize: '16px',
    fontWeight: '600',
    cursor: 'pointer',
  },
  readyLabel: {
    textAlign: 'center',
    fontSize: '18px',
    fontWeight: '700',
    padding: '8px',
  },
  emptyState: {
    textAlign: 'center',
    padding: '80px 20px',
    color: '#6c757d',
  },
  emptyIcon: {
    fontSize: '64px',
    marginBottom: '16px',
  },
}

// Inject keyframes
const styleSheet = document.createElement('style')
styleSheet.textContent = `
  @keyframes spin {
    0% { transform: rotate(0deg); }
    100% { transform: rotate(360deg); }
  }
  @keyframes pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.5; }
  }
`
document.head.appendChild(styleSheet)
