// Live updates: when anyone else in the business changes data (on the website or in the
// mobile app), pages that are open here reload what they show, without a page refresh.
//
// The server side is backend/services/liveUpdates.js: GET /api/live stays open and sends a
// "change" event after every successful change by another screen of the same business.
// fetch() is used instead of EventSource so the token goes in a header, not in the URL.
//
// Pages opt in with useLiveRefresh(load). Pages that prefill a form from the server
// (settings) should not, or a change elsewhere would overwrite what the user is typing.
import { useEffect, useRef, useState } from 'react'
import { apiBaseURL, clientId } from '../api/axios'

const listeners = new Set()
let connection = null // { token, controller, retryTimer }
let notifyTimer = null
let lastNotify = 0
let hiddenSince = 0

const MIN_GAP_MS = 2000 // at most one reload every 2 seconds, however busy the business is
const BATCH_MS = 400 // changes arriving together cause one reload

function notify() {
  lastNotify = Date.now()
  notifyTimer = null
  listeners.forEach((listener) => {
    try { listener() } catch (error) { console.error('[live] refresh failed', error) }
  })
}

function scheduleNotify() {
  if (notifyTimer) return
  const wait = Math.max(BATCH_MS, MIN_GAP_MS - (Date.now() - lastNotify))
  notifyTimer = setTimeout(notify, wait)
}

async function readStream(conn) {
  let attempt = 0
  let connectedBefore = false
  while (connection === conn) {
    try {
      const response = await fetch(`${apiBaseURL}/live`, {
        headers: {
          Authorization: `Bearer ${conn.token}`,
          'X-Client-Id': clientId,
          Accept: 'text/event-stream',
        },
        cache: 'no-store',
        signal: conn.controller.signal,
      })
      // 204: nothing to follow (platform admin). 401/403: signed out or no access.
      if ([204, 401, 403].includes(response.status)) return
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)

      // Changes made while we were disconnected were missed: reload once.
      if (connectedBefore) scheduleNotify()
      connectedBefore = true
      attempt = 0

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
        let end
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          if (block.split('\n').some((line) => line.startsWith('data:'))) scheduleNotify()
        }
      }
    } catch (error) {
      if (conn.controller.signal.aborted) return
    }
    if (connection !== conn) return
    // Reconnect with a growing delay (2s, 4s, 8s ... up to 30s).
    attempt += 1
    await new Promise((resolve) => {
      conn.retryTimer = setTimeout(resolve, Math.min(30_000, 1000 * 2 ** attempt))
    })
  }
}

/** Open the live connection for this sign-in (called by AuthProvider when the token changes). */
export function startLiveUpdates(token) {
  if (connection?.token === token) return
  stopLiveUpdates()
  if (!token || typeof fetch !== 'function') return
  connection = { token, controller: new AbortController(), retryTimer: null }
  readStream(connection)
}

export function stopLiveUpdates() {
  if (!connection) return
  connection.controller.abort()
  clearTimeout(connection.retryTimer)
  connection = null
}

// A tab or app that was in the background may have missed changes (phones pause
// connections): reload when it comes back after more than 15 seconds.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenSince = Date.now()
    } else if (hiddenSince && Date.now() - hiddenSince > 15_000 && connection) {
      hiddenSince = 0
      scheduleNotify()
    }
  })
}

/**
 * Call `refresh` whenever someone else in the business changes data. Use it with the
 * function the page already uses to load its data; the latest version is always called,
 * so it sees the page's current filters.
 */
export function useLiveRefresh(refresh) {
  const latest = useRef(refresh)
  latest.current = refresh
  useEffect(() => {
    const listener = () => latest.current?.()
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, [])
}

/**
 * A number that goes up whenever someone else in the business changes data. For pages that
 * load inside an effect: add it to that effect's dependencies so the effect runs again.
 */
export function useLiveTick() {
  const [tick, setTick] = useState(0)
  useLiveRefresh(() => setTick((value) => value + 1))
  return tick
}
