import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchOrderTracking } from '../../api/endpoints'
import { useAuth } from '../../context/AuthContext'
import { useOwner } from '../../context/OwnerContext'
import { usePreferences } from '../../context/PreferencesContext'
import OrderTableHeading from '../../components/OrderTableHeading'
import OrderWorkInfo from '../../components/OrderWorkInfo'
import OrderHistory from '../../components/OrderHistory'
import { orderCardStyle, orderStatusColors } from '../../utils/orderStatus'
import { formatDuration, toTime, useNow } from '../../utils/orderWork'
import { useLiveRefresh } from '../../live/liveUpdates'

const money = (v) => `RWF ${Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`
const orderNo = (n) => String(n ?? 0).padStart(3, '0')

// Sections in the order an order moves through them.
const SECTIONS = [
  { key: 'Open', label: 'New — waiting to be prepared', status: 'Open' },
  { key: 'Preparing', label: 'Preparing', status: 'Preparing' },
  { key: 'Ready', label: 'Ready — waiting for pickup', status: 'Ready' },
  { key: 'Served', label: 'Served — waiting for payment', status: 'Served' },
  { key: 'Confirm', label: 'Paid — waiting for the waiter to confirm', status: 'Paid' },
  { key: 'Finished', label: 'Finished today', status: 'Paid' },
]

function sectionOf(order) {
  if (order.status === 'Paid') return order.paymentState === 'confirmed' ? 'Finished' : 'Confirm'
  if (order.status === 'Cancelled') return 'Finished'
  return order.status
}

/**
 * View only (manager, owner): every order still in progress, grouped by stage, with who is
 * working on it at the kitchen / bar / table and how long it has been in its stage.
 */
