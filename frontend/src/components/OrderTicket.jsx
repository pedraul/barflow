import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, ChevronUp, PackagePlus, Undo2, X } from 'lucide-react'
import { usePreferences } from '../context/PreferencesContext'
import { useAuth } from '../context/AuthContext'
import * as api from '../api/endpoints'
import { apiBaseURL } from '../api/axios'
import { orderCardStyle, orderStatusColors } from '../utils/orderStatus'
import { getOrderLocation } from '../utils/orderDisplay'
import OrderHistory from './OrderHistory'
import LiveTimer from './LiveTimer'
import AddItemsToOrderModal from './AddItemsToOrderModal'
import OrderRestockModal from './OrderRestockModal'
import {
  STATION_LABELS, formatTimer, orderStations, readyAt, stationState, stationWork, stepTimes, toTime,
  useNow, workDuration, workOf, workerName,
} from '../utils/orderWork'
import './OrderTicket.css'

/**
 * One order, shown the same way on every screen (kitchen, bar, waiter, operator, manager, owner,
 * accountant, customer). Top to bottom: table and status; time in the current status; items;
 * total and payment; who is working on it; the status steps; the screen's buttons; the
 * changes made to it and who made them.
 *
 * Give `onChanged` (reload the list) to let staff change the order from the ticket: the status
 * steps become radio buttons (each role only gets the moves it may make), and staff who take
 * orders can add or return items until the order is ready. Without it the ticket is view-only.
 * `station` ('kitchen' | 'bar'): the station screen showing it (its moves go through that
 * station). `onPay(order)`: what choosing Paid does on this screen (default: cash or card).
 */

const FLOW = ['Open', 'Preparing', 'Ready', 'Served', 'Paid']
const STEP_LABELS = { Open: 'New', Preparing: 'Preparing', Ready: 'Ready', Served: 'Served', Paid: 'Paid' }
const CUSTOMER_FLOW = ['Open', 'Preparing', 'Ready', 'Served']
const CUSTOMER_LABELS = { ...STEP_LABELS, Open: 'Received' }

const SOURCES = { qr: 'QR menu', waiter: 'Waiter' }
const METHODS = {
  cash: 'Cash', card: 'Card', pos: 'Card (POS)', qr: 'QR payment', mobile_money: 'Mobile money',
  momo: 'MoMo', mtn_momo: 'MTN MoMo', airtel_money: 'Airtel Money', bank: 'Bank transfer',
}
// Roles that take orders: they may add or return items, and change the status.
const MANAGERS = ['owner', 'manager', 'operator']
const ITEM_EDITORS = [...MANAGERS, 'waiter']
const EDITABLE_ITEMS = ['Open', 'Preparing']

const money = (value) => `${Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })} RWF`
const orderNo = (n) => String(n ?? '').padStart(3, '0')
const lineTotal = (item) => Number(item.lineTotal || (Number(item.price) || 0) * (Number(item.quantity) || 0) || 0)
const hasPrice = (item) => item.lineTotal != null || item.price != null
const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?'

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

function stationText(station) {
  const s = String(station || '').toLowerCase()
  return s === 'both' ? 'Kitchen + Bar' : s === 'kitchen' ? 'Kitchen' : s === 'bar' ? 'Bar' : ''
}

function methodText(method, t) {
  if (!method) return ''
  const key = String(method).toLowerCase()
  return t(METHODS[key] || key.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()))
}

/** Paid: the status, or a received payment (an order can be paid before it is prepared or served). */
const isPaidOrder = (order) => order?.status === 'Paid' || order?.paid === true

/**
 * The picture of an order item: the address the server sent (imageUrl), or the short reference
 * of a stored picture ('stored:<product id>:<fingerprint>') turned into its address.
 */
function itemPicture(item) {
  const url = String(item?.imageUrl || '').trim()
  if (url) return url
  const raw = String(item?.image || '').trim()
  const stored = /^stored:([0-9a-f-]{36}):([0-9a-f]+)$/i.exec(raw)
  if (stored) return `${apiBaseURL}/products/${stored[1]}/image?v=${stored[2]}`
  return /^(https?:\/\/|data:image\/)/i.test(raw) ? raw : ''
}

