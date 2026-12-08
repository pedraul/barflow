import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { fetchMyTables, scanTableCode } from '../../api/endpoints'
import { useAuth } from '../../context/AuthContext'
import { usePreferences } from '../../context/PreferencesContext'
import QRScanner, { parseTableCode } from '../../components/QRScanner'
import OrderStatusBadge from '../../components/OrderStatusBadge'
import { useLiveRefresh } from '../../live/liveUpdates'

const money = (v) => `RWF ${Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`
const orderNo = (n) => String(n ?? 0).padStart(3, '0')
const METHOD_LABELS = { cash: 'cash', mtn_momo: 'MTN MoMo', airtel_money: 'Airtel Money', card: 'card' }
const PAYMENT_LABELS = {
  unpaid: 'Not paid yet',
  cash_pending: 'Customer chose cash — collect it',
  provider_pending: 'Mobile money payment in progress',
  awaiting_waiter: 'Paid — confirmed by this scan',
  confirmed: 'Payment confirmed',
}
// A "Cash received" tap counts as part of the scan for a short while only.
const CASH_WINDOW_MS = 3 * 60 * 1000

/**
 * Waiter: the tables they look after. Scanning a table's QR code takes a free table,
 * hands them its QR orders, and confirms the payments waiting there; only then does the
 * customer's phone show the payment as confirmed.
 */