export default function OrderTrackingPage({ eyebrow = 'Orders' }) {
  useLiveRefresh(() => load())
  const { t } = usePreferences()
  const { user } = useAuth()
  const { activeBranchId } = useOwner()
  const isOwner = String(user?.role || '').toLowerCase() === 'owner'
  const branchId = isOwner ? activeBranchId : user?.branchId
  const now = useNow(1000)
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [showFinished, setShowFinished] = useState(false)
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')

  const load = useCallback(async () => {
    try {
      const data = await fetchOrderTracking({ branchId: isOwner ? branchId : undefined, finished: showFinished })
      setOrders(data.orders || [])
      setError(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [branchId, isOwner, showFinished])

  useEffect(() => {
    setLoading(true)
    load()
    const interval = setInterval(load, 10000)
    return () => clearInterval(interval)
  }, [load])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return orders
    return orders.filter((o) => [
      orderNo(o.orderNumber), o.tableNumber && `table ${o.tableNumber}`, o.tableName, o.waiterName, o.branchName,
      ...(o.work || []).map((w) => w.userName),
      ...(o.items || []).map((i) => i.name),
    ].filter(Boolean).join(' ').toLowerCase().includes(q))
  }, [orders, search])

  const grouped = useMemo(() => {
    const map = Object.fromEntries(SECTIONS.map((s) => [s.key, []]))
    for (const o of visible) (map[sectionOf(o)] ||= []).push(o)
    return map
  }, [visible])

  const sections = SECTIONS.filter((s) => (s.key !== 'Finished' || showFinished) && (filter === 'all' || filter === s.key))
  const working = useMemo(() => {
    const names = new Set()
    for (const o of orders) for (const w of o.work || []) if (w.stage === 'preparing' && !w.endedAt && w.userName) names.add(w.userName)
    return [...names]
  }, [orders])

  return (
    <div className="page order-tracking-page" style={{ gridTemplateColumns: 'minmax(0, 1fr)', minWidth: 0 }}>
      <div className="user-page-heading">
        <div>
          <p className="eyebrow">{t(eyebrow)}</p>
          <h1>{t('Order tracking')}</h1>
          <p>{t('Every order in progress: who is working on it, when it arrived and how long it has been in its stage. View only — updates automatically.')}</p>
        </div>
      </div>

      <nav className="order-status-links" aria-label={t('Order stage')}>
        <button type="button" className={`order-status-link${filter === 'all' ? ' is-active' : ''}`} onClick={() => setFilter('all')}>
          <span>{t('All')}</span>
          <span className="order-status-count">{visible.filter((o) => showFinished || sectionOf(o) !== 'Finished').length}</span>
        </button>
        {SECTIONS.filter((s) => s.key !== 'Finished' || showFinished).map((s) => (
          <button
            key={s.key}
            type="button"
            className={`order-status-link${filter === s.key ? ' is-active' : ''}`}
            onClick={() => setFilter(filter === s.key ? 'all' : s.key)}
          >
            <span>{t(s.key === 'Open' ? 'New' : s.key === 'Confirm' ? 'Awaiting confirmation' : s.key === 'Finished' ? 'Finished today' : s.key)}</span>
            <span className="order-status-count">{grouped[s.key]?.length || 0}</span>
          </button>
        ))}
      </nav>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('Search order #, table, worker or item')}
          className="min-w-[220px] flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <label className="inline-flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={showFinished} onChange={(e) => setShowFinished(e.target.checked)} />
          {t('Show orders finished today')}
        </label>
        <button
          type="button"
          onClick={() => { setLoading(true); load() }}
          className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200"
        >{t('Refresh')}</button>
      </div>

      {working.length > 0 && (
        <p className="mb-4 text-sm text-slate-600">
          <strong>{t('Preparing now:')}</strong> {working.join(', ')}
        </p>
      )}

      {error && <div className="subscription-lock" style={{ padding: 12 }}>{t('Error:')} {t(error)}</div>}

      {loading && orders.length === 0 ? (
        <div className="py-16 text-center text-slate-500">{t('Loading orders...')}</div>
      ) : sections.every((s) => !(grouped[s.key] || []).length) ? (
        <div className="py-16 text-center text-slate-500">{t('No orders in progress right now.')}</div>
      ) : (
        sections.map((section) => {
          const list = grouped[section.key] || []
          if (!list.length) return null
          const colors = orderStatusColors(section.status)
          return (
            <section key={section.key} className="mb-8">
              <h2 className="mb-3 text-lg font-bold" style={{ color: colors.text }}>
                {t(section.label)} <span className="text-slate-500">({list.length})</span>
              </h2>
              <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
                {list.map((o) => {
                  const since = toTime(o.statusSince)
                  const active = section.key !== 'Finished'
                  return (
                    <article key={o.id} className="rounded-xl p-4 shadow-sm ring-1 ring-slate-200" style={orderCardStyle(o.status)}>
                      <OrderTableHeading order={o} style={{ marginBottom: 10 }} />
                      <div className="mb-1 flex items-start justify-between gap-2">
                        <div className="text-lg font-bold text-slate-900">{t('Order')} {orderNo(o.orderNumber)}</div>
                        <strong className="text-sm">{money(o.total)}</strong>
                      </div>
                      <div className="mb-2 flex flex-wrap gap-1.5 text-[11px] font-semibold uppercase tracking-wide">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">{o.source === 'qr' ? t('QR') : t('Waiter')}</span>
                        {o.station && <span className="rounded bg-orange-50 px-1.5 py-0.5 text-orange-700">{t(o.station)}</span>}
                        {isOwner && o.branchName && <span className="rounded bg-slate-100 px-1.5 py-0.5 normal-case text-slate-600">{o.branchName}</span>}
                      </div>
                      {active && since != null && (
                        <p className="mb-1 text-sm font-semibold text-slate-700">
                          {t('In this stage for')} {formatDuration(now - since)}
                        </p>
                      )}
                      <p className="mb-1 text-sm text-slate-600">
                        {(o.items || []).map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                      </p>
                      <OrderWorkInfo order={o} now={now} detailed />
                      <OrderHistory orderId={o.id} />
                    </article>
                  )
                })}
              </div>
            </section>
          )
        })
      )}
    </div>
  )
}
