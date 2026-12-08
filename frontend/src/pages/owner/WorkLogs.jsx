import React, { useCallback, useEffect, useMemo, useState } from 'react'
import Papa from 'papaparse'
import { fetchWorkLog } from '../../api/endpoints'
import { useOwner } from '../../context/OwnerContext'
import { usePreferences } from '../../context/PreferencesContext'
import { STAGE_LABELS, STATION_LABELS, formatDuration } from '../../utils/orderWork'
import { useLiveRefresh } from '../../live/liveUpdates'

const PERIODS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: 'Last 7 days' },
  { key: 'month', label: 'Last 30 days' },
  { key: 'custom', label: 'Custom dates' },
]

const STAGES = ['preparing', 'serving', 'payment', 'taken', 'assigned']
const STATIONS = ['kitchen', 'bar', 'waiter', 'operator']
const orderNo = (n) => String(n ?? 0).padStart(3, '0')
const dateInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)

function periodRange(period, customFrom, customTo) {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  if (period === 'today') return { from: start, to: new Date() }
  if (period === 'yesterday') {
    const from = new Date(start)
    from.setDate(from.getDate() - 1)
    return { from, to: new Date(start.getTime() - 1) }
  }
  if (period === 'week') { start.setDate(start.getDate() - 6); return { from: start, to: new Date() } }
  if (period === 'month') { start.setDate(start.getDate() - 29); return { from: start, to: new Date() } }
  const from = customFrom ? new Date(`${customFrom}T00:00:00`) : start
  const to = customTo ? new Date(`${customTo}T23:59:59.999`) : new Date()
  return { from, to }
}

