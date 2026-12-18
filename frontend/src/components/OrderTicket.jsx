import React, { useEffect } from 'react'
import { X } from 'lucide-react'
import { usePreferences } from '../context/PreferencesContext'
import { orderCardStyle, orderStatusColors } from '../utils/orderStatus'
import { getOrderLocation } from '../utils/orderDisplay'
import { orderTableText, orderWaiterText } from './OrderTableHeading'
import OrderWorkInfo from './OrderWorkInfo'
import OrderHistory from './OrderHistory'
import {
  STATION_LABELS, formatTimer, stepTimes, toTime, useNow, workOf, workerName,
} from '../utils/orderWork'
import './OrderTicket.css'

/**
 * One order, shown the same way on every screen (kitchen, bar, waiter, operator, manager, owner,
 * accountant, customer): a ticket with the order's times, details, who is working on it, the
 * items, the payment, the status steps with the buttons that move it on, and the list of its
 * state changes. Pages pass their own buttons as `actions`; nothing here changes an order.
 */

const STAFF_STEPS = [
  { key: 'Open', label: 'New' },
  { key: 'Preparing', label: 'Preparing' },
  { key: 'Ready', label: 'Ready' },
  { key: 'Served', label: 'Served' },
  { key: 'Paid', label: 'Paid' },
]
// The customer's steps (a paid order stays on its last step reached: `order.progress`).
const CUSTOMER_STEPS = [
  { key: 'Open', label: 'Received' },
  { key: 'Preparing', label: 'Preparing' },
  { key: 'Ready', label: 'Ready' },
  { key: 'Served', label: 'Served' },
]

const SOURCES = {
  qr: { pill: 'From QR menu', channel: 'QR menu / app' },
  waiter: { pill: 'From waiter', channel: 'Waiter' },
}

const METHODS = {
  cash: 'Cash',
  card: 'Card',
  pos: 'Card (POS)',
  qr: 'QR payment',
  mobile_money: 'Mobile money',
  momo: 'MoMo',
  mtn_momo: 'MTN MoMo',
  airtel_money: 'Airtel Money',
  bank: 'Bank transfer',
}

const money = (value) => `${Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })} RWF`
const orderNo = (n) => String(n ?? '').padStart(3, '0')
const lineTotal = (item) => Number(item.lineTotal || (Number(item.price) || 0) * (Number(item.quantity) || 0) || 0)
const hasPrice = (item) => item.lineTotal != null || item.price != null

/** { time: '14:43', date: '' } — date only when it is not today. */
function clockParts(value) {
  const time = toTime(value)
  if (time == null) return { time: '—', date: '' }
  const d = new Date(time)
  return {
    time: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    date: new Date().toDateString() === d.toDateString() ? '' : d.toLocaleDateString([], { day: '2-digit', month: 'short' }),
  }
}
const clock = (value) => {
  const { time, date } = clockParts(value)
  return date ? `${date}, ${time}` : time
}

const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?'

function stationText(station) {
  const s = String(station || '').toLowerCase()
  if (s === 'both') return 'Kitchen + Bar'
  if (s === 'kitchen') return 'Kitchen'
  if (s === 'bar') return 'Bar'
  return ''
}

function methodText(method, t) {
  if (!method) return ''
  const key = String(method).toLowerCase()
  return t(METHODS[key] || key.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()))
}

function paymentBadge(order) {
  const status = order.status
  const state = order.paymentState
  if (status === 'Cancelled') return { label: 'Cancelled', tone: 'red' }
  if (status === 'Paid' && (state === 'awaiting_waiter' || state === 'cash_pending')) return { label: 'Paid — awaiting confirmation', tone: 'amber' }
  if (status === 'Paid') return { label: 'Paid', tone: 'green' }
  if (state === 'cash_pending') return { label: 'Cash pending', tone: 'amber' }
  if (state === 'provider_pending') return { label: 'Payment in progress', tone: 'amber' }
  return { label: 'Unpaid', tone: 'grey' }
}

/** Is the order still moving (live timers) or done? */
function isActive(order, station) {
  const status = order.status
  if (status === 'Cancelled') return false
  if (status !== 'Paid') return true
  if (['awaiting_waiter', 'cash_pending'].includes(order.paymentState)) return true
  // On a kitchen / bar screen a paid order is still waiting to be picked up.
  return Boolean(station) && !workOf(order).some((w) => w.stage === 'serving')
}