function paymentBadge(order) {
  const { status, paymentState: state } = order
  if (status === 'Cancelled') return { label: 'Cancelled', tone: 'red' }
  if (isPaidOrder(order) && ['awaiting_waiter', 'cash_pending'].includes(state)) return { label: 'Paid — awaiting confirmation', tone: 'amber' }
  if (isPaidOrder(order)) return { label: 'Paid', tone: 'green' }
  if (state === 'cash_pending') return { label: 'Cash pending', tone: 'amber' }
  if (state === 'provider_pending') return { label: 'Payment in progress', tone: 'amber' }
  return { label: 'Unpaid', tone: 'grey' }
}

/** Is the order still moving (live timers), or done? */
function isActive(order, station) {
  if (order.status === 'Cancelled') return false
  if (order.status !== 'Paid') return true
  if (['awaiting_waiter', 'cash_pending'].includes(order.paymentState)) return true
  // On a kitchen / bar screen a paid order is still waiting to be picked up.
  return Boolean(station) && !workOf(order).some((w) => w.stage === 'serving')
}

/** The steps: reached or not, and when. A paid order may have skipped some (paid first). */
function buildSteps(order, customer) {
  if (customer) {
    const progress = order.progress || order.status
    const current = progress === 'Paid' ? CUSTOMER_FLOW.length - 1 : Math.max(0, CUSTOMER_FLOW.indexOf(progress))
    return { current, steps: CUSTOMER_FLOW.map((key, i) => ({ key, reached: i <= current, at: null })) }
  }
  const status = order.status
  const times = stepTimes(order)
  const hasWork = workOf(order).length > 0
  const current = FLOW.indexOf(status)
  const steps = FLOW.map((key, i) => {
    let reached = Boolean(times[key]) || i <= current
    if (status === 'Paid' && hasWork && key !== 'Paid' && key !== 'Open') reached = Boolean(times[key])
    // Paid first (then prepared and served): the Paid step is reached whatever the step now.
    if (key === 'Paid' && isPaidOrder(order)) reached = true
    return { key, reached, at: reached ? times[key] : null }
  })
  // Served means it was prepared and ready before (Paid can come first, so it does not count).
  for (let i = steps.length - 2; i > 0; i -= 1) {
    if (steps[i + 1].key !== 'Paid' && steps[i + 1].reached) steps[i].reached = true
  }
  return { current, steps }
}

/**
 * How long the order stayed in each step (ms): until the next thing that happened to it. The
 * step it is in now counts live while the order is still moving.
 */
function stepDurations(order, steps, current, { active, sinceMs, now }) {
  const marks = Object.values(stepTimes(order)).map(toTime).filter((v) => v != null)
  return steps.map((step, i) => {
    if (i === current && order.status !== 'Cancelled' && active && sinceMs != null) return { ...step, live: true, liveFrom: sinceMs }
    const at = toTime(step.at)
    if (at == null) return step
    const later = marks.filter((m) => m > at)
    return later.length ? { ...step, spent: Math.min(...later) - at } : step
  })
}

/** Every change, oldest first: when, what, and who (from the work log). */
function stateChanges(order, t, channel) {
  const work = workOf(order)
  const events = []
  const add = (at, text) => { if (toTime(at) != null) events.push({ at, text }) }
  const taken = work.find((w) => w.stage === 'taken')
  add(order.arrivedAt, taken ? `${t('New')} — ${t('taken by')} ${workerName(taken, t)}` : `${t('New')} — ${t('received from')} ${t(channel)}`)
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
      if (w.endedAt && toTime(w.endedAt) === toTime(w.startedAt)) add(w.startedAt, `${t('Paid')} — ${t('received by')} ${who}`)
      else {
        add(w.startedAt, t('Paid'))
        if (w.endedAt) add(w.endedAt, `${t('Payment confirmed by')} ${who}`)
      }
    }
  }
  const times = stepTimes(order)
  const has = (stage, ended = false) => work.some((w) => w.stage === stage && (!ended || w.endedAt))
  const status = order.status
  if (status === 'Preparing' && !has('preparing')) add(times.Preparing, t('Preparing'))
  if (status === 'Ready' && !has('preparing', true)) add(times.Ready, t('Ready'))
  if (status === 'Served' && !has('serving')) add(times.Served, t('Served'))
  if (status === 'Paid' && !has('payment')) add(times.Paid, t('Paid'))
  if (status === 'Cancelled') add(times.Cancelled, t('Cancelled'))
  return events.sort((a, b) => toTime(a.at) - toTime(b.at))
}

