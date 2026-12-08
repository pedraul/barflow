import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Per-request flag: did this request write its own audit entry? (See
 * middleware/activityLog.js: requests that did not get one written automatically.)
 * No imports on purpose, so audit.js and the middleware can both use it.
 */
export const activityContext = new AsyncLocalStorage()

export function markActivityLogged() {
  const store = activityContext.getStore()
  if (store) store.logged = true
}