export default function MyTables() {
  useLiveRefresh(() => loadTables())
  const { t } = usePreferences()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [tables, setTables] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [scanning, setScanning] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null) // { code, data, at }
  const [scanError, setScanError] = useState('')
  // "Confirm payment" for given tables: only the QR code of one of them is accepted.
  const [expectTables, setExpectTables] = useState(null)
  const handledLink = useRef(false)

  const loadTables = useCallback(async () => {
    try {
      const data = await fetchMyTables()
      setTables(data.tables || [])
      setError('')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadTables()
    const interval = setInterval(loadTables, 10000)
    return () => clearInterval(interval)
  }, [loadTables])

  const submitScan = useCallback(async (code, collectCashFor) => {
    setBusy(true)
    setScanError('')
    try {
      const data = await scanTableCode({ ...code, collectCashFor })
      setResult({ code, data, at: Date.now() })
      loadTables()
    } catch (err) {
      setResult(null)
      setScanError(err.message)
    } finally {
      setBusy(false)
    }
  }, [loadTables])

  const onScanned = useCallback((text) => {
    setScanning(false)
    const code = parseTableCode(text)
    if (!code) {
      setResult(null)
      setScanError(t('That is not a table QR code. Scan the QR code printed on the table.'))
      return
    }
    if (expectTables?.length && !expectTables.includes(String(code.table))) {
      setResult(null)
      setScanError(`${t('That is the QR code of Table')} ${code.table}. ${t('To confirm the payment, scan the QR code on Table')} ${expectTables.join(', ')}.`)
      return
    }
    setExpectTables(null)
    submitScan({ ...code, businessId: code.businessId || user?.businessId, branchId: code.branchId || user?.branchId })
  }, [submitScan, t, user?.businessId, user?.branchId, expectTables])

  // Opens the camera; with `tables`, only those tables' QR codes are accepted.
  const startScan = (tables = null) => {
    setScanError('')
    setExpectTables(tables?.length ? tables.map(String) : null)
    setScanning(true)
  }

  // Opened from a table's QR link while signed in as a waiter (phone camera app): same as a
  // scan. ?scan=1 (from "Scan table to take payment") opens the camera straight away.
  useEffect(() => {
    if (handledLink.current) return
    if (searchParams.get('scan') === '1') {
      handledLink.current = true
      // ?expect=3 ("Confirm payment" for table 3): only that table's QR code is accepted.
      const expected = String(searchParams.get('expect') || '').split(',').filter((n) => /^\d+$/.test(n))
      setSearchParams({}, { replace: true })
      setExpectTables(expected.length ? expected : null)
      setScanning(true)
      return
    }
    const table = searchParams.get('table')
    if (!table) return
    handledLink.current = true
    const code = {
      table,
      businessId: searchParams.get('businessId') || user?.businessId,
      branchId: searchParams.get('branchId') || user?.branchId,
    }
    setSearchParams({}, { replace: true })
    submitScan(code)
  }, [searchParams, setSearchParams, submitScan, user?.businessId, user?.branchId])

  // A waiter sees only the tables assigned to them (the server sends no others).
  const mine = tables.filter((tb) => tb.mine)
  const waitingForMe = mine.reduce((sum, tb) => sum + tb.awaitingConfirmation, 0)
  const cashStillAllowed = result && Date.now() - result.at < CASH_WINDOW_MS

  const renderTable = (tb) => (
    <article key={tb.id} className={`my-table-card${tb.mine ? ' is-mine' : ''}${tb.awaitingConfirmation ? ' needs-scan' : ''}`}>
      <div className="my-table-number">{t('Table')} {tb.tableNumber}</div>
      <div className="my-table-meta">
        <span>{t('Yours')}{tb.assignedVia === 'scan' ? ` · ${t('by scan')}` : tb.assignedVia === 'manager' ? ` · ${t('by manager')}` : ''}</span>
      </div>
      <div className="my-table-stats">
        <span>{tb.activeOrders} {t('open order(s)')}</span>
        {tb.unpaidTotal > 0 && <span>{money(tb.unpaidTotal)} {t('unpaid')}</span>}
      </div>
      {tb.awaitingConfirmation > 0 && (
        <div className="my-table-alert">
          {`${tb.awaitingConfirmation} ${t('payment(s) waiting — scan this table to confirm')}`}
        </div>
      )}
      {tb.awaitingConfirmation > 0 && (
        <button type="button" className="my-table-confirm" onClick={() => startScan([tb.tableNumber])} disabled={busy}>
          📷 {t('Confirm payment')}
        </button>
      )}
    </article>
  )

  return (
    <div className="page waiter-tables">
      <div className="user-page-heading">
        <div>
          <p className="eyebrow">{t('Waiter workspace')}</p>
          <h1>{t('My tables')}</h1>
          <p>{t('Scan a table\'s QR code to take a free table, receive its QR orders and confirm the payments waiting there. The customer sees their payment confirmed only after your scan.')}</p>
        </div>
      </div>

      <div className="my-tables-actions">
        <button type="button" className="my-tables-scan" onClick={() => startScan()} disabled={busy}>
          {busy ? t('Checking the table…') : `📷 ${t('Scan table QR code')}`}
        </button>
        {waitingForMe > 0 && (
          <span className="my-tables-waiting">{waitingForMe} {t('payment(s) waiting for your scan')}</span>
        )}
      </div>

      {scanError && <div className="error-box" role="alert" style={{ marginBottom: 16 }}>{t(scanError)}</div>}

      {result && (
        <section className="section-card scan-result" aria-live="polite">
          <h2 style={{ marginTop: 0 }}>{t('Table')} {result.data.table.tableNumber}</h2>
          <ul className="scan-result-lines">
            {result.data.claimed && <li>✅ {t('This table is now yours. Its QR orders come to you.')}</li>}
            {result.data.ordersReceived > 0 && <li>📥 {result.data.ordersReceived} {t('order(s) of this table are now yours.')}</li>}
            {result.data.confirmed.map((o) => (
              <li key={o.id}>💳 {t('Payment confirmed')}: {t('Order')} {orderNo(o.orderNumber)} — {money(o.total)} ({t(METHOD_LABELS[o.method] || o.method || '')})</li>
            ))}
            {!result.data.claimed && !result.data.ordersReceived && !result.data.confirmed.length && (
              <li>ℹ️ {t('No payments were waiting at this table.')}</li>
            )}
          </ul>
          {result.data.orders.length > 0 && (
            <>
              <h3>{t('Orders at this table')}</h3>
              <ul className="scan-result-orders">
                {result.data.orders.map((o) => (
                  <li key={o.id}>
                    <div>
                      <strong>{t('Order')} {orderNo(o.orderNumber)}</strong> · {money(o.total)}
                      <div className="scan-result-payment">{t(PAYMENT_LABELS[o.paymentState] || o.paymentState)}</div>
                    </div>
                    <OrderStatusBadge status={o.status} />
                    {o.source === 'qr' && o.paymentState === 'unpaid' && o.status !== 'Paid' && cashStillAllowed && (
                      <button
                        type="button"
                        className="pay-action"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm(`${t('Confirm you received')} ${money(o.total)} ${t('in cash for order')} ${orderNo(o.orderNumber)}?`)) {
                            submitScan(result.code, [o.id])
                          }
                        }}
                      >{t('Cash received')}</button>
                    )}
                  </li>
                ))}
              </ul>
              {!cashStillAllowed && result.data.orders.some((o) => o.paymentState === 'unpaid') && (
                <p className="text-sm text-slate-500">{t('To record cash for an unpaid order, scan the table again.')}</p>
              )}
            </>
          )}
          <button type="button" className="secondary-action" onClick={() => navigate('/waiter/orders')}>{t('Go to my orders')}</button>
        </section>
      )}

      {error && <div className="subscription-lock" style={{ padding: 12 }}>{t('Error:')} {t(error)}</div>}

      {loading && !tables.length ? (
        <p>{t('Loading tables…')}</p>
      ) : !mine.length ? (
        <p>{t('You have no tables yet. Scan a free table\'s QR code, or ask a manager to give you tables.')}</p>
      ) : (
        <>
          <h2 className="my-tables-heading">{t('My tables')} ({mine.length})</h2>
          <div className="my-tables-grid">{mine.map(renderTable)}</div>
        </>
      )}

      {scanning && (
        <QRScanner
          onResult={onScanned}
          onClose={() => { setScanning(false); setExpectTables(null) }}
          title={expectTables?.length ? `${t('Scan the QR code on Table')} ${expectTables.join(', ')}` : undefined}
        />
      )}
    </div>
  )
}
