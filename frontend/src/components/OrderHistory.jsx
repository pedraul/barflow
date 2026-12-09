import React, { useEffect, useState } from 'react'
import { fetchOrderHistory } from '../api/endpoints'
import { usePreferences } from '../context/PreferencesContext'
import { useAuth } from '../context/AuthContext'
import { formatClock } from '../utils/orderWork'
import { useOnlyOneOpen } from './OnlyOneOpen'

/** Only the owner and managers see an order's full history; others see who is on it right now. */
export function useSeesOrderHistory() {
  const { user } = useAuth()
  return ['owner', 'manager'].includes(String(user?.role || '').toLowerCase())
}

/**
 * An order's history: every action on it, who did it and when (owner and managers only —
 * shows nothing for anyone else).
 * Give `history` when it is already loaded (receipts); otherwise it is fetched on opening.
 * `collapsible` shows a "History" button first (order cards).
 */
export default function OrderHistory({ orderId, history: given = null, collapsible = true, title }) {
  const { t } = usePreferences()
  const allowed = useSeesOrderHistory()
  // Opening one order's history closes the others (an always-shown history stays).
  const [open, setOpen, sectionRef] = useOnlyOneOpen(!collapsible, { enabled: collapsible })
  const [history, setHistory] = useState(given)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { if (given) setHistory(given) }, [given])

  useEffect(() => {
    if (!allowed || !open || given || !orderId) return undefined
    let active = true
    setLoading(true)
    fetchOrderHistory(orderId)
      .then((rows) => { if (active) { setHistory(rows); setError('') } })
      .catch((err) => { if (active) setError(err.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [allowed, open, given, orderId])

  if (!allowed) return null

  return (
    <div className="order-history" ref={sectionRef}>
      {collapsible && (
        <button type="button" className="order-history-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          {open ? '▾' : '▸'} {t('History — who did what, and when')}
        </button>
      )}
      {open && (
        <div className="order-history-body">
          {title && <h3 className="order-history-title">{title}</h3>}
          {loading && <p className="order-history-empty">{t('Loading…')}</p>}
          {error && <p className="order-history-empty">{t(error)}</p>}
          {!loading && !error && history && !history.length && <p className="order-history-empty">{t('Nothing recorded yet.')}</p>}
          {!loading && history?.length > 0 && (
            <ol className="order-history-list">
              {history.map((event, index) => (
                <li key={`${event.at}-${index}`}>
                  <time dateTime={event.at}>{formatClock(event.at)}</time>
                  <span className="order-history-who">{event.by}</span>
                  <span className="order-history-what">{event.note}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  )
}
