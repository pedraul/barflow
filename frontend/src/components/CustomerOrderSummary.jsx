import React from 'react'
import OrderTableHeading from './OrderTableHeading'
import { usePreferences } from '../context/PreferencesContext'
import { orderCardStyle } from '../utils/orderStatus'

const money = (value) => `${Number(value || 0).toLocaleString('en-RW')} RWF`

const STEPS = [
  { key: 'Open', label: 'Received' },
  { key: 'Preparing', label: 'Preparing' },
  { key: 'Ready', label: 'Ready' },
  { key: 'Served', label: 'Served' },
]
// Flex, not grid: phone styles force inline grids (and the `.grid` class) into one wide column.
const STEP_ROW = { display: 'flex', gap: 4, margin: '16px 0', padding: 0, listStyle: 'none' }
const STEP_ITEM = { flex: '1 1 0', minWidth: 0 }
const STEP_DOT = { display: 'flex', alignItems: 'center', justifyContent: 'center', width: 36, height: 36, flexShrink: 0, borderRadius: 9999 }
const stepIndex = (status) => (status === 'Paid' ? STEPS.length - 1 : Math.max(0, STEPS.findIndex((s) => s.key === status)))
// A paid order keeps the status 'Paid': `progress` (from the server) says how far it really got.
const progressOf = (order) => order.progress || order.status

/**
 * A customer's order: table, number, time, total, progress (Received → Served), the items and
 * the waiter. Used on "My orders" and on the payment page while the customer waits for the
 * waiter to confirm the payment. `children` go at the bottom (payment state, buttons).
 */
export default function CustomerOrderSummary({ order, children }) {
  const { t } = usePreferences()
  const current = stepIndex(progressOf(order))
  const items = Array.isArray(order.items) ? order.items : []
  const created = order.createdAt ? new Date(order.createdAt) : null

  return (
    <article className="rounded-xl border border-slate-200 p-5 shadow-sm" style={orderCardStyle(order.status)}>
      <OrderTableHeading order={order} size="lg" style={{ marginBottom: 12 }} />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">{t('Order')} {String(order.orderNumber ?? '').padStart(3, '0')}</h2>
          {created && Number.isFinite(created.getTime()) && (
            <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{created.toLocaleTimeString()}</span>
            </p>
          )}
        </div>
        <strong className="text-lg">{money(order.total)}</strong>
      </div>

      <ol style={STEP_ROW} aria-label={t('Order progress')}>
        {STEPS.map((step, i) => {
          const done = i <= current
          return (
            <li key={step.key} style={STEP_ITEM} className="flex flex-col items-center gap-1 text-center">
              <span style={STEP_DOT} className={`${done ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-400'} ${i === current ? 'ring-4 ring-emerald-100' : ''}`}>
                <span className="text-sm font-bold" style={{ color: done ? '#ffffff' : '#94a3b8' }}>{i + 1}</span>
              </span>
              <span className={`text-xs font-semibold ${done ? 'text-emerald-700' : 'text-slate-400'}`}>{t(step.label)}</span>
            </li>
          )
        })}
      </ol>

      {items.length > 0 && (
        <ul className="divide-y divide-slate-100 border-y border-slate-100 text-sm">
          {items.map((item, idx) => (
            <li key={`${item.productId}-${idx}`} className="flex justify-between py-2">
              <span>{item.name} <span className="text-slate-500">×{item.quantity}</span></span>
              <span className="font-medium">{money(item.lineTotal || item.price * item.quantity)}</span>
            </li>
          ))}
        </ul>
      )}

      {order.waiterName && (
        <p className="mt-3 text-sm text-slate-600">{t('Your waiter')}: <strong>{order.waiterName}</strong></p>
      )}

      {children}
    </article>
  )
}