/** The status steps: reached or not, when, and how long the order stayed there. */
function buildSteps(order, now, active, customer) {
  const defs = customer ? CUSTOMER_STEPS : STAFF_STEPS
  const status = order.status
  if (customer) {
    const progress = order.progress || status
    const current = progress === 'Paid' ? defs.length - 1 : Math.max(0, defs.findIndex((s) => s.key === progress))
    return {
      current,
      steps: defs.map((step, i) => ({ ...step, reached: i <= current, at: i === 0 ? order.arrivedAt || order.createdAt : null })),
    }
  }
  const times = stepTimes(order)
  const work = workOf(order)
  const hasWork = work.length > 0
  const statusIdx = defs.findIndex((s) => s.key === status)
  const steps = defs.map((step, i) => {
    let reached = Boolean(times[step.key]) || i <= statusIdx
    // A paid order may have skipped steps (paid before it was served): the work log says.
    if (status === 'Paid' && hasWork && step.key !== 'Paid' && step.key !== 'Open') reached = Boolean(times[step.key])
    return { ...step, reached, at: reached ? times[step.key] : null }
  })
  // Served means it was ready and prepared before (Paid can come first, so it does not count).
  for (let i = steps.length - 2; i > 0; i -= 1) {
    if (steps[i + 1].key !== 'Paid' && steps[i + 1].reached) steps[i].reached = true
  }
  steps.forEach((step, i) => {
    if (!step.reached || !step.at) return
    const next = steps.slice(i + 1).find((s) => s.reached && s.at)
    if (next) step.took = toTime(next.at) - toTime(step.at)
    else if (i === statusIdx && active) step.took = now - toTime(step.at)
  })
  return { current: statusIdx, steps }
}

/** Every state change, oldest first: when, what, and who (from the work log). */
function stateChanges(order, t, channel) {
  const work = workOf(order)
  const events = []
  const add = (at, text) => { if (toTime(at) != null) events.push({ at, text }) }
  const taken = work.find((w) => w.stage === 'taken')
  add(order.arrivedAt, taken
    ? `${t('New')} — ${t('taken by')} ${workerName(taken, t)}`
    : `${t('New')} — ${t('received from')} ${t(channel)}`)
  for (const w of work) {
    const who = workerName(w, t)
    if (w.stage === 'assigned') add(w.startedAt, `${t('Given to table waiter')} ${who}`)
    if (w.stage === 'preparing') {
      const place = t(STATION_LABELS[w.station] || w.station || '')
      add(w.startedAt, `${t('Preparing')} — ${place}, ${t('by')} ${who}`)
      if (w.endedAt) add(w.endedAt, `${t('Ready')} — ${place}, ${t('by')} ${who}`)
    }
    if (w.stage === 'serving' && w.endedAt) add(w.endedAt, `${t('Served')} — ${t('delivered by')} ${who}`)
    if (w.stage === 'payment') {
      const instant = w.endedAt && toTime(w.endedAt) === toTime(w.startedAt)
      if (instant) add(w.startedAt, `${t('Paid')} — ${t('received by')} ${who}`)
      else {
        add(w.startedAt, t('Paid'))
        if (w.endedAt) add(w.endedAt, `${t('Payment confirmed by')} ${who}`)
      }
    }
  }
  // Steps the work log does not cover (older orders, operator changes): the status time.
  const times = stepTimes(order)
  const status = order.status
  const has = (stage, ended = false) => work.some((w) => w.stage === stage && (!ended || w.endedAt))
  if (status === 'Preparing' && !has('preparing')) add(times.Preparing, t('Preparing'))
  if (status === 'Ready' && !has('preparing', true)) add(times.Ready, t('Ready'))
  if (status === 'Served' && !has('serving')) add(times.Served, t('Served'))
  if (status === 'Paid' && !has('payment')) add(times.Paid, t('Paid'))
  if (status === 'Cancelled') add(times.Cancelled, t('Cancelled'))
  return events.sort((a, b) => toTime(a.at) - toTime(b.at))
}