/**
 * Who is on the order and what they did, one line each, plus the notes about what it is
 * waiting for (pickup, payment). Covers what the order's work log records.
 */
function crewAndNotes(order, now, t, station, customer) {
  const rows = []
  const notes = []
  if (customer) return { rows, notes }
  const work = workOf(order)
  const status = order.status
  const arrived = toTime(order.arrivedAt)
  for (const w of work) {
    if (w.stage === 'taken') rows.push({ key: `t-${w.id || w.startedAt}`, kind: 'waiter', name: workerName(w, t), text: t('Took the order'), right: clock(w.startedAt) })
    if (w.stage === 'assigned') rows.push({ key: `a-${w.id || w.startedAt}`, kind: 'waiter', name: workerName(w, t), text: t('Table waiter'), right: '' })
  }
  if (status !== 'Cancelled') {
    for (const s of orderStations(order)) {
      const label = t(STATION_LABELS[s])
      const state = stationState(order, s)
      const entry = stationWork(order, s)
      const mine = station === s
      if (state === 'preparing') {
        rows.push(entry
          ? { key: `p-${s}`, kind: s, name: workerName(entry, t), text: `${label} · ${t('preparing')}`, right: <LiveTimer from={entry.startedAt} />, tone: 'active', mine }
          : { key: `p-${s}`, kind: s, name: label, anon: true, text: t('preparing'), right: '', tone: 'active', mine })
      } else if (state === 'done' && entry) {
        rows.push({ key: `p-${s}`, kind: s, name: workerName(entry, t), text: `${label} · ${t('ready in')} ${formatTimer(workDuration(entry, now))}`, right: clock(entry.endedAt), tone: 'done', mine })
      } else if (state === 'new' && ['Open', 'Preparing'].includes(status)) {
        rows.push({ key: `p-${s}`, kind: s, name: label, anon: true, text: t('not started'), right: arrived != null ? <>{t('waiting')} <LiveTimer from={arrived} /></> : '', tone: 'wait', mine })
      }
    }
  }
  for (const w of work) {
    if (w.stage === 'serving' && w.endedAt) {
      rows.push({ key: `s-${w.id || w.endedAt}`, kind: 'waiter', name: workerName(w, t), text: `${t('Delivered')} · ${t('pickup took')} ${formatTimer(workDuration(w, now))}`, right: clock(w.endedAt), tone: 'done' })
    }
  }
  if (status === 'Ready') {
    const ready = readyAt(order)
    notes.push({ key: 'ready', tone: 'wait', text: ready ? <>{t('Ready since')} {clock(ready)} · {t('waiting for pickup')} <LiveTimer from={ready} /></> : t('Ready — waiting for pickup') })
  }
  const openPayment = work.filter((w) => w.stage === 'payment' && !w.endedAt).pop() || null
  const payer = openPayment?.userName || order.waiterName || t('the waiter')
  if (order.paymentState === 'cash_pending') {
    notes.push({ key: 'pay', tone: 'wait', text: order.waiterConfirms === false
      ? t('Cash payment waiting to be confirmed')
      : <>{t('Cash payment waiting for')} {payer} {t('to collect it and scan the table')}{openPayment ? <> · <LiveTimer from={openPayment.startedAt} /></> : null}</> })
  } else if (order.paymentState === 'provider_pending') {
    notes.push({ key: 'pay', tone: 'wait', text: t('Mobile money payment in progress') })
  } else if (order.paymentState === 'awaiting_waiter' || (status === 'Paid' && openPayment)) {
    notes.push({ key: 'pay', tone: 'wait', text: <>{t('Paid — waiting for')} {payer} {t('to scan the table')}{openPayment ? <> · <LiveTimer from={openPayment.startedAt} /></> : null}</> })
  }
  for (const w of work) {
    if (w.stage === 'payment' && w.endedAt) {
      const instant = toTime(w.endedAt) === toTime(w.startedAt)
      rows.push({ key: `m-${w.id || w.endedAt}`, kind: 'pay', name: workerName(w, t), text: instant ? t('Received the payment') : t('Confirmed the payment'), right: clock(w.endedAt), tone: 'done' })
    }
  }
  if (!work.some((w) => w.stage === 'payment' && w.endedAt) && order.paymentState === 'confirmed' && order.paymentConfirmedBy) {
    rows.push({ key: 'm-confirmed', kind: 'pay', name: order.paymentConfirmedBy, text: t('Confirmed the payment'), right: order.paymentConfirmedAt ? clock(order.paymentConfirmedAt) : '', tone: 'done' })
  }
  return { rows, notes }
}

