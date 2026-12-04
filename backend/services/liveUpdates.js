// Live updates between screens of the same business (website and mobile app).
//
// Every signed-in screen keeps one open connection to GET /api/live (server-sent events).
// When a request changes data (POST/PUT/PATCH/DELETE that succeeds), every other screen of
// that business gets a "changed" event and reloads what it shows.
//
// The list of open screens lives in this process's memory, which is right for a single
// server (Render). If the backend ever runs as several processes, each one would only tell
// its own screens; that would need a shared channel such as Postgres LISTEN/NOTIFY.

const screensByBusiness = new Map() // businessId -> Set<{ res, clientId }>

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