/** Who is on the order right now (open work), else everyone who worked on it. */
function people(order, t) {
  const work = workOf(order).filter((w) => w.userName)
  const open = work.filter((w) => !w.endedAt && ['preparing', 'serving', 'payment'].includes(w.stage))
  const list = open.length ? open : work.filter((w) => w.stage !== 'assigned')
  const seen = new Map()
  for (const w of list) {
    const what = w.stage === 'preparing' ? t(STATION_LABELS[w.station] || 'Preparing')
      : w.stage === 'serving' ? t('Delivery')
        : w.stage === 'payment' ? t('Payment')
          : w.stage === 'taken' ? t('Took the order') : ''
    const key = w.userName
    if (!seen.has(key)) seen.set(key, { name: w.userName, roles: [] })
    if (what && !seen.get(key).roles.includes(what)) seen.get(key).roles.push(what)
  }
  return { working: open.length > 0, list: [...seen.values()] }
}

export function TicketButton({ tone = 'primary', className = '', ...props }) {
  return <button type="button" className={`ot-btn ot-btn-${tone} ${className}`.trim()} {...props} />
}

export function TicketNote({ tone = 'info', children }) {
  return <div className={`ot-note ot-note-${tone}`}>{children}</div>
}

export default function OrderTicket({
  order,
  now: nowProp,
  station = null,
  detailed = false,
  variant = 'staff',
  showImage = false,
  showBranch = false,
  tags = null,
  details = [],
  actions = null,
  note = null,
  children = null,
  footer,
  className = '',
}) {
  const { t } = usePreferences()
  // Pages with many tickets pass one shared `now`; a lone ticket keeps its own clock.
  const ownNow = useNow(nowProp == null ? 1000 : 3600000)
  const now = nowProp ?? ownNow
  if (!order) return null

  const customer = variant === 'customer'
  const status = order.status || 'Open'
  const colors = orderStatusColors(customer ? (order.progress || status) : status)
  const shownStatus = customer ? (order.progress || status) : status
  const statusLabel = t(customer && shownStatus === 'Open' ? 'Received' : (colors.label || status))
  const source = SOURCES[String(order.source || '').toLowerCase()] || { pill: 'From BarFlow', channel: order.source ? String(order.source) : 'BarFlow' }
  const active = isActive(order, station)
  const arrived = order.arrivedAt || order.createdAt
  // When it entered its status: only a New order may fall back to when it arrived.
  const since = customer ? null : (stepTimes(order)[status] || order.statusSince || (status === 'Open' ? arrived : null))
  const arrivedMs = toTime(arrived)
  const sinceMs = toTime(since)
  const items = Array.isArray(order.items) ? order.items : []
  const priced = items.length > 0 && items.every(hasPrice)
  const subtotal = Number(order.subtotal) || (priced ? items.reduce((sum, item) => sum + lineTotal(item), 0) : Number(order.total) || 0)
  const tax = Number(order.tax) || 0
  const pay = paymentBadge(order)
  const method = methodText(order.paymentMethod, t)
  const { current, steps } = buildSteps(order, now, active, customer)
  const changes = customer ? [] : stateChanges(order, t, source.channel)
  const crew = customer ? { working: false, list: [] } : people(order, t)
  const waiterLine = orderWaiterText(order, t)
  const stationName = stationText(order.station)
  const tableValue = order.tableNumber != null && order.tableNumber !== '' ? String(order.tableNumber) : t(getOrderLocation(order))
  const customerName = (() => {
    const name = String(order.customerName || order.customer || '').trim()
    if (!name || /^table\s*\d+$/i.test(name) || name === tableValue || /^walk[ -]?in/i.test(name) || /^waiter:/i.test(name)) return ''
    return name
  })()
  const tint = orderCardStyle(customer ? (order.progress || status) : status).backgroundColor

  const detailRows = [
    { label: t('Table'), value: tableValue },
    customerName && { label: t('Customer'), value: customerName },
    order.customerPhone && !customer && { label: t('Phone'), value: order.customerPhone },
    !customer && { label: t('Channel'), value: t(source.channel) },
    order.waiterName && { label: customer ? t('Your waiter') : t('Waiter'), value: order.waiterName },
    !customer && { label: t('Sent to'), value: stationName ? t(stationName) : t('Not sent yet') },
    !customer && order.orderType && { label: t('Type'), value: t(String(order.orderType).replace(/_/g, ' ')) },
    showBranch && order.branchName && { label: t('Branch'), value: order.branchName },
    ...details,
  ].filter(Boolean)

  let defaultFooter = ''
  if (!customer) {
    const s = String(order.station || '').toLowerCase()
    defaultFooter = s === 'both' ? t('Sent automatically from BarFlow to the kitchen and bar screens')
      : s === 'kitchen' ? t('Sent automatically from BarFlow to the kitchen screen')
        : s === 'bar' ? t('Sent automatically from BarFlow to the bar screen')
          : t('Not sent to the kitchen or bar yet')
  }
  const footerText = footer === false ? '' : (footer ?? defaultFooter)

  return (
    <article
      className={`order-ticket${customer ? ' is-customer' : ''}${active ? '' : ' is-finished'} ${className}`.trim()}
      data-status={String(status).toLowerCase()}
      style={{ '--ot-status': colors.solid, '--ot-status-text': colors.text, '--ot-status-tint': tint }}
    >
      <header className="ot-head">
        <div className="ot-head-row">
          <span className="ot-brand">BarFlow</span>
          {!customer && <span className="ot-source">{t(source.pill)}</span>}
        </div>
        <div className="ot-head-row">
          <h3 className="ot-number">{t('Order')} #{orderNo(order.orderNumber)}</h3>
          <span className="ot-status"><span className="ot-status-dot" aria-hidden="true" />{statusLabel}</span>
        </div>
        <div className="ot-table">
          <span className="ot-table-name">{orderTableText(order, t)}</span>
          {waiterLine && <span className="ot-table-waiter">{waiterLine}</span>}
        </div>
      </header>

      <section className="ot-section">
        <h4 className="ot-title">{t('Time')}</h4>
        <div className="ot-time-grid">
          <div className="ot-time-tile">
            <span className="ot-time-label">{customer ? t('Ordered at') : t('Arrived at')}{clockParts(arrived).date ? ` · ${clockParts(arrived).date}` : ''}</span>
            <strong className="ot-time-big">{clockParts(arrived).time}</strong>
            {arrivedMs != null && (
              <span className="ot-time-sub">
                {active
                  ? <>{t('Total wait')} <b>{formatTimer(now - arrivedMs)}</b></>
                  : sinceMs != null && <>{t('Total time')} <b>{formatTimer(sinceMs - arrivedMs)}</b></>}
              </span>
            )}
          </div>
          <div className="ot-time-tile is-state">
            {customer ? (
              <>
                <span className="ot-time-label">{t('Now')}</span>
                <strong className="ot-time-big is-word">{statusLabel}</strong>
                <span className="ot-time-sub">{t('your order')}</span>
              </>
            ) : active ? (
              <>
                <span className="ot-time-label">{t('In')} “{statusLabel}” {t('since')} <b>{clock(since)}</b></span>
                <strong className="ot-time-big">{sinceMs != null ? formatTimer(now - sinceMs) : '—'}</strong>
                <span className="ot-time-sub">{t('time in this state')}</span>
              </>
            ) : (
              <>
                <span className="ot-time-label">“{statusLabel}” {t('at')}{clockParts(since).date ? ` · ${clockParts(since).date}` : ''}</span>
                <strong className="ot-time-big">{clockParts(since).time}</strong>
                <span className="ot-time-sub">{status === 'Cancelled' ? t('order cancelled') : t('order finished')}</span>
              </>
            )}
          </div>
        </div>
      </section>

      <section className="ot-section">
        <h4 className="ot-title">{t('Order details')}</h4>
        <dl className="ot-details">
          {detailRows.map((row, i) => (
            <React.Fragment key={`${row.label}-${i}`}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </React.Fragment>
          ))}
        </dl>
        {tags && <div className="ot-tags">{tags}</div>}
      </section>

      {!customer && (crew.list.length > 0 || workOf(order).length > 0 || active) && (
        <section className="ot-section">
          <h4 className="ot-title">{crew.working || crew.list.length === 0 ? t('Working on it') : t('Worked on it')}</h4>
          {crew.list.length > 0 ? (
            <ul className="ot-crew">
              {crew.list.map((person) => (
                <li key={person.name}>
                  <span className="ot-avatar" aria-hidden="true">{initials(person.name)}</span>
                  <span className="ot-crew-name">{person.name}</span>
                  {person.roles.length > 0 && <span className="ot-crew-role">{person.roles.join(' · ')}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="ot-muted">{t('No one has started on it yet.')}</p>
          )}
          <OrderWorkInfo order={order} now={now} station={station} detailed={detailed} />
        </section>
      )}

      <section className="ot-section">
        <h4 className="ot-title">{t('Items')}</h4>
        {items.length === 0 ? (
          <p className="ot-muted">{t('No items on this order.')}</p>
        ) : (
          <ul className="ot-items">
            {items.map((item, idx) => (
              <li key={`${item.productId || item.name}-${idx}`} className="ot-item">
                {showImage && (
                  <span className="ot-item-img">{item.imageUrl ? <img src={item.imageUrl} alt="" /> : null}</span>
                )}
                <span className="ot-item-qty">{item.quantity}×</span>
                <span className="ot-item-main">
                  <span className="ot-item-name">{item.name}</span>
                  {(item.category || (Number(item.quantity) > 1 && Number(item.price) > 0)) && (
                    <span className="ot-item-meta">
                      {item.category && <span className="ot-item-cat">{item.category}</span>}
                      {Number(item.quantity) > 1 && Number(item.price) > 0 && <span>{money(item.price)} {t('each')}</span>}
                    </span>
                  )}
                  {(item.note || item.notes) && <span className="ot-item-note">{t('Note:')} {item.note || item.notes}</span>}
                </span>
                {hasPrice(item) && <span className="ot-item-price">{money(lineTotal(item))}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="ot-section">
        <h4 className="ot-title">{t('Payment')}</h4>
        <div className="ot-pay-row"><span>{t('Subtotal')}</span><span className="ot-mono">{money(subtotal)}</span></div>
        {tax > 0 && <div className="ot-pay-row"><span>{t('VAT (included)')}</span><span className="ot-mono">{money(tax)}</span></div>}
        <div className="ot-total"><span>{t('TOTAL')}</span><span className="ot-mono">{money(order.total)}</span></div>
        {(!customer || status === 'Paid' || method) && (
          <div className="ot-pay-row ot-method">
            <span>{t('Method')}</span>
            <span className="ot-method-value">
              {(method || !customer) && <b>{method || '—'}</b>}
              {!customer && <span className={`ot-badge ot-badge-${pay.tone}`}>{t(pay.label)}</span>}
              {customer && status === 'Paid' && <span className="ot-badge ot-badge-green">{t('Paid')}</span>}
            </span>
          </div>
        )}
      </section>

      <section className="ot-section ot-status-section">
        <h4 className="ot-title">{t('Status')}</h4>
        <ol className="ot-steps" aria-label={t('Order progress')}>
          {steps.map((step, i) => {
            const isCurrent = i === current && status !== 'Cancelled'
            const done = step.reached && !(isCurrent && active)
            const cls = `ot-step${step.reached ? ' is-reached' : ''}${done ? ' is-done' : ''}${isCurrent && active ? ' is-current' : ''}`
            return (
              <li key={step.key} className={cls}>
                <span className="ot-step-dot" aria-hidden="true" />
                <span className="ot-step-label">{t(step.label)}</span>
                {!customer && <span className="ot-step-time">{step.at ? clockParts(step.at).time : '—'}</span>}
                {!customer && step.took != null && <span className="ot-step-took">{formatTimer(step.took)}</span>}
              </li>
            )
          })}
        </ol>
        {status === 'Cancelled' && <TicketNote tone="danger">{t('This order was cancelled')}{since ? ` · ${clock(since)}` : ''}</TicketNote>}

        {actions && <div className="ot-actions">{actions}</div>}
        {note}

        {changes.length > 0 && (
          <ul className="ot-log" aria-label={t('State changes')}>
            {changes.map((change, i) => (
              <li key={`${change.at}-${i}`}>
                <time dateTime={change.at}>{clock(change.at)}</time> · {change.text}
              </li>
            ))}
          </ul>
        )}
        {children}
        {!customer && <OrderHistory orderId={order.id} />}
      </section>

      {footerText && <footer className="ot-foot">{footerText}</footer>}
    </article>
  )
}

/** A ticket over the page (order lists shown as tables open their orders in it). */
export function OrderTicketModal({ order, onClose, ...ticketProps }) {
  const { t } = usePreferences()
  useEffect(() => {
    if (!order) return undefined
    const onKey = (event) => { if (event.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [order, onClose])
  if (!order) return null
  return (
    <div className="ot-modal" role="dialog" aria-modal="true" aria-label={`${t('Order')} #${orderNo(order.orderNumber)}`} onClick={onClose}>
      <div className="ot-modal-body" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="ot-modal-close" onClick={onClose} aria-label={t('Close')} title={t('Close')}>
          <X size={20} aria-hidden="true" />
        </button>
        <OrderTicket order={order} {...ticketProps} />
      </div>
    </div>
  )
}
