import React from 'react'
import { usePreferences } from '../context/PreferencesContext'
import {
  STATION_LABELS, formatClock, formatDuration, lastEntry, orderStations, readyAt, stationState, stationWork,
  toTime, workDuration, workOf, workerName,
} from '../utils/orderWork'

const ACTIVE_STATUSES = ['Open', 'Preparing', 'Ready', 'Served']

/**
 * Who is working on an order and for how long: when it arrived, who is preparing it at the
 * kitchen / bar (live timer), who finished it and how long it took, who delivered it and who
 * confirmed the payment. View only.
 *
 * Pass `now` from a page-level useNow() so every card ticks together. `station` highlights
 * the screen's own station (kitchen or bar display). `detailed` adds who took the order.
 */
export default function OrderWorkInfo({ order, now = Date.now(), station = null, detailed = false, style }) {
  const { t } = usePreferences()
  if (!order) return null
  const status = order.status
  const work = workOf(order)
  const lines = []
  const arrived = toTime(order.arrivedAt)
  const awaitingPayment = status === 'Paid' && ['awaiting_waiter', 'cash_pending'].includes(order.paymentState)
  const inProgress = ACTIVE_STATUSES.includes(status) || awaitingPayment

  if (arrived != null) {
    lines.push({
      key: 'arrived',
      icon: '🕒',
      text: `${t('Arrived')} ${formatClock(order.arrivedAt)}${inProgress ? ` · ${formatDuration(now - arrived)} ${t('ago')}` : ''}`,
    })
  }

  if (detailed) {
    const taken = lastEntry(order, 'taken')
    if (taken) lines.push({ key: 'taken', icon: '📝', text: `${t('Taken by')} ${workerName(taken, t)}` })
    const assigned = lastEntry(order, 'assigned')
    if (assigned) lines.push({ key: 'assigned', icon: '🙋', text: `${t('Table waiter:')} ${workerName(assigned, t)}` })
  }

  if (status !== 'Cancelled') {
    const prepStarted = arrived ?? now
    for (const s of orderStations(order)) {
      const label = t(STATION_LABELS[s])
      const state = stationState(order, s)
      const entry = stationWork(order, s)
      const highlight = station && station === s
      if (state === 'preparing') {
        lines.push({
          key: `prep-${s}`,
          icon: s === 'bar' ? '🍸' : '👨‍🍳',
          tone: 'active',
          highlight,
          text: entry
            ? `${label}: ${workerName(entry, t)} — ${t('preparing for')} ${formatDuration(workDuration(entry, now))} (${t('since')} ${formatClock(entry.startedAt)})`
            : `${label}: ${t('preparing')}`,
        })
      } else if (state === 'done') {
        if (entry) {
          lines.push({
            key: `prep-${s}`,
            icon: '✓',
            tone: 'done',
            highlight,
            text: `${label}: ${workerName(entry, t)} — ${t('prepared in')} ${formatDuration(workDuration(entry, now))} (${t('ready at')} ${formatClock(entry.endedAt)})`,
          })
        }
      } else if (['Open', 'Preparing'].includes(status)) {
        lines.push({
          key: `prep-${s}`,
          icon: '⏳',
          tone: 'wait',
          highlight,
          text: `${label}: ${t('not started')} · ${t('waiting')} ${formatDuration(now - prepStarted)}`,
        })
      }
    }
  }

  if (status === 'Ready') {
    const ready = readyAt(order)
    lines.push({
      key: 'ready',
      icon: '🔔',
      tone: 'wait',
      text: ready
        ? `${t('Ready since')} ${formatClock(ready)} · ${t('waiting for pickup')} ${formatDuration(now - toTime(ready))}`
        : t('Ready — waiting for pickup'),
    })
  }

  const served = lastEntry(order, 'serving')
  if (served) {
    lines.push({
      key: 'served',
      icon: '🚶',
      tone: 'done',
      text: `${t('Delivered by')} ${workerName(served, t)} ${t('at')} ${formatClock(served.endedAt)} (${t('pickup took')} ${formatDuration(workDuration(served, now))})`,
    })
  }

  // Payment: the tracking screens send paymentState; otherwise read the work log.
  const openPayment = work.filter((w) => w.stage === 'payment' && !w.endedAt).pop() || null
  const waiterName = openPayment?.userName || order.waiterName || t('the waiter')
  const paymentState = order.paymentState
  if (paymentState === 'cash_pending') {
    lines.push({
      key: 'payment',
      icon: '💵',
      tone: 'wait',
      text: order.waiterConfirms === false
        ? t('Cash payment waiting to be confirmed')
        : `${t('Cash payment waiting for')} ${waiterName} ${t('to collect it and scan the table')}${openPayment ? ` · ${formatDuration(workDuration(openPayment, now))}` : ''}`,
    })
  } else if (paymentState === 'provider_pending') {
    lines.push({ key: 'payment', icon: '📱', tone: 'wait', text: t('Mobile money payment in progress') })
  } else if (paymentState === 'awaiting_waiter' || (status === 'Paid' && openPayment)) {
    lines.push({
      key: 'payment',
      icon: '⏳',
      tone: 'wait',
      text: `${t('Paid — waiting for')} ${waiterName} ${t('to scan the table')}${openPayment ? ` · ${formatDuration(workDuration(openPayment, now))}` : ''}`,
    })
  } else {
    const confirmed = work.filter((w) => w.stage === 'payment' && w.endedAt).pop()
    if (confirmed) {
      lines.push({
        key: 'payment',
        icon: '💳',
        tone: 'done',
        text: `${t('Payment confirmed by')} ${workerName(confirmed, t)} ${t('at')} ${formatClock(confirmed.endedAt)}`,
      })
    } else if (paymentState === 'confirmed' && order.paymentConfirmedBy) {
      lines.push({
        key: 'payment',
        icon: '💳',
        tone: 'done',
        text: `${t('Payment confirmed by')} ${order.paymentConfirmedBy}${order.paymentConfirmedAt ? ` ${t('at')} ${formatClock(order.paymentConfirmedAt)}` : ''}`,
      })
    }
  }

  if (!lines.length) return null
  return (
    <div className="order-work-info" style={style} aria-label={t('Who is working on this order')}>
      {lines.map((line) => (
        <div
          key={line.key}
          className={`order-work-line${line.tone ? ` is-${line.tone}` : ''}${line.highlight ? ' is-highlight' : ''}`}
        >
          <span className="order-work-icon" aria-hidden="true">{line.icon}</span>
          <span>{line.text}</span>
        </div>
      ))}
    </div>
  )
}
