import { query } from '../config/database.js'

/**
 * Order work log: who worked on an order, at which stage, and for how long.
 *
 * Stages (see migrations/20261208_order_work_log_and_table_waiters.sql):
 *   taken      a waiter took the order                     (instant)
 *   assigned   a QR order went to the waiter of its table  (instant)
 *   preparing  kitchen / bar staff prepared it             (start -> ready)
 *   serving    a waiter picked it up and delivered it      (ready -> delivered)
 *   payment    the payment was received / confirmed        (paid -> confirmed)
 *
 * Every function takes `db` (the pool's `query` wrapper or a transaction client) so it can
 * run inside a caller's transaction.
 */

export const PREP_STATIONS = ['kitchen', 'bar']
export const WORK_STAGES = ['taken', 'assigned', 'preparing', 'serving', 'payment']

const defaultDb = { query }

export function actorOf(req) {
  return {
    userId: req?.user?.id || null,
    userName: req?.user?.full_name || req?.user?.email || null,
    userRole: String(req?.user?.role || '').toLowerCase() || null,
  }
}

/** The preparation stations an order needs: ['kitchen'], ['bar'] or both. */
export function prepStationsOf(order) {
  const station = String(order?.station || '').toLowerCase()
  if (station === 'both') return ['kitchen', 'bar']
  return [station === 'bar' ? 'bar' : 'kitchen']
}

/**
 * SQL columns customerProgress() needs besides the order's status and station: the order's
 * work entries and the statuses in its history (alias = the orders table alias).
 */
export function progressSourcesSql(alias = 'o') {
  return `(SELECT COALESCE(json_agg(json_build_object('station', pw.station, 'stage', pw.stage, 'endedAt', pw.ended_at)), '[]'::json)
             FROM order_work_log pw WHERE pw.order_id = ${alias}.id) AS progress_work,
          (SELECT COALESCE(array_agg(DISTINCT ph.status::text), '{}')
             FROM order_status_history ph WHERE ph.order_id = ${alias}.id) AS progress_statuses`
}

/**
 * How far an order got, for the customer's progress steps: 'Open' (received), 'Preparing',
 * 'Ready' or 'Served'. A paid order keeps the status 'Paid', so its work log and history say
 * where it really is: delivered → Served; a station still preparing its part → Preparing;
 * otherwise Ready — the kitchen / bar screens show a paid order as "awaiting pickup".
 * `row` = an order row with status, station, progress_work and progress_statuses.
 */
export function customerProgress(row) {
  const status = String(row?.status || '')
  if (status !== 'Paid') return status
  const work = Array.isArray(row.progress_work) ? row.progress_work : []
  const seen = new Set(Array.isArray(row.progress_statuses) ? row.progress_statuses : [])
  if (seen.has('Served') || work.some((w) => w.stage === 'serving')) return 'Served'
  // A station that started its part before the payment can still press "ready".
  const stillPreparing = work.some((w) => w.stage === 'preparing' && !w.endedAt)
  return stillPreparing ? 'Preparing' : 'Ready'
}

/**
 * Which station a start / ready press is for. An order for one station can only be that
 * station; for an order going to both, it is the station the screen says (?station= or body),
 * else the worker's role, else the address it was called on (/api/bar or /api/kitchen).
 */
export function prepStationFor(order, req) {
  const stations = prepStationsOf(order)
  if (stations.length === 1) return stations[0]
  const requested = String(req?.body?.station || req?.query?.station || '').toLowerCase()
  if (PREP_STATIONS.includes(requested)) return requested
  const role = String(req?.user?.role || '').toLowerCase()
  if (PREP_STATIONS.includes(role)) return role
  return String(req?.baseUrl || '').toLowerCase().endsWith('/bar') ? 'bar' : 'kitchen'
}

/**
 * Opens a work entry. Returns null when the same station already has this stage open for the
 * order (someone else is on it).
 */
export async function startWork(db, { orderId, businessId, branchId, station, stage, actor, startedAt = null, note = null }) {
  const { rows } = await (db || defaultDb).query(
    `INSERT INTO order_work_log (order_id, business_id, branch_id, station, stage, user_id, user_name, user_role, started_at, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9::timestamptz, NOW()), $10)
     ON CONFLICT (order_id, station, stage) WHERE ended_at IS NULL DO NOTHING
     RETURNING *`,
    [orderId, businessId, branchId || null, station, stage, actor?.userId || null, actor?.userName || null, actor?.userRole || null, startedAt, note]
  )
  return rows[0] || null
}

/** Closes the open entry of this station and stage. Returns it, or null when none was open. */
export async function finishWork(db, { orderId, station, stage, endedAt = null, note = null }) {
  const { rows } = await (db || defaultDb).query(
    `UPDATE order_work_log
     SET ended_at = GREATEST(started_at, COALESCE($4::timestamptz, NOW())),
         note = COALESCE($5, note)
     WHERE order_id = $1 AND station = $2 AND stage = $3 AND ended_at IS NULL
     RETURNING *`,
    [orderId, station, stage, endedAt, note]
  )
  return rows[0] || null
}

