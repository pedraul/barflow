import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchMoneyFlow } from '../../api/endpoints'
import { useAuth } from '../../context/AuthContext'
import { useOwner } from '../../context/OwnerContext'
import { usePreferences } from '../../context/PreferencesContext'
import { useLiveRefresh } from '../../live/liveUpdates'
import OrderHistory from '../../components/OrderHistory'
import { useOnlyOneOpen } from '../../components/OnlyOneOpen'
import './MoneyFlowPage.css'

const GROUPS = {
  cash: { icon: '💵', label: 'Cash', hint: 'Cash taken by staff' },
  qr: { icon: '📱', label: 'QR payment', hint: 'Paid by customers on their phone (table QR code)' },
  mobile_money: { icon: '📲', label: 'Mobile money', hint: 'Mobile money taken by staff' },
  card: { icon: '💳', label: 'Card (POS)', hint: 'Card machine' },
  other: { icon: '🏦', label: 'Other', hint: 'Bank transfer and other methods' },
}
const ALWAYS_SHOWN = ['cash', 'qr', 'mobile_money']

const money = (value) => `${Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })} RWF`
const orderNo = (value) => String(value ?? '').padStart(3, '0')
const dayText = (value) => new Date(value).toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' })
const timeText = (value) => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const dateInput = (date) => {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** [from, to) of a period, in the device's local time. */
function periodRange(period, customFrom, customTo) {
  const start = new Date(); start.setHours(0, 0, 0, 0)
  const day = 24 * 60 * 60 * 1000
  if (period === 'yesterday') return [new Date(start.getTime() - day), start]
  if (period === 'week') return [new Date(start.getTime() - 6 * day), null]
  if (period === 'month') return [new Date(start.getFullYear(), start.getMonth(), 1), null]
  if (period === 'custom') {
    const from = customFrom ? new Date(`${customFrom}T00:00:00`) : start
    const to = customTo ? new Date(new Date(`${customTo}T00:00:00`).getTime() + day) : null
    return [from, to]
  }
  return [start, null]
}

/**
 * Owner / manager: the money received for orders, by how it came in (cash, QR payment, mobile
 * money, card). Opening a group shows who received each payment, when, and from which order and
 * table; tapping a payment shows everything that happened to its order.
 */
export default function MoneyFlowPage({ eyebrow = 'Reports & Logs' }) {
  const { t } = usePreferences()
  const { user } = useAuth()
  const { activeBranchId, branches, setActiveBranchId, fetchBranches } = useOwner()
  const isOwner = String(user?.role || '').toLowerCase() === 'owner'
  const branchId = isOwner ? (activeBranchId || 'all') : user?.branchId

  const [period, setPeriod] = useState('today')
  const [customFrom, setCustomFrom] = useState(() => dateInput(new Date()))
  const [customTo, setCustomTo] = useState(() => dateInput(new Date()))
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [group, setGroup] = useState('cash')
  const [receiver, setReceiver] = useState(null)
  // One payment open at a time; opening one closes other open sections on screen.
  const [openId, setOpenId, listRef] = useOnlyOneOpen(null)

  useEffect(() => {
    if (isOwner && !branches.length) fetchBranches().catch(() => {})
  }, [isOwner, branches.length, fetchBranches])

  const load = useCallback(async () => {
    const [from, to] = periodRange(period, customFrom, customTo)
    try {
      const result = await fetchMoneyFlow({ from: from.toISOString(), to: to ? to.toISOString() : undefined, branchId })
      setData(result)
      setError('')
    } catch (err) {
      setError(err.response?.data?.error || err.message || t('Could not load the payments.'))
    } finally {
      setLoading(false)
    }
  }, [period, customFrom, customTo, branchId, t])

  useEffect(() => { setLoading(true); load() }, [load])
  // New payments show up without reloading the page.
  useLiveRefresh(() => load())
  useEffect(() => { setReceiver(null); setOpenId(null) }, [group, period, branchId])

  const groups = data?.groups || []
  const shownGroups = groups.filter((g) => ALWAYS_SHOWN.includes(g.key) || g.count > 0)
  const current = groups.find((g) => g.key === group) || { key: group, total: 0, count: 0, receivers: [] }
  const receiverLabel = (name, intoAccount) => (name ? name : intoAccount ? t('Business account (mobile money)') : t('Not recorded'))
  const rows = useMemo(() => (data?.payments || [])
    .filter((p) => p.group === group)
    .filter((p) => receiver == null || (p.receivedBy || '') === receiver), [data, group, receiver])
  const allBranches = isOwner && branchId === 'all'

  return (
    <div className="page money-flow-page">
      <div className="user-page-heading">
        <div>
          <p className="eyebrow">{t(eyebrow)}</p>
          <h1>{t('Money received')}</h1>
          <p>{t('How the money came in, who received it, when, and from which order and table. Choose a group to see each payment.')}</p>
        </div>
      </div>

      <div className="mf-controls">
        <div className="mf-periods" role="group" aria-label={t('Period')}>
          {[['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Last 7 days'], ['month', 'This month'], ['custom', 'Choose dates']].map(([key, label]) => (
            <button key={key} type="button" aria-pressed={period === key} className={`mf-chip${period === key ? ' is-on' : ''}`} onClick={() => setPeriod(key)}>
              {t(label)}
            </button>
          ))}
        </div>
        {period === 'custom' && (
          <div className="mf-dates">
            <label>{t('From')} <input type="date" value={customFrom} max={customTo} onChange={(e) => setCustomFrom(e.target.value)} /></label>
            <label>{t('To')} <input type="date" value={customTo} min={customFrom} onChange={(e) => setCustomTo(e.target.value)} /></label>
          </div>
        )}
        {isOwner && (
          <label className="mf-branch">
            {t('Branch')}
            <select value={branchId} onChange={(e) => setActiveBranchId(e.target.value)}>
              <option value="all">{t('All branches')}</option>
              {branches.filter((b) => b.isActive !== false).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
        )}
      </div>

      {error && <p className="error-box" role="alert">{t(error)}</p>}

      {loading && !data ? (
        <p className="mf-note">{t('Loading payments…')}</p>
      ) : data && (
        <>
          <p className="mf-total">
            {t('Total received')}: <strong>{money(data.total)}</strong> · {data.count} {t('payment(s)')}
            {data.truncated && <span className="mf-warn"> · {t('Only the latest 3,000 payments are listed; choose a shorter period.')}</span>}
          </p>

          <div className="mf-groups">
            {shownGroups.map((g) => (
              <button
                key={g.key}
                type="button"
                className={`mf-group mf-group-${g.key}${group === g.key ? ' is-on' : ''}`}
                aria-pressed={group === g.key}
                onClick={() => setGroup(g.key)}
              >
                <span className="mf-group-icon" aria-hidden="true">{GROUPS[g.key].icon}</span>
                <span className="mf-group-label">{t(GROUPS[g.key].label)}</span>
                <strong className="mf-group-total">{money(g.total)}</strong>
                <span className="mf-group-count">{g.count} {t('payment(s)')}</span>
              </button>
            ))}
          </div>

          <section className="mf-detail" aria-live="polite">
            <h2>{GROUPS[current.key].icon} {t(GROUPS[current.key].label)} — {t('who received it')}</h2>
            <p className="mf-note">{t(GROUPS[current.key].hint)}</p>

            {current.count === 0 ? (
              <p className="mf-empty">{t('No payments of this kind in this period.')}</p>
            ) : (
              <>
                <div className="mf-receivers" role="group" aria-label={t('Received by')}>
                  <button type="button" className={`mf-chip${receiver == null ? ' is-on' : ''}`} onClick={() => setReceiver(null)}>
                    {t('Everyone')} · {money(current.total)}
                  </button>
                  {current.receivers.map((r) => (
                    <button
                      key={r.name || 'account'}
                      type="button"
                      className={`mf-chip${receiver === (r.name || '') ? ' is-on' : ''}`}
                      onClick={() => setReceiver(r.name || '')}
                    >
                      {receiverLabel(r.name, r.intoAccount)} · {money(r.total)} ({r.count})
                    </button>
                  ))}
                </div>

                <div className="mf-list" role="list" ref={listRef}>
                  <div className="mf-row mf-head" aria-hidden="true">
                    <span>{t('Received by')}</span>
                    <span>{t('Date')}</span>
                    <span>{t('Time')}</span>
                    <span>{t('Order')}</span>
                    <span>{t('Table')}</span>
                    <span className="mf-amount">{t('Amount')}</span>
                  </div>
                  {rows.map((p) => (
                    <div key={p.id} role="listitem" className={`mf-item${openId === p.id ? ' is-open' : ''}`}>
                      <button type="button" className="mf-row" onClick={() => setOpenId(openId === p.id ? null : p.id)} aria-expanded={openId === p.id}>
                        <span className="mf-who" data-label={t('Received by')}>
                          <strong>{receiverLabel(p.receivedBy, p.intoAccount)}</strong>
                          {p.intoAccount && !p.receivedBy && p.confirmedBy ? (
                            <small>{t('confirmed by')} {p.confirmedBy}</small>
                          ) : (p.receivedByRole || (p.intoAccount && p.receivedBy)) ? (
                            <small>
                              {p.receivedByRole ? t(p.receivedByRole) : ''}
                              {p.intoAccount && p.receivedBy ? `${p.receivedByRole ? ' · ' : ''}${t('into the business account')}` : ''}
                            </small>
                          ) : null}
                        </span>
                        <span data-label={t('Date')}>{dayText(p.paidAt)}</span>
                        <span data-label={t('Time')}>{timeText(p.paidAt)}</span>
                        <span data-label={t('Order')}>#{orderNo(p.orderNumber)}</span>
                        <span data-label={t('Table')}>{p.tableNumber ? `${t('Table')} ${p.tableNumber}` : t('No table')}</span>
                        <span className="mf-amount" data-label={t('Amount')}>{money(p.amount)}</span>
                      </button>
                      {openId === p.id && (
                        <div className="mf-more">
                          <dl>
                            <div><dt>{t('Method')}</dt><dd>{t(p.methodName)}</dd></div>
                            {p.intoAccount && <div><dt>{t('Received into')}</dt><dd>{t('Business account (mobile money)')}</dd></div>}
                            {p.confirmedBy && <div><dt>{t('Payment confirmed by')}</dt><dd>{p.confirmedBy}{p.confirmedAt ? ` · ${dayText(p.confirmedAt)} ${timeText(p.confirmedAt)}` : ''}</dd></div>}
                            {p.waiterName && <div><dt>{t('Waiter of the order')}</dt><dd>{p.waiterName}</dd></div>}
                            {p.customerName && <div><dt>{t('Customer')}</dt><dd>{p.customerName}</dd></div>}
                            {allBranches && p.branchName && <div><dt>{t('Branch')}</dt><dd>{p.branchName}</dd></div>}
                            {p.reference && <div><dt>{t('Reference')}</dt><dd className="mf-ref">{p.reference}</dd></div>}
                          </dl>
                          <OrderHistory orderId={p.orderId} title={`${t('Everything that happened to order')} #${orderNo(p.orderNumber)}`} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  )
}