/**
 * Which steps this person may move the order to from here. A paid order still moves through the
 * other steps (it may be paid before it is prepared); it is never paid twice. Once a paid order
 * is served the server marks it Paid again (done).
 */
function allowedMoves(order, role, station) {
  const status = order.status
  const paid = isPaidOrder(order)
  const moves = new Set()
  if (!FLOW.includes(status)) return moves
  if (MANAGERS.includes(role)) FLOW.forEach((s) => s !== status && !(s === 'Paid' && paid) && moves.add(s))
  else if (role === 'waiter') {
    if (status === 'Ready') moves.add('Served')
    if (status === 'Served') { moves.add('Ready'); if (!paid) moves.add('Paid') }
  } else if (['kitchen', 'bar'].includes(role) && station && ['Open', 'Preparing', 'Ready', 'Paid'].includes(status)) {
    // Their own part, relative to where their station is (an order may go to both).
    ;['Open', 'Preparing', 'Ready'].forEach((s) => moves.add(s))
  }
  return moves
}

export function TicketButton({ tone = 'primary', className = '', ...props }) {
  return <button type="button" className={`ot-btn ot-btn-${tone} ${className}`.trim()} {...props} />
}

export function TicketNote({ tone = 'info', children }) {
  return <div className={`ot-note ot-note-${tone}`}>{children}</div>
}

