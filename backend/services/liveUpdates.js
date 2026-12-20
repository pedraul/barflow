// Live updates between screens of the same business (website and mobile app).
//
// Every signed-in screen keeps one open connection to GET /api/live (server-sent events).
// When a request changes data (POST/PUT/PATCH/DELETE that succeeds), every other screen of
// that business gets a "changed" event and reloads what it shows.
//
// The list of open screens lives in this process's memory. With one backend process (Render
// today) that is all that is needed. When the backend runs as several copies, set
// LIVE_UPDATES_CHANNEL=postgres: each change is then also sent through PostgreSQL
// (NOTIFY barflow_live) and every copy tells its own screens (startSharedLiveChannel).
// It is off by default: it keeps one database connection open all the time, which stops a
// database that sleeps when idle (such as Neon's free plan) from sleeping, and it does not work
// through a transaction-mode connection pooler (PgBouncer).

import crypto from 'crypto'
import { pool, createDedicatedClient } from '../config/database.js'

const screensByBusiness = new Map() // businessId -> Set<{ res, clientId }>

const SHARED_CHANNEL = 'barflow_live'
// This process's id, so it does not deliver its own notifications twice.
const PROCESS_ID = crypto.randomUUID()
let sharedChannelOn = false

const CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
// Requests that use POST without changing business data.
const NOT_A_CHANGE = [/^\/api\/auth\//, /^\/api\/live\b/, /export/i, /\/verify\b/, /\/check\b/]

function addScreen(businessId, screen) {
  const key = String(businessId)
  if (!screensByBusiness.has(key)) screensByBusiness.set(key, new Set())
  screensByBusiness.get(key).add(screen)
}

function removeScreen(businessId, screen) {
  const key = String(businessId)
  const screens = screensByBusiness.get(key)
  if (!screens) return
  screens.delete(screen)
  if (!screens.size) screensByBusiness.delete(key)
}

/** Tell every open screen of this business, except the one that made the change, to reload. */
export function announceChange(businessId, { by = '', path = '' } = {}) {
  deliverToScreens(businessId, { by, path })
  if (sharedChannelOn) {
    const note = JSON.stringify({ origin: PROCESS_ID, businessId: String(businessId), by, path: String(path).slice(0, 300) })
    pool.query('SELECT pg_notify($1, $2)', [SHARED_CHANNEL, note]).catch((error) => {
      console.error('[live] Could not share a change with the other backend copies:', error.message)
    })
  }
}

/** The screens this process holds for the business. */
function deliverToScreens(businessId, { by = '', path = '' } = {}) {
  const screens = screensByBusiness.get(String(businessId))
  if (!screens) return
  const message = `event: change\ndata: ${JSON.stringify({ path, at: Date.now() })}\n\n`
  for (const screen of screens) {
    if (by && screen.clientId === by) continue
    try {
      screen.res.write(message)
    } catch {
      // The connection is closing; its 'close' handler removes it.
    }
  }
}

/**
 * Middleware: after a successful change, announce it to the business. Runs on 'finish', when
 * the route's auth middleware has set req.user. Public routes (customer QR orders) can name
 * the business with res.locals.liveBusinessId.
 */
export function announceChanges(req, res, next) {
  if (CHANGING_METHODS.has(req.method)) {
    res.on('finish', () => {
      if (res.statusCode >= 400) return
      const path = req.originalUrl.split('?')[0]
      if (NOT_A_CHANGE.some((pattern) => pattern.test(path))) return
      const businessId = req.user?.businessId || res.locals.liveBusinessId
      if (businessId) announceChange(businessId, { by: String(req.get('x-client-id') || ''), path })
    })
  }
  next()
}

/** GET /api/live (after authMiddleware): keep the connection open and send change events. */
export function liveStream(req, res) {
  const businessId = req.user?.businessId
  // Platform admins have no business to follow.
  if (!businessId) return res.status(204).end()

  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.flushHeaders?.()
  res.write('retry: 5000\n\n')

  const screen = { res, clientId: String(req.get('x-client-id') || '') }
  addScreen(businessId, screen)

  // A comment line every 25 seconds keeps proxies from closing an idle connection.
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n') } catch { /* closing */ }
  }, 25_000)

  req.on('close', () => {
    clearInterval(heartbeat)
    removeScreen(businessId, screen)
  })
}

/**
 * LIVE_UPDATES_CHANNEL=postgres: receive the changes made through the other backend copies.
 * Keeps one connection open and reconnects (2s, 4s ... up to 30s) when it drops.
 */
export function startSharedLiveChannel() {
  if (String(process.env.LIVE_UPDATES_CHANNEL || '').toLowerCase() !== 'postgres' || !process.env.DATABASE_URL) return
  sharedChannelOn = true
  let attempt = 0

  const connect = async () => {
    const client = createDedicatedClient()
    let retried = false
    const retry = () => {
      if (retried) return
      retried = true
      client.end().catch(() => {})
      const delay = Math.min(30_000, 2000 * 2 ** attempt++)
      setTimeout(connect, delay).unref?.()
    }
    client.on('error', (error) => {
      console.error('[live] Shared channel connection lost:', error.message)
      retry()
    })
    client.on('end', retry)
    client.on('notification', (message) => {
      if (message.channel !== SHARED_CHANNEL) return
      try {
        const note = JSON.parse(message.payload)
        if (note.origin === PROCESS_ID || !note.businessId) return
        deliverToScreens(note.businessId, { by: note.by, path: note.path })
      } catch {
        // Not one of ours.
      }
    })
    try {
      await client.connect()
      await client.query(`LISTEN ${SHARED_CHANNEL}`)
      attempt = 0
      console.log('[live] Sharing live updates with other backend copies through PostgreSQL.')
    } catch (error) {
      console.error('[live] Could not open the shared channel:', error.message)
      retry()
    }
  }

  connect()
}
