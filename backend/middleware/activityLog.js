import { activityContext } from '../utils/activityContext.js'
import { logAudit, getClientIp } from '../utils/audit.js'

/**
 * Every change made in the system is recorded with who did it and when.
 *
 * Most routes write their own, descriptive audit entry (utils/audit.js logAudit). For any
 * successful change (POST / PUT / PATCH / DELETE) by a signed-in user that did not, this
 * writes one automatically, described from the address it was made on, e.g.
 * "Approved expense" (POST /api/accountant/expenses/:id/approve).
 */

const CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
// Requests that use POST without changing anything, or that are not business actions.
const SKIP = [/^\/api\/live\b/, /^\/api\/auth\//, /export/i, /\/verify\b/, /\/check\b/, /^\/api\/platform\//, /^\/api\/audit-logs\b/]

const MODULES = {
  accountant: 'Accounting',
  orders: 'Orders',
  operator: 'Orders',
  kitchen: 'Orders',
  bar: 'Orders',
  customer: 'Orders',
  products: 'Products',
  inventory: 'Stock',
  users: 'Users',
  branches: 'Branches',
  shifts: 'Shifts',
  manager: 'Management',
  owner: 'Owner',
  payments: 'Payments',
  'salary-payments': 'Payroll',
  'staff-permissions': 'Staff access',
  backup: 'Backups',
  subscription: 'Subscription',
  reports: 'Reports',
  'two-factor': 'Security',
}

// Last word of the address -> what was done.
const ACTIONS = {
  approve: 'Approved',
  reject: 'Rejected',
  confirm: 'Confirmed',
  start: 'Started',
  end: 'Ended',
  ready: 'Marked ready',
  status: 'Changed the status of',
  'mark-paid': 'Marked paid',
  restore: 'Restored',
  activate: 'Activated',
  deactivate: 'Deactivated',
  'reset-password': 'Reset the password of',
  password: 'Changed the password of',
  cancel: 'Cancelled',
  refund: 'Refunded',
  settle: 'Settled',
  route: 'Routed',
  scan: 'Scanned',
  upload: 'Uploaded',
  restock: 'Returned items of',
  'add-items': 'Added items to',
  waiter: 'Changed the waiter of',
  permissions: 'Changed the permissions of',
  submit: 'Submitted',
  pay: 'Paid',
  payout: 'Paid out',
  initiate: 'Started',
  adjust: 'Adjusted',
  transfer: 'Transferred',
  withdraw: 'Withdrew',
  assign: 'Assigned',
  grant: 'Granted',
  revoke: 'Revoked',
  close: 'Closed',
  open: 'Opened',
  toggle: 'Switched',
  receive: 'Received',
}
const METHOD_VERBS = { POST: 'Added', PUT: 'Saved', PATCH: 'Changed', DELETE: 'Deleted' }

const words = (segment) => String(segment || '').replace(/[-_]+/g, ' ').trim()
const singular = (text) => text.replace(/ies$/i, 'y').replace(/(ches|shes|sses|xes)$/i, (m) => m.slice(0, -2)).replace(/([^s])s$/i, '$1')

/** "Approved expense", "Added products", "Changed the waiter of table", from the route. */
export function describeChange(method, routePath) {
  const segments = String(routePath || '').split('/').filter(Boolean).filter((s) => !['api', 'v1'].includes(s))
  const moduleKey = segments[0] || ''
  // Route parameters (":id") or, when the route is unknown, ids in the address are skipped.
  const named = segments.slice(1).filter((s) => !s.startsWith(':') && !/^[0-9a-f-]{8,}$/i.test(s) && !/^\d+$/.test(s))
  const last = named[named.length - 1] || moduleKey
  const previous = named.length > 1 ? named[named.length - 2] : (named.length === 1 ? moduleKey : '')
  // The address ends with a record id: one record was changed.
  const lastSegment = segments[segments.length - 1] || ''
  const oneRecord = lastSegment.startsWith(':') || /^[0-9a-f-]{8,}$/i.test(lastSegment) || /^\d+$/.test(lastSegment)
  let action
  if (ACTIONS[last]) action = `${ACTIONS[last]} ${singular(words(previous)) || 'record'}`.trim()
  else action = `${METHOD_VERBS[method] || method} ${oneRecord ? singular(words(last)) : words(last)}`.trim()
  return {
    module: MODULES[moduleKey] || (moduleKey ? words(moduleKey).replace(/^\w/, (c) => c.toUpperCase()) : 'System'),
    action: action.charAt(0).toUpperCase() + action.slice(1),
  }
}

export function activityLogger(req, res, next) {
  if (!CHANGING.has(req.method)) return next()
  const store = { logged: false }
  res.on('finish', () => {
    if (store.logged || res.statusCode >= 400) return
    const path = req.originalUrl.split('?')[0]
    if (SKIP.some((pattern) => pattern.test(path))) return
    const user = req.user
    if (!user?.businessId || !user?.id) return
    const routePath = req.route?.path ? `${req.baseUrl || ''}${req.route.path}` : path
    const { module, action } = describeChange(req.method, routePath)
    const id = req.params?.id || req.params?.orderId || req.params?.paymentId || null
    logAudit({
      userId: user.id,
      actorName: user.full_name || user.email || 'User',
      action: id ? `${action} (${String(id).slice(0, 8)})` : action,
      targetModule: module,
      ipAddress: getClientIp(req),
      businessId: user.businessId,
      metadata: { automatic: true, method: req.method, path, params: req.params || {}, status: res.statusCode },
    })
  })
  activityContext.run(store, next)
}