const fmt = (iso) => (iso ? new Date(iso).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—')
const tableText = (e, t) => (e.tableNumber ? `${t('Table')} ${e.tableNumber}` : e.tableName || '—')

/**
 * Owner: the order work log — which worker worked on which order, at which stage (taking it,
 * preparing it at the kitchen / bar, delivering it, confirming its payment), when, and for
 * how long. With a summary per worker.
 */
export default function WorkLogs() {
  useLiveRefresh(() => load())
  const { t } = usePreferences()
  const { activeBranchId } = useOwner()
  const [period, setPeriod] = useState('today')
  const [customFrom, setCustomFrom] = useState(() => dateInput(new Date()))
  const [customTo, setCustomTo] = useState(() => dateInput(new Date()))
  const [userId, setUserId] = useState('')
  const [stage, setStage] = useState('')
  const [station, setStation] = useState('')
  const [data, setData] = useState({ entries: [], summary: [], workers: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    const { from, to } = periodRange(period, customFrom, customTo)
    try {
      const result = await fetchWorkLog({
        from: from.toISOString(),
        to: to.toISOString(),
        branchId: activeBranchId,
        userId: userId || undefined,
        stage: stage || undefined,
        station: station || undefined,
      })
      setData(result)
      setError(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [period, customFrom, customTo, activeBranchId, userId, stage, station])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  const stageLabel = (s) => t(STAGE_LABELS[s] || s)
  const stationLabel = (s) => t(STATION_LABELS[s] || s)

  const exportCsv = () => {
    const csv = Papa.unparse(data.entries.map((e) => ({
      Worker: e.userName,
      Role: e.userRole,
      Station: e.station,
      Stage: STAGE_LABELS[e.stage] || e.stage,
      Order: orderNo(e.orderNumber),
      Table: e.tableNumber || e.tableName || '',
      Items: e.items,
      Started: e.startedAt,
      Finished: e.endedAt || 'in progress',
      'Duration (min)': (e.seconds / 60).toFixed(1),
      Branch: e.branchName,
      Note: e.note,
    })))
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `work-log-${dateInput(new Date())}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }

  const totals = useMemo(() => {
    const prep = data.entries.filter((e) => e.stage === 'preparing' && !e.inProgress)
    const serve = data.entries.filter((e) => e.stage === 'serving')
    const avg = (list) => (list.length ? (list.reduce((s, e) => s + e.seconds, 0) / list.length) * 1000 : null)
    return {
      orders: new Set(data.entries.map((e) => e.orderId)).size,
      workers: data.summary.length,
      avgPrep: avg(prep),
      avgPickup: avg(serve),
      inProgress: data.entries.filter((e) => e.inProgress).length,
    }
  }, [data])

  const cell = { padding: '8px 10px', borderBottom: '1px solid var(--border, #e2e8f0)', verticalAlign: 'top' }

  return (
    // minmax(0, 1fr): the wide tables scroll inside their box instead of widening the page.
    <div className="page work-logs-page" style={{ gridTemplateColumns: 'minmax(0, 1fr)', minWidth: 0 }}>
      <div className="user-page-heading">
        <div>
          <p className="eyebrow">{t('Reports & Logs')}</p>
          <h1>{t('Work logs')}</h1>
          <p>{t('Who worked on which order, at which stage, when and for how long: kitchen and bar preparation, waiters taking, delivering and confirming payment.')}</p>
        </div>
      </div>

      <section className="section-card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
          <label style={labelStyle}>{t('Period')}
            <select value={period} onChange={(e) => setPeriod(e.target.value)} style={inputStyle}>
              {PERIODS.map((p) => <option key={p.key} value={p.key}>{t(p.label)}</option>)}
            </select>
          </label>
          {period === 'custom' && (
            <>
              <label style={labelStyle}>{t('From')}
                <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} style={inputStyle} />
              </label>
              <label style={labelStyle}>{t('To')}
                <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} style={inputStyle} />
              </label>
            </>
          )}
          <label style={labelStyle}>{t('Worker')}
            <select value={userId} onChange={(e) => setUserId(e.target.value)} style={inputStyle}>
              <option value="">{t('All workers')}</option>
              {data.workers.map((w) => <option key={w.id} value={w.id}>{w.name} ({t(w.role)})</option>)}
            </select>
          </label>
          <label style={labelStyle}>{t('Stage')}
            <select value={stage} onChange={(e) => setStage(e.target.value)} style={inputStyle}>
              <option value="">{t('All stages')}</option>
              {STAGES.map((s) => <option key={s} value={s}>{stageLabel(s)}</option>)}
            </select>
          </label>
          <label style={labelStyle}>{t('Station')}
            <select value={station} onChange={(e) => setStation(e.target.value)} style={inputStyle}>
              <option value="">{t('All stations')}</option>
              {STATIONS.map((s) => <option key={s} value={s}>{stationLabel(s)}</option>)}
            </select>
          </label>
          <button type="button" className="secondary-action" style={{ padding: '10px 16px' }} onClick={() => { setLoading(true); load() }}>{t('Refresh')}</button>
          <button type="button" className="pay-action" style={{ padding: '10px 16px' }} onClick={exportCsv} disabled={!data.entries.length}>{t('Export CSV')}</button>
        </div>
      </section>

      {error && <div className="subscription-lock" style={{ padding: 12, marginBottom: 16 }}>{t('Error:')} {t(error)}</div>}

      <div className="user-info-grid">
        <div className="summary-card"><strong>{totals.orders}</strong><span>{t('Orders worked on')}</span></div>
        <div className="summary-card"><strong>{totals.workers}</strong><span>{t('Workers')}</span></div>
        <div className="summary-card"><strong>{totals.avgPrep == null ? '—' : formatDuration(totals.avgPrep)}</strong><span>{t('Average preparation time')}</span></div>
        <div className="summary-card"><strong>{totals.avgPickup == null ? '—' : formatDuration(totals.avgPickup)}</strong><span>{t('Average pickup time')}</span></div>
      </div>

      <section className="section-card" style={{ marginBottom: 16 }}>
        <h2 style={{ marginTop: 0 }}>{t('By worker')}</h2>
        {loading && !data.summary.length ? <p>{t('Loading…')}</p> : !data.summary.length ? <p>{t('No work recorded for these filters.')}</p> : (
          <div className="user-table-wrap">
            <table className="user-table">
              <thead>
                <tr>
                  <th>{t('Worker')}</th>
                  <th>{t('Role')}</th>
                  <th style={{ textAlign: 'right' }}>{t('Orders')}</th>
                  <th style={{ textAlign: 'right' }}>{t('Prepared')}</th>
                  <th style={{ textAlign: 'right' }}>{t('Avg. preparation')}</th>
                  <th style={{ textAlign: 'right' }}>{t('Delivered')}</th>
                  <th style={{ textAlign: 'right' }}>{t('Avg. pickup')}</th>
                  <th style={{ textAlign: 'right' }}>{t('Payments confirmed')}</th>
                  <th style={{ textAlign: 'right' }}>{t('Orders taken')}</th>
                </tr>
              </thead>
              <tbody>
                {data.summary.map((w) => {
                  const st = w.stages || {}
                  return (
                    <tr key={w.userId || w.userName}>
                      <td style={{ fontWeight: 700 }}>
                        <button type="button" onClick={() => w.userId && setUserId(w.userId)} style={{ background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', cursor: w.userId ? 'pointer' : 'default', textDecoration: w.userId ? 'underline' : 'none' }}>
                          {w.userName}
                        </button>
                      </td>
                      <td style={{ textTransform: 'capitalize' }}>{t(w.userRole)}</td>
                      <td style={{ textAlign: 'right' }}>{w.orders}</td>
                      <td style={{ textAlign: 'right' }}>{st.preparing?.finished || 0}{st.preparing?.inProgress ? ` (+${st.preparing.inProgress} ${t('now')})` : ''}</td>
                      <td style={{ textAlign: 'right' }}>{st.preparing?.finished ? formatDuration(st.preparing.averageSeconds * 1000) : '—'}</td>
                      <td style={{ textAlign: 'right' }}>{st.serving?.count || 0}</td>
                      <td style={{ textAlign: 'right' }}>{st.serving?.finished ? formatDuration(st.serving.averageSeconds * 1000) : '—'}</td>
                      <td style={{ textAlign: 'right' }}>{st.payment?.finished || 0}{st.payment?.inProgress ? ` (+${st.payment.inProgress} ${t('waiting')})` : ''}</td>
                      <td style={{ textAlign: 'right' }}>{st.taken?.count || 0}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="section-card">
        <h2 style={{ marginTop: 0 }}>{t('Log')} <span style={{ fontWeight: 400, fontSize: 14 }}>({data.entries.length}{data.truncated ? '+' : ''})</span></h2>
        {totals.inProgress > 0 && <p style={{ marginTop: 0 }}>{totals.inProgress} {t('still in progress (their time keeps counting).')}</p>}
        {loading && !data.entries.length ? <p>{t('Loading…')}</p> : !data.entries.length ? <p>{t('No work recorded for these filters.')}</p> : (
          <div className="user-table-wrap">
            <table className="user-table">
              <thead>
                <tr>
                  <th>{t('Worker')}</th>
                  <th>{t('Stage')}</th>
                  <th>{t('Order')}</th>
                  <th>{t('Table')}</th>
                  <th>{t('Items')}</th>
                  <th>{t('Started')}</th>
                  <th>{t('Finished')}</th>
                  <th style={{ textAlign: 'right' }}>{t('Time spent')}</th>
                </tr>
              </thead>
              <tbody>
                {data.entries.map((e) => {
                  const instant = ['taken', 'assigned'].includes(e.stage)
                  return (
                    <tr key={e.id}>
                      <td style={cell}>
                        <strong>{e.userName || '—'}</strong>
                        <div style={{ fontSize: 12, opacity: 0.75 }}>{stationLabel(e.station)}{e.userRole && e.userRole !== e.station ? ` · ${t(e.userRole)}` : ''}</div>
                      </td>
                      <td style={cell}>
                        {stageLabel(e.stage)}
                        {e.note && <div style={{ fontSize: 12, opacity: 0.75 }}>{e.note}</div>}
                      </td>
                      <td style={cell}>
                        {orderNo(e.orderNumber)}
                        <div style={{ fontSize: 12, opacity: 0.75 }}>{t(e.orderStatus)}{e.branchName ? ` · ${e.branchName}` : ''}</div>
                      </td>
                      <td style={cell}>{tableText(e, t)}</td>
                      <td style={{ ...cell, maxWidth: 260 }}>{e.items || '—'}</td>
                      <td style={cell}>{fmt(e.startedAt)}</td>
                      <td style={cell}>{instant ? '—' : e.inProgress ? <em>{t('in progress')}</em> : fmt(e.endedAt)}</td>
                      <td style={{ ...cell, textAlign: 'right', fontWeight: 700 }}>{instant ? '—' : formatDuration(e.seconds * 1000)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

const labelStyle = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, fontWeight: 600 }
const inputStyle = { padding: '9px 10px', borderRadius: 8, border: '1px solid var(--border, #cbd5e1)', fontSize: 14, minWidth: 140 }
