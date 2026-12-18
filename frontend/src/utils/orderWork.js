import { useEffect, useState } from 'react'

/**
 * Helpers for an order's work log (`order.work`, from the server): who took it, who is
 * preparing it at the kitchen / bar, who delivered it, who confirmed the payment, and when.
 */

export const STATION_LABELS = {
  kitchen: 'Kitchen',
  bar: 'Bar',
  waiter: 'Waiter',
  operator: 'Operator',
  manager: 'Manager',
  owner: 'Owner',
  accountant: 'Accountant',
  customer: 'Customer',
}

export const STAGE_LABELS = {
  taken: 'Took the order',
  assigned: 'Table waiter',
  preparing: 'Preparing',
  serving: 'Picked up & delivered',
  payment: 'Payment',
}

export const toTime = (value) => {
  if (!value) return null
  const time = new Date(value).getTime()
  return Number.isFinite(time) ? time : null
}

/** "45s", "12 min", "1 h 05 min", "2 d 3 h". */
export function formatDuration(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—'
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`
  return `${Math.floor(hours / 24)} d ${hours % 24} h`
}

export function formatClock(value) {
  const time = toTime(value)
  if (time == null) return '—'
  const date = new Date(time)
  const sameDay = new Date().toDateString() === date.toDateString()
  return sameDay
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/** Current time, re-rendering the component every `intervalMs` (live timers). */
export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs])
  return now
}

/** How long an entry took (or has been running, for an open one). */
export function workDuration(entry, now = Date.now()) {
  const start = toTime(entry?.startedAt)
  if (start == null) return null
  const end = toTime(entry?.endedAt) ?? now
  return Math.max(0, end - start)
}

export const workOf = (order) => (Array.isArray(order?.work) ? order.work : [])

/** The stations an order is prepared at. */
export function orderStations(order) {
  const station = String(order?.station || '').toLowerCase()
  if (station === 'both') return ['kitchen', 'bar']
  return [station === 'bar' ? 'bar' : 'kitchen']
}

/** The latest preparation entry of a station (open or finished). */
export function stationWork(order, station) {
  const entries = workOf(order).filter((w) => w.stage === 'preparing' && w.station === station)
  return entries[entries.length - 1] || null
}

/**
 * Where a station stands with an order: 'new' (not started there), 'preparing' or 'done'.
 * Orders started before preparation was recorded have no entries: their status decides.
 */
export function stationState(order, station) {
  const entry = stationWork(order, station)
  if (entry) return entry.endedAt ? 'done' : 'preparing'
  const anyPreparation = workOf(order).some((w) => w.stage === 'preparing')
  if (!anyPreparation) {
    if (order?.status === 'Preparing') return 'preparing'
    if (['Ready', 'Served', 'Paid'].includes(order?.status)) return 'done'
  }
  return 'new'
}

/** When the order was ready (last station finished), if it was. */
export function readyAt(order) {
  const ends = workOf(order)
    .filter((w) => w.stage === 'preparing' && w.endedAt)
    .map((w) => toTime(w.endedAt))
    .filter((t) => t != null)
  return ends.length ? new Date(Math.max(...ends)).toISOString() : null
}

/** "03:03", "1:05:09", or "2 d 3 h" past a day — the order card's stopwatch format. */
export function formatTimer(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—'
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  if (hours >= 24) return `${Math.floor(hours / 24)} d ${hours % 24} h`
  const mm = String(Math.floor((total % 3600) / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  return hours ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

const firstTime = (values) => {
  const times = values.map(toTime).filter((t) => t != null)
  return times.length ? new Date(Math.min(...times)).toISOString() : null
}

/**
 * When the order reached each step (ISO strings or null), from its work log, with the server's
 * `statusSince` for the step it is on now. Steps: Open (arrived), Preparing, Ready, Served, Paid.
 */
export function stepTimes(order) {
  const work = workOf(order)
  const status = order?.status
  const prep = work.filter((w) => w.stage === 'preparing')
  const stations = orderStations(order)
  const allDone = stations.every((s) => prep.some((w) => w.station === s && w.endedAt))
  const serving = work.filter((w) => w.stage === 'serving' && w.endedAt)
  const payment = work.filter((w) => w.stage === 'payment')
  const times = {
    Open: order?.arrivedAt || null,
    Preparing: firstTime(prep.map((w) => w.startedAt)),
    Ready: allDone ? readyAt(order) : null,
    Served: serving.length ? serving[serving.length - 1].endedAt : null,
    Paid: firstTime(payment.map((w) => w.startedAt)),
  }
  if (status && status in times && !times[status] && order?.statusSince) times[status] = order.statusSince
  if (status === 'Cancelled') times.Cancelled = order?.statusSince || null
  return times
}

/** When the order entered the status it is in now (falls back to when it arrived). */
export function statusSince(order) {
  const times = stepTimes(order)
  return times[order?.status] || order?.statusSince || order?.arrivedAt || null
}

export const lastEntry = (order, stage) => {
  const entries = workOf(order).filter((w) => w.stage === stage)
  return entries[entries.length - 1] || null
}

/** Display name of a worker in an entry. */
export const workerName = (entry, t = (s) => s) => entry?.userName || (entry?.station === 'customer' ? t('Customer') : t('Unknown'))