/** Records finished work (or an instant event when startedAt is left out). */
export async function logWorkEvent(db, { orderId, businessId, branchId, station, stage, actor, startedAt = null, endedAt = null, note = null }) {
  const { rows } = await (db || defaultDb).query(
    `INSERT INTO order_work_log (order_id, business_id, branch_id, station, stage, user_id, user_name, user_role, started_at, ended_at, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
             LEAST(COALESCE($9::timestamptz, NOW()), COALESCE($10::timestamptz, NOW())),
             COALESCE($10::timestamptz, NOW()), $11)
     RETURNING *`,
    [orderId, businessId, branchId || null, station, stage, actor?.userId || null, actor?.userName || null, actor?.userRole || null, startedAt, endedAt, note]
  )
  return rows[0] || null
}

/** Closes whatever is still open on an order (e.g. it was cancelled). */
export async function closeOpenWork(db, orderId, note = null) {
  await (db || defaultDb).query(
    `UPDATE order_work_log SET ended_at = GREATEST(started_at, NOW()), note = COALESCE($2, note)
     WHERE order_id = $1 AND ended_at IS NULL`,
    [orderId, note]
  )
}

/**
 * A waiter delivered the order: the serving time runs from when it was ready (the last
 * station finished, or the 'Ready' status) to now.
 */
export async function logServed(db, { orderId, actor, note = null }) {
  const client = db || defaultDb
  const { rows } = await client.query(
    `SELECT o.id, o.business_id, o.branch_id,
            COALESCE(
              (SELECT MAX(w.ended_at) FROM order_work_log w WHERE w.order_id = o.id AND w.stage = 'preparing'),
              (SELECT MAX(h.created_at) FROM order_status_history h WHERE h.order_id = o.id AND h.status = 'Ready'),
              NOW()
            ) AS ready_at
     FROM orders o WHERE o.id = $1`,
    [orderId]
  )
  if (!rows.length) return null
  const order = rows[0]
  await closeOpenWork(client, orderId)
  return logWorkEvent(client, {
    orderId,
    businessId: order.business_id,
    branchId: order.branch_id,
    station: 'waiter',
    stage: 'serving',
    actor,
    startedAt: order.ready_at,
    note,
  })
}

/** SQL: the order's work entries as a JSON array (alias = the orders table alias). */
export function orderWorkSql(alias = 'o') {
  return `(
    SELECT COALESCE(json_agg(json_build_object(
      'id', w.id,
      'station', w.station,
      'stage', w.stage,
      'userId', w.user_id,
      'userName', w.user_name,
      'userRole', w.user_role,
      'startedAt', w.started_at,
      'endedAt', w.ended_at,
      'note', w.note
    ) ORDER BY w.started_at, w.created_at), '[]'::json)
    FROM order_work_log w
    WHERE w.order_id = ${alias}.id
  )`
}

/** SQL: when the order last entered its current status (order card timers). */
export function statusSinceSql(alias = 'o') {
  return `(SELECT MAX(h.created_at) FROM order_status_history h
            WHERE h.order_id = ${alias}.id AND h.status = ${alias}.status::text)`
}

/**
 * SQL: how the order is (being) paid — the latest received payment, else a pending one, else
 * the method saved on the order.
 */
/**
 * SQL: whether the order is paid. A paid order may still be prepared, ready or served (it was
 * paid first), so this comes from its payments, not only from the 'Paid' status.
 */
export function paidSql(alias = 'o') {
  return `(${alias}.status = 'Paid' OR EXISTS (SELECT 1 FROM payments paid_check
            WHERE paid_check.order_id = ${alias}.id AND paid_check.paid_at IS NOT NULL
              AND COALESCE(paid_check.reference, '') NOT LIKE 'REFUND-%'))`
}

export function paymentMethodSql(alias = 'o') {
  return `COALESCE((SELECT p.method::text FROM payments p
            WHERE p.order_id = ${alias}.id
              AND COALESCE(p.provider_status, 'PENDING') NOT IN ('FAILED', 'TF', 'CANCELLED')
              AND COALESCE(p.reference, '') NOT LIKE 'REFUND-%'
            ORDER BY (p.paid_at IS NULL), p.paid_at DESC
            LIMIT 1), ${alias}.payment_method::text)`
}

const iso = (value) => {
  if (!value) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

export function mapWork(entries) {
  return (Array.isArray(entries) ? entries : []).map((w) => ({
    id: w.id,
    station: w.station,
    stage: w.stage,
    userId: w.userId || null,
    userName: w.userName || '',
    userRole: w.userRole || '',
    startedAt: iso(w.startedAt),
    endedAt: iso(w.endedAt),
    note: w.note || '',
  }))
}

export { iso as toIso }
