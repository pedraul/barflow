import { query } from '../config/database.js'

/**
 * An order's history: every action on it, who did it and when (order_status_history).
 * Every place that changes an order writes a row here with the person's name.
 */

const defaultDb = { query }

/**
 * Records an action on an order. `status` defaults to the order's current status;
 * `by` is the person's name (or 'Customer', 'System').
 */
export async function recordOrderEvent(db, { orderId, status = null, by, note }) {
  await (db || defaultDb).query(
    `INSERT INTO order_status_history (order_id, status, changed_by, note)
     SELECT o.id, COALESCE($2::text, o.status::text), $3, $4 FROM orders o WHERE o.id = $1`,
    [orderId, status, by || 'System', note || null]
  )
}

// Rows written before names were recorded used role words.
const LEGACY_ACTORS = {
  staff: 'Staff',
  system: 'System',
  operator: 'Operator',
  kitchen_bar: 'Kitchen / bar staff',
}

/** The order's actions, oldest first: [{ at, by, status, note }]. */
export async function getOrderHistory(orderId) {
  const { rows } = await query(
    `SELECT h.created_at, h.status, h.changed_by, h.note
     FROM order_status_history h
     WHERE h.order_id = $1
     ORDER BY h.created_at, h.id`,
    [orderId]
  )
  return rows.map((row) => ({
    at: row.created_at ? new Date(row.created_at).toISOString() : null,
    by: LEGACY_ACTORS[String(row.changed_by || '').toLowerCase()] || row.changed_by || 'System',
    status: row.status,
    note: row.note || `Status: ${row.status}`,
  }))
}

/** "order 002 (Table 5)" for messages people read; falls back to a short id. */
export async function orderLabel(orderId) {
  try {
    const { rows } = await query('SELECT order_number, table_number FROM orders WHERE id = $1', [orderId])
    const order = rows[0]
    if (order) return `order ${order.order_number}${order.table_number ? ` (Table ${order.table_number})` : ''}`
  } catch {
    // fall through
  }
  return `order ${String(orderId).slice(0, 8)}`
}
