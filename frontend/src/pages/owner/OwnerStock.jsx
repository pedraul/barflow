import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useOwner } from '../../context/OwnerContext'
import { usePreferences } from '../../context/PreferencesContext'
import { useLiveRefresh } from '../../live/liveUpdates'
import './OwnerStock.css'

const fmt = (v) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'RWF', minimumFractionDigits: 0 }).format(v || 0)
const num = (v) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })
const when = (value) => {
  const date = value ? new Date(value) : null
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleString([], { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '—'
}
const day = (value) => {
  const date = value ? new Date(value) : null
  return date && Number.isFinite(date.getTime()) ? date.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
}

/** 'out' (nothing left), 'low' (at or below the item's low-stock level) or 'ok'. */
function stockStatus(item) {
  if (item.quantity <= 0) return 'out'
  if (item.lowStockThreshold != null && item.quantity <= item.lowStockThreshold) return 'low'
  return 'ok'
}
const STATUS_LABELS = { out: 'Out of stock', low: 'Low stock', ok: 'In stock' }
const MOVEMENT_LABELS = { purchase: 'Stock added', sale: 'Sold', adjustment: 'Adjusted', waste: 'Wasted', transfer: 'Transferred' }
const SORTS = [
  { key: 'value', label: 'Highest value' },
  { key: 'name', label: 'Name (A–Z)' },
  { key: 'most', label: 'Most in stock' },
  { key: 'least', label: 'Least in stock' },
]
const STATUS_FILTERS = [
  { key: '', label: 'All items' },
  { key: 'ok', label: 'In stock' },
  { key: 'low', label: 'Low stock' },
  { key: 'out', label: 'Out of stock' },
]

function ItemPicture({ item, className }) {
  const [broken, setBroken] = useState(false)
  if (item.imageUrl && !broken) {
    return <img src={item.imageUrl} alt="" className={className} loading="lazy" onError={() => setBroken(true)} />
  }
  return <span className={`${className} stock-picture-empty`} aria-hidden="true">{String(item.name || '?').trim().charAt(0).toUpperCase()}</span>
}

/** Details of one item: its numbers, branches, sales and stock history (who and when). */
function StockItemDetails({ item, onClose }) {
  const { t } = usePreferences()
  const { fetchStockItem } = useOwner()
  const [details, setDetails] = useState(null)
  const [error, setError] = useState('')
  const closeRef = useRef(null)

  useEffect(() => {
    let active = true
    setDetails(null)
    setError('')
    fetchStockItem(item.productId, item.branchId)
      .then((data) => { if (active) setDetails(data) })
      .catch((err) => { if (active) setError(err.message || t('Unable to load this item.')) })
    return () => { active = false }
  }, [item.productId, item.branchId, fetchStockItem, t])

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (event) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const shown = details ? { ...item, ...details, quantity: details.quantity } : item
  const status = stockStatus(shown)
  const unit = shown.unit ? ` ${shown.unit}` : ''

  const figures = details ? [
    { label: 'In stock', value: `${num(details.quantity)}${unit}` },
    { label: 'Stock value', value: fmt(details.stockValue), hint: 'quantity × cost price' },
    { label: 'Cost price', value: fmt(details.costPrice) },
    { label: 'Selling price', value: fmt(details.sellingPrice) },
    { label: 'If all is sold', value: fmt(details.potentialSales) },
    { label: 'Profit if all is sold', value: fmt(details.potentialProfit), hint: details.marginPercent == null ? '' : `${details.marginPercent}% ${t('margin')}` },
    { label: 'Sold in the last 30 days', value: `${num(details.sales.quantityLast30Days)}${unit}`, hint: fmt(details.sales.revenueLast30Days) },
    { label: 'Last sold', value: details.sales.lastSoldAt ? when(details.sales.lastSoldAt) : t('Never') },
  ] : []

  const facts = details ? [
    details.lowStockThreshold != null && ['Low-stock level', `${num(details.lowStockThreshold)}${unit}`],
    details.bottleSize && ['Bottle size', details.bottleSize],
    details.bottlesPerCrate && ['Bottles per crate', num(details.bottlesPerCrate)],
    details.expiryDate && ['Expiry date', day(details.expiryDate)],
    ['Sold in total', `${num(details.sales.quantityAllTime)}${unit} · ${fmt(details.sales.revenueAllTime)}`],
    ['Added on', day(details.createdAt)],
  ].filter(Boolean) : []

  return (
    <div className="stock-detail-backdrop" role="presentation" onClick={onClose}>
      <div className="stock-detail" role="dialog" aria-modal="true" aria-label={shown.name} onClick={(event) => event.stopPropagation()}>
        <div className="stock-detail-head">
          <ItemPicture item={shown} className="stock-detail-picture" />
          <div className="stock-detail-title">
            <h2>{shown.name}</h2>
            <p>{[shown.category, shown.branchName].filter(Boolean).join(' · ') || '—'}</p>
            <span className={`stock-status stock-status-${status}`}>{t(STATUS_LABELS[status])}</span>
          </div>
          <button ref={closeRef} type="button" className="stock-detail-close" onClick={onClose} aria-label={t('Close')}>✕</button>
        </div>

        {error && <p className="stock-detail-error" role="alert">{t(error)}</p>}
        {!details && !error && <p className="stock-detail-muted">{t('Loading…')}</p>}

        {details && (
          <>
            <div className="stock-figures">
              {figures.map((f) => (
                <div key={f.label} className="stock-figure">
                  <span>{t(f.label)}</span>
                  <strong>{f.value}</strong>
                  {f.hint && <small>{t(f.hint)}</small>}
                </div>
              ))}
            </div>

            {details.branches.length > 1 && (
              <section className="stock-detail-section">
                <h3>{t('Stock per branch')}</h3>
                <ul className="stock-detail-list">
                  {details.branches.map((b) => (
                    <li key={b.branchId}>
                      <span>{b.branchName || '—'}</span>
                      <span>{num(b.quantity)}{unit}</span>
                      <strong>{fmt(b.value)}</strong>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="stock-detail-section">
              <h3>{t('About this item')}</h3>
              <dl className="stock-facts">
                {facts.map(([label, value]) => (
                  <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>
                ))}
              </dl>
            </section>

            <section className="stock-detail-section">
              <h3>{t('Stock history — who changed it, and when')}</h3>
              {!details.movements.length ? (
                <p className="stock-detail-muted">{t('No stock changes recorded yet.')}</p>
              ) : (
                <ul className="stock-history">
                  {details.movements.map((m, index) => (
                    <li key={`${m.at}-${index}`}>
                      <div>
                        <strong>{t(MOVEMENT_LABELS[m.type] || m.type)}</strong>
                        <span className={m.change < 0 ? 'stock-change-down' : 'stock-change-up'}>
                          {m.change > 0 ? '+' : ''}{num(m.change)}{unit}
                        </span>
                      </div>
                      <small>
                        {when(m.at)}{m.by ? ` · ${m.by}` : ''}{details.branches.length > 1 && m.branchName ? ` · ${m.branchName}` : ''}
                      </small>
                      {m.note && <small className="stock-history-note">{m.note}</small>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  )
}

/**
 * Read-only view of the items in stock and their current value, as a grid of item cards.
 * Value = quantity in stock × cost price. Follows the branch picker. A card opens the item's
 * details: its figures, sales and stock history.
 */
export default function OwnerStock() {
  // Reload when someone else in the business changes data (web or app).
  useLiveRefresh(() => load())
  const { t } = usePreferences()
  const { fetchRevenueDetails, activeBranchId } = useOwner()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [status, setStatus] = useState('')
  const [sort, setSort] = useState('value')
  const [selected, setSelected] = useState(null)
  const closeDetails = useCallback(() => setSelected(null), [])

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const data = await fetchRevenueDetails('stock-value')
      setRows(data?.rows || [])
    } catch (e) {
      setRows([])
      setError(e.message || t('Unable to load stock.'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [activeBranchId, fetchRevenueDetails])

  const categories = useMemo(
    () => [...new Set(rows.map((r) => r.category).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [rows]
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const sorters = {
      value: (a, b) => b.value - a.value || a.name.localeCompare(b.name),
      name: (a, b) => a.name.localeCompare(b.name),
      most: (a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name),
      least: (a, b) => a.quantity - b.quantity || a.name.localeCompare(b.name),
    }
    return rows
      .filter((r) => !status || stockStatus(r) === status)
      .filter((r) => !category || r.category === category)
      .filter((r) => !q || [r.name, r.branchName, r.category].some((v) => String(v || '').toLowerCase().includes(q)))
      .sort(sorters[sort] || sorters.value)
  }, [rows, search, category, status, sort])

  const totals = useMemo(() => ({
    items: rows.filter((r) => r.quantity > 0).length,
    quantity: rows.reduce((s, r) => s + r.quantity, 0),
    value: rows.reduce((s, r) => s + r.value, 0),
    attention: rows.filter((r) => stockStatus(r) !== 'ok').length,
  }), [rows])

  return (
    <div className="p-6 space-y-6 max-w-[1400px] mx-auto w-full">
      <div className="flex flex-wrap justify-between items-start gap-4">
        <div>
          <p className="text-xs font-semibold text-indigo-600 uppercase tracking-wider">{t('Owner workspace')}</p>
          <h1 className="text-2xl font-extrabold text-slate-900 flex flex-wrap items-center gap-2">
            {t('Stock & Value')}
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 bg-slate-100 border border-slate-200 rounded-full px-2.5 py-0.5">{t('Read only')}</span>
          </h1>
          <p className="text-sm text-slate-500">{t('Items in stock and their current value (quantity × cost price). Tap an item for its details.')}</p>
        </div>
        <Link to="/owner/revenue" className="text-sm font-semibold text-slate-700 border border-slate-300 rounded-lg px-3 py-2 hover:bg-slate-50">{t('Back to Revenue')}</Link>
      </div>

      <div className="stock-summary">
        {[
          { label: 'Items in stock', value: totals.items },
          { label: 'Total quantity', value: totals.quantity.toLocaleString() },
          { label: 'Current Stock Value', value: fmt(totals.value) },
          { label: 'Low or out of stock', value: totals.attention },
        ].map((c) => (
          <div key={c.label} className="bg-white border border-slate-200 rounded-xl shadow-sm p-5 relative overflow-hidden">
            <div className="absolute left-0 top-0 bottom-0 w-1 bg-indigo-600 rounded-r"></div>
            <strong className="block text-2xl font-extrabold text-slate-900 tracking-tight">{c.value}</strong>
            <span className="text-slate-500 text-sm font-medium">{t(c.label)}</span>
          </div>
        ))}
      </div>

      <section className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 sm:p-6 space-y-4">
        <div className="stock-controls">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Search items, category or branch...')}
            aria-label={t('Search items, category or branch...')}
            className="stock-search px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:border-indigo-500"
          />
          {categories.length > 0 && (
            <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label={t('Category')} className="stock-select px-3 py-2 border border-slate-300 rounded-lg text-sm">
              <option value="">{t('All categories')}</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          )}
          <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label={t('Sort')} className="stock-select px-3 py-2 border border-slate-300 rounded-lg text-sm">
            {SORTS.map((s) => <option key={s.key} value={s.key}>{t(s.label)}</option>)}
          </select>
        </div>

        <div className="stock-status-filters" role="group" aria-label={t('Stock status')}>
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.key || 'all'}
              type="button"
              className={`stock-filter${status === f.key ? ' is-active' : ''}`}
              aria-pressed={status === f.key}
              onClick={() => setStatus(f.key)}
            >
              {t(f.label)}
              <span>{f.key ? rows.filter((r) => stockStatus(r) === f.key).length : rows.length}</span>
            </button>
          ))}
        </div>

        {error && (
          <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">
            {error}{' '}<button type="button" onClick={load} className="font-semibold underline">{t('Retry')}</button>
          </p>
        )}
        {loading && <p className="text-sm text-slate-500">{t('Loading…')}</p>}
        {!loading && !error && filtered.length === 0 && <p className="text-sm text-slate-400">{t('No records found.')}</p>}

        {!loading && filtered.length > 0 && (
          <div className="stock-grid">
            {filtered.map((r) => {
              const itemStatus = stockStatus(r)
              return (
                <button
                  key={r.id}
                  type="button"
                  className={`stock-card stock-card-${itemStatus}`}
                  onClick={() => setSelected(r)}
                  aria-label={`${r.name}: ${t(STATUS_LABELS[itemStatus])}, ${fmt(r.value)}`}
                >
                  <div className="stock-card-media">
                    <ItemPicture item={r} className="stock-card-picture" />
                    <span className={`stock-status stock-status-${itemStatus}`}>{t(STATUS_LABELS[itemStatus])}</span>
                  </div>
                  <div className="stock-card-body">
                    <strong className="stock-card-name">{r.name}</strong>
                    <span className="stock-card-meta">{[r.category, r.branchName].filter(Boolean).join(' · ') || '—'}</span>
                    <span className="stock-card-qty">
                      {r.quantity > 0 ? `${num(r.quantity)}${r.unit ? ` ${r.unit}` : ''}` : t('Out of stock')}
                    </span>
                    <span className="stock-card-values">
                      <span><small>{t('Value')}</small>{fmt(r.value)}</span>
                      <span><small>{t('Sells at')}</small>{fmt(r.sellingPrice)}</span>
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </section>

      {selected && <StockItemDetails item={selected} onClose={closeDetails} />}
    </div>
  )
}