export default function OrderTicket({
  order,
  now: _now, // no longer needed: running times update themselves (LiveTimer)
  station = null,
  detailed = false,
  variant = 'staff',
  showImage = false, // kept for callers: pictures are shown on every ticket now
  showBranch = false,
  tags = null,
  details = [],
  actions = null,
  note = null,
  children = null,
  footer,
  className = '',
  onChanged,
  onPay,
  branchId,
}) {
  const { t } = usePreferences()
  const { user } = useAuth()
  // Running times are <LiveTimer>s that update themselves; the ticket is drawn again only when
  // the order changes (pages no longer pass a ticking `now`). Finished times use this moment.
  const now = Date.now()
  // Paid needs one more tap (cash or card) unless the screen handles paying itself.
  const [choosingPay, setChoosingPay] = useState(false)
  // The step just tapped, shown at once while the change is saved.
  const [moving, setMoving] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const [showAllChanges, setShowAllChanges] = useState(false)
  const [itemsModal, setItemsModal] = useState(null)

  useEffect(() => {
    if (!message || message.tone === 'error') return undefined
    const id = window.setTimeout(() => setMessage(null), 2500)
    return () => window.clearTimeout(id)
  }, [message])

  if (!order) return null

  const customer = variant === 'customer'
  const role = String(user?.role || '').toLowerCase()
  const status = order.status || 'Open'
  const shownStatus = customer ? (order.progress || status) : status
  const colors = orderStatusColors(shownStatus)
  const statusLabel = t(customer && shownStatus === 'Open' ? 'Received' : (colors.label || status))
  const channel = SOURCES[String(order.source || '').toLowerCase()] || (order.source ? String(order.source) : 'BarFlow')
  const active = isActive(order, station)
  const arrived = order.arrivedAt || order.createdAt
  // When it last entered its current state: a move back (e.g. Ready → New) restarts the clock.
  const since = customer ? null : (() => {
    const reached = stepTimes(order)[status]
    const last = order.statusSince
    if (reached && last) return toTime(last) > toTime(reached) ? last : reached
    return reached || last || (status === 'Open' ? arrived : null)
  })()
  const arrivedMs = toTime(arrived)
  const sinceMs = toTime(since)
  const items = Array.isArray(order.items) ? order.items : []
  const priced = items.length > 0 && items.every(hasPrice)
  const subtotal = Number(order.subtotal) || (priced ? items.reduce((sum, item) => sum + lineTotal(item), 0) : Number(order.total) || 0)
  const tax = Number(order.tax) || 0
  const pay = paymentBadge(order)
  const method = methodText(order.paymentMethod, t)
  const built = buildSteps(order, customer)
  const current = built.current
  const steps = customer ? built.steps : stepDurations(order, built.steps, current, { active, sinceMs, now })
  const changes = customer ? [] : stateChanges(order, t, channel === 'QR menu' ? 'QR menu / app' : channel)
  const { rows: crew, notes } = crewAndNotes(order, now, t, station, customer)
  const manageable = !customer && typeof onChanged === 'function'
  const moves = manageable ? allowedMoves(order, role, station) : new Set()
  const canEditItems = manageable && ITEM_EDITORS.includes(role) && EDITABLE_ITEMS.includes(status)
  const customerName = (() => {
    const name = String(order.customerName || order.customer || '').trim()
    const tableNo = order.tableNumber != null ? String(order.tableNumber) : ''
    if (!name || /^table\s*\d+$/i.test(name) || name === tableNo || /^walk[ -]?in/i.test(name) || /^waiter:/i.test(name)) return ''
    return name
  })()
  const tableLabel = order.tableNumber != null && order.tableNumber !== ''
    ? `${t('Table')} ${order.tableNumber}`
    : t(getOrderLocation(order))

  // Header line under the table: number · channel · waiter · customer.
  const meta = [
    `#${orderNo(order.orderNumber)}`,
    // A waiter's order names the waiter right after; a QR order says it came from the menu.
    !customer && !(channel === 'Waiter' && order.waiterName) && t(channel),
    order.waiterName && `${customer ? t('Your waiter') : t('Waiter')} ${order.waiterName}`,
    customerName,
  ].filter(Boolean)

  // Where it was sent is in the footer; it is listed here only when the footer says something else.
  const detailRows = [
    !customer && footer !== undefined && { label: t('Sent to'), value: stationText(order.station) ? t(stationText(order.station)) : t('Not sent yet') },
    order.customerPhone && !customer && { label: t('Phone'), value: order.customerPhone },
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

  // ---- Changing the status from the steps -------------------------------------------------
  const stepName = (key) => t(STEP_LABELS[key])
  // One tap on a step moves the order there: forward, back or skipping steps.
  const pick = (target) => {
    if (busy || !moves.has(target)) return
    setMessage(null)
    if (target === 'Paid') {
      if (onPay) { onPay(order); return }
      setChoosingPay((open) => !open)
      return
    }
    setChoosingPay(false)
    if (['kitchen', 'bar'].includes(role) && station) {
      const at = { new: 0, preparing: 1, done: 2 }[stationState(order, station)]
      if (FLOW.indexOf(target) === at) {
        setMessage({ tone: 'success', text: `${t('Your part is already at')} ${stepName(target)}` })
        return
      }
    }
    run(target)
  }

  const run = async (target, method) => {
    setBusy(true)
    setMoving(target)
    setMessage(null)
    try {
      if (target === 'Paid') {
        await api.markOrderAsPaid(order.id, method)
      } else if (['kitchen', 'bar'].includes(role) && station) {
        let at = { new: 0, preparing: 1, done: 2 }[stationState(order, station)]
        const to = FLOW.indexOf(target)
        while (at < to) {
          await (at === 0 ? api.startPreparing : api.markAsReady)(order.id, branchId, station)
          at += 1
        }
        while (at > to) {
          await api.undoStationStep(order.id, branchId, station)
          at -= 1
        }
      } else {
        await api.changeOrderStatus(order.id, target, branchId)
      }
      setChoosingPay(false)
      setMessage({ tone: 'success', text: `${t('Now')}: ${stepName(target)}` })
      await onChanged?.()
    } catch (err) {
      setMessage({ tone: 'error', text: t(err.response?.data?.error || err.message || 'Could not change the status.') })
    } finally {
      setBusy(false)
      setMoving(null)
    }
  }

  const shownChanges = showAllChanges ? changes : changes.slice(-2)

  return (
    <article
      className={`order-ticket${customer ? ' is-customer' : ''}${active ? '' : ' is-finished'} ${className}`.trim()}
      data-status={String(shownStatus).toLowerCase()}
      style={{ '--ot-status': colors.solid, '--ot-status-text': colors.text, '--ot-status-tint': orderCardStyle(shownStatus).backgroundColor }}
    >
      <header className="ot-head">
        <div className="ot-head-row">
          <h3 className="ot-table">{tableLabel}</h3>
          <span className="ot-status"><span className="ot-status-dot" aria-hidden="true" />{statusLabel}</span>
        </div>
        <p className="ot-meta">
          {meta.map((part, i) => <span key={i}>{part}</span>)}
        </p>
      </header>

      <div className="ot-time">
        {customer ? (
          <div className="ot-time-main">
            <span className="ot-time-label">{t('Now')}</span>
            <strong className="ot-time-big is-word">{statusLabel}</strong>
          </div>
        ) : active ? (
          <div className="ot-time-main">
            <span className="ot-time-label">{t('Time in')} {statusLabel}</span>
            <strong className="ot-time-big">{sinceMs != null ? <LiveTimer from={sinceMs} /> : '—'}</strong>
            <span className="ot-time-sub">{t('since')} {clock(since)}</span>
          </div>
        ) : (
          // Finished: the whole order's time, stopped (hh:mm:ss), and when it ended.
          <div className="ot-time-main">
            <span className="ot-time-label">{t('Total time')}</span>
            <strong className="ot-time-big">{sinceMs != null && arrivedMs != null ? formatTimer(sinceMs - arrivedMs) : '—'}</strong>
          </div>
        )}
        <div className="ot-time-side">
          <span>{customer ? t('Ordered at') : t('Arrived at')} <b>{clock(arrived)}</b></span>
          {arrivedMs != null && active && <span>{t('Total wait')} <b><LiveTimer from={arrivedMs} /></b></span>}
          {!active && !customer && since && <span>{statusLabel} {t('at')} <b>{clock(since)}</b></span>}
        </div>
      </div>

      <section className="ot-section ot-items-section" aria-label={t('Items')}>
        {items.length === 0 ? (
          <p className="ot-muted">{t('No items on this order.')}</p>
        ) : (
          <ul className="ot-items">
            {items.map((item, idx) => (
              <li key={`${item.productId || item.name}-${idx}`} className="ot-item">
                {/* Every order shows its items' pictures (an item without one shows none). */}
                {itemPicture(item) && (
                  <span className="ot-item-img">
                    <img
                      src={itemPicture(item)}
                      alt=""
                      loading="lazy"
                      onError={(event) => { event.currentTarget.parentElement.style.display = 'none' }}
                    />
                  </span>
                )}
                <span className="ot-qty">{item.quantity}×</span>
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
        {canEditItems && (
          <div className="ot-item-actions">
            <button type="button" className="ot-link-btn" onClick={() => setItemsModal('add')}>
              <PackagePlus size={16} aria-hidden="true" /> {t('Add items')}
            </button>
            <button type="button" className="ot-link-btn" onClick={() => setItemsModal('return')}>
              <Undo2 size={16} aria-hidden="true" /> {t('Return items')}
            </button>
          </div>
        )}
      </section>

      <section className="ot-section ot-pay" aria-label={t('Payment')}>
        <div className="ot-total">
          <span className="ot-total-label">{t('Total')}</span>
          <span className="ot-total-value">{money(order.total)}</span>
        </div>
        <div className="ot-pay-line">
          <span className="ot-pay-method">
            {method && <b>{method}</b>}
            {(!customer || status === 'Paid') && <span className={`ot-badge ot-badge-${customer ? 'green' : pay.tone}`}>{t(customer ? 'Paid' : pay.label)}</span>}
          </span>
          {(tax > 0 || (subtotal && subtotal !== Number(order.total))) && (
            <span className="ot-pay-small">
              {subtotal !== Number(order.total) && <>{t('Subtotal')} {money(subtotal)}</>}
              {tax > 0 && <>{subtotal !== Number(order.total) ? ' · ' : ''}{t('VAT (included)')} {money(tax)}</>}
            </span>
          )}
        </div>
        {notes.filter((n) => n.key === 'pay').map((n) => <TicketNote key={n.key} tone="warning">{n.text}</TicketNote>)}
      </section>

      {!customer && (crew.length > 0 || notes.some((n) => n.key !== 'pay') || detailRows.length > 0 || tags) && (
        <section className="ot-section" aria-label={t('Who is working on this order')}>
          {crew.length > 0 && (
            <ul className="ot-crew">
              {crew.map((row) => (
                <li key={row.key} className={`ot-crew-row${row.tone ? ` is-${row.tone}` : ''}${row.mine ? ' is-mine' : ''}`}>
                  <span className={`ot-avatar ot-avatar-${row.kind}${row.anon ? ' is-anon' : ''}`} aria-hidden="true">{row.anon ? '…' : initials(row.name)}</span>
                  <span className="ot-crew-text">
                    <b>{row.name}</b> <span>{row.text}</span>
                  </span>
                  {row.right && <span className="ot-crew-right">{row.right}</span>}
                </li>
              ))}
            </ul>
          )}
          {notes.filter((n) => n.key !== 'pay').map((n) => <TicketNote key={n.key} tone="warning">{n.text}</TicketNote>)}
          {detailRows.length > 0 && (
            <dl className="ot-details">
              {detailRows.map((row, i) => (
                <div key={`${row.label}-${i}`}>
                  <dt>{row.label}</dt>
                  <dd>{row.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {tags && <div className="ot-tags">{tags}</div>}
        </section>
      )}

      {customer && detailRows.length > 0 && (
        <section className="ot-section">
          <dl className="ot-details">
            {detailRows.map((row, i) => (
              <div key={`${row.label}-${i}`}><dt>{row.label}</dt><dd>{row.value}</dd></div>
            ))}
          </dl>
        </section>
      )}

      <section className="ot-section ot-status-section">
        <div className="ot-order-span" style={{ '--ot-end-color': orderStatusColors(status).solid }}>
          <div className="ot-order-point is-start">
            <span>{t('Start')}</span>
            <time>{clock(arrived)}</time>
          </div>
          <span className={`ot-order-track${status === 'Paid' || status === 'Cancelled' ? ' is-complete' : ''}`} aria-hidden="true" />
          <div className="ot-order-point is-end">
            <span>{status === 'Paid' || status === 'Cancelled' ? t('End') : `${t('Current')}: ${statusLabel}`}</span>
            <time>{clock(since || (customer ? order.statusSince || arrived : null))}</time>
          </div>
        </div>
        <fieldset className={`ot-steps${moves.size ? ' is-interactive' : ''}`} disabled={busy}>
          <legend className="ot-title">
            {t('Status')}
            {moves.size > 0 && <span className="ot-hint"> · {t('tap a step to change it')}</span>}
          </legend>
          <div className="ot-steps-row">
            {steps.map((step, i) => {
              // The step just tapped shows as chosen straight away, while it is saved.
              const isCurrent = moving ? step.key === moving : i === current && status !== 'Cancelled'
              const canPick = moves.has(step.key)
              const choosing = choosingPay && step.key === 'Paid'
              const cls = `ot-step${step.reached ? ' is-reached' : ''}${isCurrent ? ' is-current' : ''}${isCurrent && !active && !moving ? ' is-final' : ''}${canPick ? ' can-pick' : ''}${moving === step.key ? ' is-moving' : ''}${choosing ? ' is-choosing' : ''}`
              const label = t((customer ? CUSTOMER_LABELS : STEP_LABELS)[step.key])
              // Under each step: how long the order stayed in it (live for the step it is in now);
              // a finished order's last step shows when it got there.
              const time = step.live ? <LiveTimer from={step.liveFrom} /> : step.spent != null ? formatTimer(step.spent) : (i === current && step.at ? clockParts(step.at).time : '')
              const reachedAt = step.at ? `${label} ${t('at')} ${clock(step.at)}` : ''
              return (
                <label
                  key={step.key}
                  className={cls}
                  style={{ '--step-color': orderStatusColors(step.key).solid }}
                  title={canPick ? `${t('Move to')} ${label}` : reachedAt || undefined}
                >
                  <input
                    type="radio"
                    name={`order-status-${order.id || order.orderId}`}
                    value={step.key}
                    checked={isCurrent}
                    disabled={!canPick && !isCurrent}
                    readOnly={!canPick}
                    onClick={() => canPick && pick(step.key)}
                    onChange={() => {}}
                  />
                  <span className="ot-step-dot" aria-hidden="true">
                    {step.reached && !isCurrent && <Check size={14} strokeWidth={3} />}
                  </span>
                  <span className="ot-step-label">{label}</span>
                  {!customer && <span className={`ot-step-time${step.live && !moving ? ' is-live' : ''}`}>{time}</span>}
                </label>
              )
            })}
          </div>
        </fieldset>
        {status === 'Cancelled' && <TicketNote tone="danger">{t('This order was cancelled')}{since ? ` · ${clock(since)}` : ''}</TicketNote>}

        {choosingPay && (
          <div className="ot-confirm ot-pay-pick" role="group" aria-label={t('How was it paid?')}>
            <p>{t('How was it paid?')}</p>
            <div className="ot-pay-choice">
              {['cash', 'card'].map((m) => (
                <TicketButton key={m} tone="teal"className="ot-btn-sm" onClick={() => run('Paid', m)} disabled={busy}>
                  {t(METHODS[m])}
                </TicketButton>
              ))}
              <TicketButton tone="outline" className="ot-btn-sm ot-pay-cancel" onClick={() => setChoosingPay(false)} disabled={busy} aria-label={t('Cancel')} title={t('Cancel')}>
                <X size={16} aria-hidden="true" />
              </TicketButton>
            </div>
          </div>
        )}
        {message && <TicketNote tone={message.tone === 'error' ? 'danger' : 'success'}>{message.text}</TicketNote>}

        {actions && <div className="ot-actions">{actions}</div>}
        {note}

        {changes.length > 0 && (
          <div className="ot-log">
            <ul aria-label={t('State changes')}>
              {shownChanges.map((change, i) => (
                <li key={`${change.at}-${i}`}><time dateTime={change.at}>{clock(change.at)}</time><span>{change.text}</span></li>
              ))}
            </ul>
            {changes.length > 2 && (
              <button type="button" className="ot-link-btn ot-log-toggle" onClick={() => setShowAllChanges((v) => !v)} aria-expanded={showAllChanges}>
                {showAllChanges ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                {showAllChanges ? t('Show fewer changes') : `${t('All changes')} (${changes.length})`}
              </button>
            )}
          </div>
        )}
        {children}
        {!customer && <OrderHistory orderId={order.id} />}
      </section>

      {footerText && <footer className="ot-foot">{footerText}</footer>}

      {itemsModal && createPortal(
        <div className="ot-portal">
          {itemsModal === 'add' ? (
            <AddItemsToOrderModal order={order} onClose={() => setItemsModal(null)} onSuccess={() => onChanged?.()} />
          ) : (
            <OrderRestockModal order={order} onClose={() => setItemsModal(null)} onSuccess={() => onChanged?.()} />
          )}
        </div>,
        document.body
      )}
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
