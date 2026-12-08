import React, { useEffect, useState } from 'react'
import { fetchOrderHistory } from '../api/endpoints'
import { usePreferences } from '../context/PreferencesContext'
import { formatClock } from '../utils/orderWork'

/**
 * An order's history: every action on it, who did it and when.
 * Give `history` when it is already loaded (receipts); otherwise it is fetched on opening.
 * `collapsible` shows a "History" button first (order cards).
 */
export default function OrderHistory({ orderId, history: given = null, collapsible = true, title }) {
  const { t } = usePreferences()
  const [open, setOpen] = useState(!collapsible)
  const [history, setHistory] = useState(given)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { if (given) setHistory(given) }, [given])

  useEffect(() => {
    if (!open || given || !orderId) return undefined
    let active = true
    setLoading(true)
    fetchOrderHistory(orderId)
      .then((rows) => { if (active) { setHistory(rows); setError('') } })
      .catch((err) => { if (active) setError(err.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [open, given, orderId])

  return (
    <div className="order-history">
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
