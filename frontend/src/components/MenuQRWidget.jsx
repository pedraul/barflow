import React, { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import QRCode from '../QRCode'
import { buildTableMenuUrl } from '../config/tableMenuUrl'
import { assignTableWaiterByNumber, fetchManagedTables, fetchMyTables, fetchTableWaiters } from '../api/endpoints'
import { usePreferences } from '../context/PreferencesContext'
import { useLiveRefresh } from '../live/liveUpdates'
import './MenuQRWidget.css'

// Tables 1–100 of every branch are ready-made: their QR codes work without adding the tables
// first (the server registers one when it gets a waiter or a waiter scans it).
const READY_MADE_TABLES = 100
// A table added (above 100) within this time is marked "New" for the manager.
const NEW_FOR_MS = 24 * 60 * 60 * 1000

/**
 * Table QR codes on "My account".
 *  - mode "mine" (waiters): only the QR codes of the tables assigned to the signed-in waiter.
 *  - mode "manage" (managers, owners): every table of the branch (the ready-made tables 1–100
 *    and the ones added in table management), each with a waiter picker (waiters on shift first).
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
  const [loadedFor, setLoadedFor] = useState(null)
  const [waiters, setWaiters] = useState([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [savingNumber, setSavingNumber] = useState(null)
  const [message, setMessage] = useState('')
  const [filter, setFilter] = useState('all')

  const load = useCallback(async () => {
    if (managing && (!branchId || branchId === 'all')) {
      setTables([])
      setLoadedFor(null)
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
      }
      setLoadedFor(managing ? branchId : 'mine')
    } catch (error) {
      setLoadError(error.response?.data?.error || error.message || t('Could not load table QR codes.'))
    } finally {
      setLoading(false)
    }
  }, [managing, branchId, t])

  useEffect(() => { load() }, [load])
  // Tables a manager adds (and assignments) show up here without reloading the page.
  useLiveRefresh(() => load())

  const loaded = loadedFor === (managing ? branchId : 'mine')
  let sorted = []
  if (loaded && managing) {
    // Every ready-made table, with its saved details once it has been used, then added ones.
    const registered = new Map(tables.map((table) => [Number(table.tableNumber), table]))
    sorted = Array.from({ length: READY_MADE_TABLES }, (_, index) => registered.get(index + 1) || { tableNumber: index + 1 })
      .concat(tables.filter((table) => Number(table.tableNumber) > READY_MADE_TABLES))
  } else if (loaded) {
    sorted = [...tables]
  }
  sorted.sort((left, right) => Number(left.tableNumber) - Number(right.tableNumber))

  const isNew = (table) => {
    if (Number(table.tableNumber) <= READY_MADE_TABLES) return false
    const created = table.createdAt ? new Date(table.createdAt).getTime() : NaN
    return Number.isFinite(created) && Date.now() - created < NEW_FOR_MS
  }
  const filters = {
    all: () => true,
    free: (table) => !table.waiterId,
    taken: (table) => Boolean(table.waiterId),
    new: isNew,
  }
  const counts = Object.fromEntries(Object.entries(filters).map(([key, test]) => [key, sorted.filter(test).length]))
  // A filter that no longer matches anything (the last free table was just given) shows all.
  const shownFilter = managing && counts[filter] ? filter : 'all'
  const shown = sorted.filter(filters[shownFilter])
  const onShift = waiters.filter((waiter) => waiter.onShift).length

  const getTableUrl = (table) => buildTableMenuUrl({
    tableNumber: table.tableNumber,
    businessId,
    branchId: table.branchId || branchId,
    businessSlug,
  })

  const assign = async (table, waiterId) => {
    const number = Number(table.tableNumber)
    setSavingNumber(number)
    setLoadError('')
    setMessage('')
    try {
      const updated = await assignTableWaiterByNumber(number, waiterId || null, branchId)
      const changes = { waiterId: updated.waiterId, waiterName: updated.waiterName, assignedVia: updated.assignedVia }
      setTables((current) => {
        if (current.some((item) => Number(item.tableNumber) === number)) {
          return current.map((item) => (Number(item.tableNumber) === number ? { ...item, ...changes, id: item.id || updated.id } : item))
        }
        // A ready-made table used for the first time is now saved for the branch.
        return updated.id
          ? [...current, { id: updated.id, tableNumber: number, branchId: updated.branchId, createdAt: updated.createdAt, ...changes }]
          : current
      })
      setMessage(updated.waiterId
        ? `${t('Table')} ${number} ${t('is now looked after by')} ${updated.waiterName}.`
        : `${t('Table')} ${number} ${t('has no waiter now. The next waiter to scan it takes it.')}`)
      fetchTableWaiters(branchId).then(setWaiters).catch(() => {})
    } catch (error) {
      setLoadError(error.response?.data?.error || error.message || t('Could not change the waiter.'))
    } finally {
      setSavingNumber(null)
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
  const filterLabels = { all: t('All'), free: t('Without a waiter'), taken: t('With a waiter'), new: t('New') }

  return (
    <div className={`menu-qr-widget${embedded ? ' menu-qr-widget--embedded' : ''}`}>
      {loading && !sorted.length && <p role="status" className="account-table-qr-note">{t('Loading tables…')}</p>}
      {loadError && <p role="alert" className="error-box">{t(loadError)}</p>}
      {message && <p role="status" className="success-box">{message}</p>}

      {managing && sorted.length > 0 && (
        <div className="qr-pick-row" role="group" aria-label={t('Tables')}>
          {Object.keys(filters).filter((key) => key === 'all' || counts[key] > 0).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={shownFilter === key}
              className={`qr-pick${shownFilter === key ? ' is-active' : ''}${key === 'free' ? ' is-free' : ''}`}
              onClick={() => setFilter(key)}
            >
              {filterLabels[key]} <b>{counts[key]}</b>
            </button>
          ))}
          {waiters.length > 0 && <span className="qr-onshift-note">{onShift} {t('waiter(s) on shift')}</span>}
        </div>
      )}

      {!loading && !loadError && loaded && !sorted.length && (
        <p className="account-table-qr-note">
          {managing
            ? t('This branch has no tables yet.')
            : t('You have no tables yet. Scan a free table\'s QR code, or ask a manager to give you tables.')}
        </p>
      )}

      {shown.length > 0 && (
        <div className="account-table-qr-grid">
          {shown.map((table) => (
            <article className={`account-table-qr-card${managing && isNew(table) && !table.waiterId ? ' needs-waiter' : ''}`} key={table.id || `table-${table.tableNumber}`}>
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
                    disabled={savingNumber === Number(table.tableNumber)}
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

      {shown.length > 1 && (
        <button type="button" className="account-table-qr-print-all" onClick={() => printTables(shown)}>
          {!managing
            ? t('Print QR codes of my tables')
            : shownFilter === 'all' ? t('Print QR codes for all tables') : t('Print the QR codes shown')}
        </button>
      )}
      {printError && <p role="alert" className="error-box">{printError}</p>}
      {printSelection && createPortal(
        <div className="account-table-qr-print-area">
          <div className="account-table-qr-print-grid">
            {printSelection.map((table) => (
              <article className="account-table-qr-print-card" key={table.id || `table-${table.tableNumber}`}>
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
          {t('Tables above 100 are added in')}{' '}
          <Link to={addTablesPath}>{t('table management')}</Link>{' '}
          {t('and appear here at once, ready to give to a waiter.')}
        </p>
      )}
    </div>
  )
}
