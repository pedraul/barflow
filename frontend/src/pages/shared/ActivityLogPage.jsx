import React, { useCallback, useEffect, useState } from 'react'
import Papa from 'papaparse'
import { fetchActivity } from '../../api/endpoints'
import { usePreferences } from '../../context/PreferencesContext'
import { useLiveRefresh } from '../../live/liveUpdates'

const PERIODS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: 'Last 7 days' },
  { key: 'month', label: 'Last 30 days' },
  { key: 'all', label: 'All time' },
]

function periodRange(period) {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  if (period === 'today') return { from: start.toISOString() }
  if (period === 'yesterday') {
    const from = new Date(start)
    from.setDate(from.getDate() - 1)
    return { from: from.toISOString(), to: new Date(start.getTime() - 1).toISOString() }
  }
  if (period === 'week') { start.setDate(start.getDate() - 6); return { from: start.toISOString() } }
  if (period === 'month') { start.setDate(start.getDate() - 29); return { from: start.toISOString() } }
  return {}
}

const fmt = (iso) => (iso ? new Date(iso).toLocaleString([], { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—')

/**
 * Owner / manager: every action done in the business — who did it, what, and when.
 * Filters by period, person, area and words; exports to CSV.
 * `embedded`: only the filters and the list, for the owner's Logs page (pages/owner/OwnerLogs.jsx),
 * which gives the heading.
 */
export default function ActivityLogPage({ eyebrow = 'Reports & Logs', embedded = false }) {
  useLiveRefresh(() => load())
  const { t } = usePreferences()
  const [period, setPeriod] = useState('today')
  const [userId, setUserId] = useState('')
  const [module, setModule] = useState('')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ logs: [], total: 0, pages: 1, people: [], modules: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const filters = useCallback(() => ({ ...periodRange(period), userId, module, q: query }), [period, userId, module, query])

  const load = useCallback(async () => {
    try {
      setData(await fetchActivity({ ...filters(), page, limit: 50 }))
      setError(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [filters, page])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  // New filters start from the first page.
  useEffect(() => { setPage(1) }, [period, userId, module, query])

  const exportCsv = async () => {
    try {
      const all = await fetchActivity({ ...filters(), export: 1 })
      const csv = Papa.unparse(all.logs.map((log) => ({
        When: log.at,
        Who: log.actor,
        Role: log.role,
        Action: log.action,
        Area: log.module,
        'IP address': log.ip,
      })))
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `activity-log-${new Date().toISOString().slice(0, 10)}.csv`
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
    } catch (err) {
      setError(err.message)
    }
  }

  const cell = { padding: '8px 10px', borderBottom: '1px solid var(--border, #e2e8f0)', verticalAlign: 'top' }

  const content = (
    <>
      <section className="section-card">
        <form
          style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}
          onSubmit={(event) => { event.preventDefault(); setQuery(search.trim()) }}
        >
          <label style={labelStyle}>{t('Period')}
            <select value={period} onChange={(e) => setPeriod(e.target.value)} style={inputStyle}>
              {PERIODS.map((p) => <option key={p.key} value={p.key}>{t(p.label)}</option>)}
            </select>
          </label>
          <label style={labelStyle}>{t('Who')}
            <select value={userId} onChange={(e) => setUserId(e.target.value)} style={inputStyle}>
              <option value="">{t('Everyone')}</option>
              {data.people.map((p) => <option key={p.id} value={p.id}>{p.name} ({t(p.role)})</option>)}
            </select>
          </label>
          <label style={labelStyle}>{t('Area')}
            <select value={module} onChange={(e) => setModule(e.target.value)} style={inputStyle}>
              <option value="">{t('All areas')}</option>
              {data.modules.map((m) => <option key={m} value={m}>{t(m)}</option>)}
            </select>
          </label>
          <label style={{ ...labelStyle, flex: 1, minWidth: 200 }}>{t('Search')}
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Words in the action or name')} style={{ ...inputStyle, width: '100%' }} />
          </label>
          <button type="submit" className="secondary-action" style={{ padding: '10px 16px' }}>{t('Search')}</button>
          <button type="button" className="pay-action" style={{ padding: '10px 16px' }} onClick={exportCsv} disabled={!data.total}>{t('Export CSV')}</button>
        </form>
      </section>

      {error && <div className="subscription-lock" style={{ padding: 12 }}>{t('Error:')} {t(error)}</div>}

      <section className="section-card">
        <p style={{ marginTop: 0 }}>{data.total} {t('actions')}{data.pages > 1 ? ` · ${t('Page')} ${page} ${t('of')} ${data.pages}` : ''}</p>
        {loading && !data.logs.length ? <p>{t('Loading…')}</p> : !data.logs.length ? <p>{t('No actions recorded for these filters.')}</p> : (
          <div className="user-table-wrap">
            <table className="user-table">
              <thead>
                <tr>
                  <th>{t('When')}</th>
                  <th>{t('Who')}</th>
                  <th>{t('What they did')}</th>
                  <th>{t('Area')}</th>
                </tr>
              </thead>
              <tbody>
                {data.logs.map((log) => (
                  <tr key={log.id}>
                    <td style={{ ...cell, whiteSpace: 'nowrap' }}>{fmt(log.at)}</td>
                    <td style={cell}>
                      <strong>{log.actor}</strong>
                      {log.role && <div style={{ fontSize: 12, opacity: 0.75, textTransform: 'capitalize' }}>{t(log.role)}</div>}
                    </td>
                    <td style={cell}>{log.action}</td>
                    <td style={cell}>{log.module ? t(log.module) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.pages > 1 && (
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
            <button type="button" className="secondary-action" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t('Previous')}</button>
            <button type="button" className="secondary-action" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>{t('Next')}</button>
          </div>
        )}
      </section>
    </>
  )

  if (embedded) return content

  return (
    <div className="page activity-log-page" style={{ gridTemplateColumns: 'minmax(0, 1fr)', minWidth: 0 }}>
      <div className="user-page-heading">
        <div>
          <p className="eyebrow">{t(eyebrow)}</p>
          <h1>{t('Activity log')}</h1>
          <p>{t('Every action done in the business: who did it, what they did and when. Updates automatically.')}</p>
        </div>
      </div>
      {content}
    </div>
  )
}

const labelStyle = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, fontWeight: 600 }
const inputStyle = { padding: '9px 10px', borderRadius: 8, border: '1px solid var(--border, #cbd5e1)', fontSize: 14, minWidth: 140 }
