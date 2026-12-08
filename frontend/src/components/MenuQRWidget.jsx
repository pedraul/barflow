import React, { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import QRCode from '../QRCode'
import { buildTableMenuUrl } from '../config/tableMenuUrl'
import { assignTableWaiter, fetchManagedTables, fetchMyTables, fetchTableWaiters } from '../api/endpoints'
import { usePreferences } from '../context/PreferencesContext'
import { useLiveRefresh } from '../live/liveUpdates'
import './MenuQRWidget.css'

// A table added within this time is marked "New" for the manager.
const NEW_FOR_MS = 24 * 60 * 60 * 1000

/**
 * Table QR codes on "My account".
 *  - mode "mine" (waiters): only the QR codes of the tables assigned to the signed-in waiter.
 *  - mode "manage" (managers, owners): every table of the branch, newly added ones included,
 *    each with a waiter picker (waiters on shift listed first).
 */
export default function MenuQRWidget({
  embedded = false,
  mode = 'mine',
  businessId,
  branchId,
  branchName,
  businessSlug,
  addTablesPath,
}) {
  const { t } = usePreferences()
  const managing = mode === 'manage'
  const [printError, setPrintError] = useState('')
  const [printSelection, setPrintSelection] = useState(null)
  const [tables, setTables] = useState([])
  const [waiters, setWaiters] = useState([])
  const [branchTableCount, setBranchTableCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [savingId, setSavingId] = useState(null)
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    if (managing && (!branchId || branchId === 'all')) {
      setTables([])
      return
    }
    setLoading(true)
    setLoadError('')
    try {
      if (managing) {
        const [rows, waiterRows] = await Promise.all([fetchManagedTables(branchId), fetchTableWaiters(branchId).catch(() => [])])
        setTables(rows || [])
        setWaiters(waiterRows || [])
      } else {
        // The server sends a waiter only their own tables.
        const data = await fetchMyTables()
        setTables((data.tables || []).map((table) => ({ ...table, branchId: data.branchId, branchName: data.branchName })))
        setBranchTableCount(Number(data.branchTableCount) || 0)
      }
    } catch (error) {
      setLoadError(error.response?.data?.error || error.message || t('Could not load table QR codes.'))
    } finally {
      setLoading(false)
    }
  }, [managing, branchId, t])

  useEffect(() => { load() }, [load])
  // Tables a manager adds (and assignments) show up here without reloading the page.
  useLiveRefresh(() => load())

  const sorted = [...tables].sort((left, right) => Number(left.tableNumber) - Number(right.tableNumber))
  const isNew = (table) => {
    const created = table.createdAt ? new Date(table.createdAt).getTime() : NaN
    return Number.isFinite(created) && Date.now() - created < NEW_FOR_MS
  }
  const withoutWaiter = sorted.filter((table) => !table.waiterId).length
  const newCount = sorted.filter(isNew).length

  const getTableUrl = (table) => buildTableMenuUrl({
    tableNumber: table.tableNumber,
    businessId,
    branchId: table.branchId || branchId,
    businessSlug,
  })

  const assign = async (table, waiterId) => {
    setSavingId(table.id)
    setLoadError('')
    setMessage('')
    try {
      const updated = await assignTableWaiter(table.id, waiterId || null, branchId)
      setTables((current) => current.map((item) => (item.id === table.id
        ? { ...item, waiterId: updated.waiterId, waiterName: updated.waiterName, assignedVia: updated.assignedVia }
        : item)))
      setMessage(updated.waiterId
        ? `${t('Table')} ${table.tableNumber} ${t('is now looked after by')} ${updated.waiterName}.`
        : `${t('Table')} ${table.tableNumber} ${t('has no waiter now. The next waiter to scan it takes it.')}`)
      fetchTableWaiters(branchId).then(setWaiters).catch(() => {})
    } catch (error) {
      setLoadError(error.response?.data?.error || error.message || t('Could not change the waiter.'))
    } finally {
      setSavingId(null)
    }
  }

  useEffect(() => {
    if (!printSelection) return undefined

    let frameId
    const stopPrinting = () => {
      document.body.classList.remove('account-qr-printing')
      setPrintSelection(null)
    }

    document.body.classList.add('account-qr-printing')
    window.addEventListener('afterprint', stopPrinting)
    frameId = window.requestAnimationFrame(() => {
      try {
        window.print()
      } catch (error) {
        stopPrinting()
        setPrintError(`${t('Could not open the print dialog:')} ${error.message}`)
      }
    })

    return () => {
      window.cancelAnimationFrame(frameId)
      window.removeEventListener('afterprint', stopPrinting)
      document.body.classList.remove('account-qr-printing')
    }
  }, [printSelection])

  const printTables = (selectedTables) => {
    setPrintError('')
    setPrintSelection(selectedTables)
  }

  const waiterLabel = (waiter) => `${waiter.name}${waiter.onShift ? ` • ${t('on shift')}` : ''}${waiter.tables ? ` (${waiter.tables} ${t('table(s)')})` : ''}`

  return (
    <div className={`menu-qr-widget${embedded ? ' menu-qr-widget--embedded' : ''}`}>
      {loading && !sorted.length && <p role="status" className="account-table-qr-note">{t('Loading tables…')}</p>}
      {loadError && <p role="alert" className="error-box">{t(loadError)}</p>}
      {message && <p role="status" className="success-box">{message}</p>}

      {managing && sorted.length > 0 && (
        <p className="account-table-qr-summary">
          {sorted.length} {t('table(s)')}
          {withoutWaiter > 0 && <> · <strong>{withoutWaiter} {t('without a waiter')}</strong></>}
          {newCount > 0 && <> · {newCount} {t('new')}</>}
          {waiters.length > 0 && <> · {waiters.filter((w) => w.onShift).length} {t('waiter(s) on shift')}</>}
        </p>
      )}

      {!loading && !loadError && !sorted.length && (
        <p className="account-table-qr-note">
          {managing
            ? t('This branch has no tables yet.')
            : branchTableCount
              ? t('You have no tables yet. Scan a free table\'s QR code, or ask a manager to give you tables.')
              : t('No tables have been added for this branch yet. Ask a manager to add them.')}
        </p>
      )}

      {sorted.length > 0 && (
        <div className="account-table-qr-grid">
          {sorted.map((table) => (
            <article className={`account-table-qr-card${managing && !table.waiterId ? ' needs-waiter' : ''}`} key={table.id || table.tableNumber}>
              <strong>{t('CLIENT TABLE')} {table.tableNumber}</strong>
              {managing && (isNew(table) || !table.waiterId) && (
                <div className="account-table-qr-badges">
                  {isNew(table) && <em className="qr-badge qr-badge-new">{t('New')}</em>}
                  {!table.waiterId && <em className="qr-badge qr-badge-free">{t('No waiter yet')}</em>}
                </div>
              )}
              <QRCode
                value={getTableUrl(table)}
                size={180}
                level="M"
                ariaLabel={`${t('QR code for CLIENT TABLE')} ${table.tableNumber}`}
              />
              {(table.branchName || branchName) && <span>{table.branchName || branchName}</span>}
              {managing && (
                <label className="account-table-qr-waiter">
                  <span>{t('Waiter')}</span>
                  <select
                    value={table.waiterId || ''}
                    onChange={(event) => assign(table, event.target.value)}
                    disabled={savingId === table.id}
                    aria-label={`${t('Waiter for table')} ${table.tableNumber}`}
                  >
                    <option value="">{t('— No waiter —')}</option>
                    {table.waiterId && !waiters.some((w) => w.id === table.waiterId) && (
                      <option value={table.waiterId}>{table.waiterName}</option>
                    )}
                    {waiters.map((waiter) => <option key={waiter.id} value={waiter.id}>{waiterLabel(waiter)}</option>)}
                  </select>
                </label>
              )}
              <button type="button" onClick={() => printTables([table])}>
                {t('Print CLIENT TABLE')} {table.tableNumber}
              </button>
            </article>
          ))}
        </div>
      )}

      {sorted.length > 1 && (
        <button type="button" className="account-table-qr-print-all" onClick={() => printTables(sorted)}>
          {managing ? t('Print QR codes for all tables') : t('Print QR codes of my tables')}
        </button>
      )}
      {printError && <p role="alert" className="error-box">{printError}</p>}
      {printSelection && createPortal(
        <div className="account-table-qr-print-area">
          <div className="account-table-qr-print-grid">
            {printSelection.map((table) => (
              <article className="account-table-qr-print-card" key={table.id || table.tableNumber}>
                <strong>{t('CLIENT TABLE')} {table.tableNumber}</strong>
                <QRCode value={getTableUrl(table)} size={190} level="M" />
                {(table.branchName || branchName) && <span>{table.branchName || branchName}</span>}
              </article>
            ))}
          </div>
        </div>,
        document.body
      )}
      {managing && addTablesPath && (
        <p className="account-table-qr-note">
          {t('New tables are added in')}{' '}
          <Link to={addTablesPath}>{t('table management')}</Link>{' '}
          {t('and appear here at once, ready to give to a waiter.')}
        </p>
      )}
    </div>
  )
}
