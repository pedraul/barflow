import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { assignTableWaiter, fetchManagedTables, fetchTableWaiters } from '../../api/endpoints'
import { useAuth } from '../../context/AuthContext'
import { useOwner } from '../../context/OwnerContext'
import { usePreferences } from '../../context/PreferencesContext'
import useMyGrants from '../../hooks/useMyGrants'
import { useLiveRefresh } from '../../live/liveUpdates'
import './TableWaitersPage.css'

const day = (value) => {
  const date = value ? new Date(value) : null
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
    : ''
}

/**
 * Manager / owner: give each table of a branch to a waiter. QR orders placed at a table go
 * to its waiter, who confirms the table's payments by scanning it. A table without a waiter
 * goes to the first waiter who scans it.
 */
export default function TableWaitersPage({ tablesPath = '/operator/qr-codes' }) {
  useLiveRefresh(() => load())
  const { t } = usePreferences()
  const { user } = useAuth()
  const { activeBranchId, branches, setActiveBranchId, fetchBranches } = useOwner()
  const isOwner = String(user?.role || '').toLowerCase() === 'owner'
  const branchId = isOwner ? activeBranchId : user?.branchId
  const hasBranch = Boolean(branchId) && branchId !== 'all'
  const { has: hasGrant } = useMyGrants()
  const mayAddTables = isOwner || hasGrant('manage_tables')

  const [tables, setTables] = useState([])
  const [waiters, setWaiters] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [savingId, setSavingId] = useState(null)
  const [bulkWaiter, setBulkWaiter] = useState('')
  const [bulkBusy, setBulkBusy] = useState(false)

  useEffect(() => {
    if (isOwner && !branches.length) fetchBranches().catch(() => {})
  }, [isOwner, branches.length, fetchBranches])

  const load = useCallback(async () => {
    if (!hasBranch) {
      setTables([])
      setWaiters([])
      setLoading(false)
      return
    }
    try {
      const [tableRows, waiterRows] = await Promise.all([fetchManagedTables(branchId), fetchTableWaiters(branchId)])
      setTables(tableRows)
      setWaiters(waiterRows)
      setError('')
    } catch (err) {
      setError(err.response?.data?.error || err.message || t('Could not load tables.'))
    } finally {
      setLoading(false)
    }
  }, [branchId, hasBranch, t])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  const freeTables = useMemo(() => tables.filter((table) => !table.waiterId), [tables])
  const tablesOf = useMemo(() => {
    const map = new Map()
    for (const table of tables) {
      if (!table.waiterId) continue
      if (!map.has(table.waiterId)) map.set(table.waiterId, [])
      map.get(table.waiterId).push(table.tableNumber)
    }
    return map
  }, [tables])

  const assign = async (table, waiterId) => {
    setSavingId(table.id)
    setError('')
    setMessage('')
    try {
      const updated = await assignTableWaiter(table.id, waiterId || null, branchId)
      setTables((current) => current.map((item) => (item.id === table.id
        ? { ...item, waiterId: updated.waiterId, waiterName: updated.waiterName, assignedVia: updated.assignedVia, assignedBy: user?.name || '', assignedAt: new Date().toISOString() }
        : item)))
      setMessage(updated.waiterId
        ? `${t('Table')} ${table.tableNumber} ${t('is now looked after by')} ${updated.waiterName}.${updated.ordersHandedOver ? ` ${updated.ordersHandedOver} ${t('open order(s) moved to them.')}` : ''}`
        : `${t('Table')} ${table.tableNumber} ${t('has no waiter now. The next waiter to scan it takes it.')}`)
    } catch (err) {
      setError(err.response?.data?.error || err.message || t('Could not change the waiter.'))
    } finally {
      setSavingId(null)
    }
  }

  const assignAllFree = async () => {
    if (!bulkWaiter || !freeTables.length) return
    const waiter = waiters.find((w) => w.id === bulkWaiter)
    setBulkBusy(true)
    setError('')
    setMessage('')
    let done = 0
    try {
      for (const table of freeTables) {
        await assignTableWaiter(table.id, bulkWaiter, branchId)
        done += 1
      }
      setMessage(`${done} ${t('free table(s) given to')} ${waiter?.name || t('the waiter')}.`)
    } catch (err) {
      setError(`${done ? `${done} ${t('table(s) assigned, then:')} ` : ''}${err.response?.data?.error || err.message}`)
    } finally {
      setBulkBusy(false)
      setBulkWaiter('')
      load()
    }
  }

  return (
    <div className="page table-waiters-page">
      <div className="user-page-heading">
        <div>
          <p className="eyebrow">{t('Tables')}</p>
          <h1>{t('Assign tables to waiters')}</h1>
          <p>{t('Choose the waiter for each table. Orders customers place with a table\'s QR code go to its waiter, who confirms the table\'s payments by scanning it. A table without a waiter goes to the first waiter who scans it.')}</p>
        </div>
      </div>

      {isOwner && (
        <label className="tw-branch">
          {t('Branch')}
          <select value={activeBranchId || 'all'} onChange={(event) => setActiveBranchId(event.target.value)}>
            <option value="all">{t('Select a branch')}</option>
            {branches.filter((b) => b.isActive !== false).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      )}

      {!hasBranch ? (
        <p className="tw-note">{t('Select a branch to see its tables.')}</p>
      ) : loading && !tables.length ? (
        <p className="tw-note">{t('Loading tables…')}</p>
      ) : (
        <>
          {error && <p className="error-box" role="alert">{t(error)}</p>}
          {message && <p className="success-box" role="status">{message}</p>}

          {!tables.length ? (
            <div className="tw-empty">
              <strong>{t('This branch has no tables yet.')}</strong>
              <p>{mayAddTables
                ? t('Add the tables first on Tables & QR Codes, then come back here to give them to waiters.')
                : t('Ask the owner to add the tables, or to grant you the “Add tables” access.')}</p>
              <Link to={tablesPath} className="pay-action" style={{ textDecoration: 'none' }}>{t('Go to Tables & QR Codes')}</Link>
            </div>
          ) : (
            <>
              <section className="tw-waiters" aria-label={t('Waiters')}>
                {!waiters.length && (
                  <p className="tw-note">{t('No active waiters in this branch yet. Create waiter accounts first; then you can give them tables.')}</p>
                )}
                {waiters.map((waiter) => {
                  const numbers = tablesOf.get(waiter.id) || []
                  return (
                    <div key={waiter.id} className="tw-waiter">
                      <strong>{waiter.name}</strong>
                      <span>{numbers.length ? `${t('Tables')} ${numbers.sort((a, b) => a - b).join(', ')}` : t('No tables yet')}</span>
                    </div>
                  )
                })}
                <div className="tw-waiter tw-waiter-free">
                  <strong>{t('Free tables')}</strong>
                  <span>{freeTables.length ? freeTables.map((tb) => tb.tableNumber).join(', ') : t('None')}</span>
                </div>
              </section>

              {freeTables.length > 0 && waiters.length > 0 && (
                <div className="tw-bulk">
                  <span>{t('Give every free table to')}</span>
                  <select value={bulkWaiter} onChange={(event) => setBulkWaiter(event.target.value)} aria-label={t('Waiter')}>
                    <option value="">{t('Choose a waiter')}</option>
                    {waiters.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                  <button type="button" className="pay-action" disabled={!bulkWaiter || bulkBusy} onClick={assignAllFree}>
                    {bulkBusy ? t('Assigning…') : `${t('Assign')} ${freeTables.length}`}
                  </button>
                </div>
              )}

              <div className="tw-grid">
                {tables.map((table) => (
                  <article key={table.id} className={`tw-table${table.waiterId ? ' is-assigned' : ''}`}>
                    <div className="tw-table-number">{t('Table')} {table.tableNumber}</div>
                    <label className="tw-table-select">
                      <span>{t('Waiter')}</span>
                      <select
                        value={table.waiterId || ''}
                        onChange={(event) => assign(table, event.target.value)}
                        disabled={savingId === table.id || bulkBusy}
                        aria-label={`${t('Waiter for table')} ${table.tableNumber}`}
                      >
                        <option value="">{t('— No waiter —')}</option>
                        {table.waiterId && !waiters.some((w) => w.id === table.waiterId) && (
                          <option value={table.waiterId}>{table.waiterName}</option>
                        )}
                        {waiters.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                      </select>
                    </label>
                    <small className="tw-table-info">
                      {savingId === table.id
                        ? t('Saving…')
                        : table.waiterId
                          ? `${table.assignedVia === 'scan' ? t('Taken by scanning the table') : `${t('Assigned by')} ${table.assignedBy || t('a manager')}`}${table.assignedAt ? ` · ${day(table.assignedAt)}` : ''}`
                          : t('The first waiter to scan it takes it')}
                    </small>
                  </article>
                ))}
              </div>
            </>
          )}
        </>
      )}

      <p className="tw-note">
        <Link to={tablesPath}>{t('Add tables or print their QR codes on Tables & QR Codes')}</Link>
      </p>
    </div>
  )
}
