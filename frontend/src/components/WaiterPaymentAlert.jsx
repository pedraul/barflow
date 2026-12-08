import React, { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { fetchMyTables } from '../api/endpoints'
import { useAuth } from '../context/AuthContext'
import { usePreferences } from '../context/PreferencesContext'
import { useLiveRefresh } from '../live/liveUpdates'
import './WaiterPaymentAlert.css'

/**
 * Waiter: the tables where a customer has paid (or chose cash) and waits for the waiter to
 * scan the table. Shown on every waiter screen except My tables (which has its own buttons).
 * "Confirm payment" opens the camera straight away for that table; after the scan the
 * customer sees the payment confirmed and the receipt.
 */
export default function WaiterPaymentAlert() {
  const { t } = usePreferences()
  const { user } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const isWaiter = String(user?.role || '').toLowerCase() === 'waiter'
  const [waiting, setWaiting] = useState([])

  const load = useCallback(async () => {
    if (!isWaiter) return
    try {
      const data = await fetchMyTables()
      setWaiting((data.tables || []).filter((table) => table.mine && table.awaitingConfirmation > 0))
    } catch {
      // keep the last known list (network hiccup)
    }
  }, [isWaiter])

  useEffect(() => {
    load()
    const timer = window.setInterval(load, 10000)
    return () => window.clearInterval(timer)
  }, [load])
  // A customer paying shows up here at once.
  useLiveRefresh(() => load())

  if (!isWaiter || !waiting.length || pathname.startsWith('/waiter/tables')) return null

  return (
    <section className="waiter-pay-alert" aria-live="polite" aria-label={t('Payments waiting for your scan')}>
      {waiting.map((table) => (
        <div key={table.id} className="waiter-pay-alert-row">
          <span className="waiter-pay-alert-icon" aria-hidden="true">💳</span>
          <div className="waiter-pay-alert-text">
            <strong>
              {t('Table')} {table.tableNumber}: {table.awaitingPaid > 0
                ? t('the customer paid')
                : t('the customer will pay you in cash')}
            </strong>
            <span>{table.awaitingPaid > 0
              ? t('Scan the table to confirm; the customer then sees the receipt.')
              : t('Collect the cash, then scan the table; the customer then sees the receipt.')}</span>
          </div>
          <button
            type="button"
            className="waiter-pay-alert-btn"
            onClick={() => navigate(`/waiter/tables?scan=1&expect=${encodeURIComponent(table.tableNumber)}`)}
          >📷 {t('Confirm payment')}</button>
        </div>
      ))}
    </section>
  )
}
