import React, { useEffect, useState } from 'react'
import * as api from '../../api/endpoints'
import { usePreferences } from '../../context/PreferencesContext'
import { useLiveRefresh } from '../../live/liveUpdates'

const money = (value) => `${Number(value || 0).toLocaleString()} RWF`

export default function Refunds() {
  // Reload when someone else in the business changes data (web or app).
  useLiveRefresh(() => load())
  const { t } = usePreferences()
  const [orders, setOrders] = useState([])
  const [refunds, setRefunds] = useState([])
  const [form, setForm] = useState({ orderId: '', amount: '', reason: '', phone: '', payoutMethod: 'mtn_momo' })
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [msg, setMsg] = useState(null)
  const [error, setError] = useState(null)

  const load = () => {
    api.fetchOrders()
      .then((data) => setOrders(data || []))
      .catch(() => setOrders([]))
    api.fetchManagerRefunds()
      .then((data) => setRefunds(data || []))
      .catch(() => setRefunds([]))
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  const selectedOrder = orders.find((o) => o.id === form.orderId)
  const refundableOrders = orders.filter((o) => {
    if (o.status !== 'Paid') return false
    if (!search.trim()) return true
    const q = search.trim().toLowerCase()
    return (
      (o.orderNumber || '').toLowerCase().includes(q) ||
      (o.customer || '').toLowerCase().includes(q) ||
      (o.customerPhone || '').toLowerCase().includes(q)
    )
  })

  const handleSubmit = async (e) => {
    e.preventDefault()
    setMsg(null)
    setError(null)

    if (!form.orderId || !form.amount || !form.reason.trim() || !form.phone.trim()) {
      setError(t('Order, amount, reason, and recipient phone are required.'))
      return
    }
    const amount = Number(form.amount)
    if (!(amount > 0)) {
      setError(t('Amount must be greater than zero.'))
      return
    }

    setSending(true)
    try {
      await api.createManagerRefund({
        orderId: form.orderId,
        amount,
        phone: form.phone.trim(),
        payoutMethod: form.payoutMethod,
        reason: form.reason.trim(),
      })
      setMsg(`${t('Refund request for')} ${money(amount)} ${t('submitted for manager approval.')}`)
      setForm({ orderId: '', amount: '', reason: '', phone: '', payoutMethod: 'mtn_momo' })
      load()
    } catch (err) {
      setError(err.response?.data?.error || err.message || t('Refund failed.'))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="page manager-refunds">
      <div className="user-page-heading">
        <div>
          <p className="eyebrow">{t('Manager workspace')}</p>
          <h1>{t('Refunds')}</h1>
          <p>{t('Issue a refund for an order and track refund history.')}</p>
        </div>
      </div>

      <section className="user-section">
        <h2>{t('New refund')}</h2>
        <form onSubmit={handleSubmit} className="profile-form">
          <label>
            {t('Search order')}
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Search by order #, table, or customer phone…')}
            />
          </label>
          <label>
            {t('Order')}
            <select
              value={form.orderId}
              onChange={(e) => {
                const order = orders.find((o) => o.id === e.target.value)
                setForm({
                  ...form,
                  orderId: e.target.value,
                  amount: order ? String(order.total || '') : form.amount,
                  phone: order?.customerPhone || form.phone,
                })
              }}
              required
            >
              <option value="">{t('Select an order…')}</option>
              {refundableOrders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.orderNumber} — {o.customer} — {money(o.total)} ({o.status})
                </option>
              ))}
            </select>
          </label>
          {selectedOrder && (
            <p style={{ fontSize: 13, color: 'var(--text-4)', marginTop: -8 }}>
              {t('Order total:')} <strong>{money(selectedOrder.total)}</strong> {t('— you may refund any amount up to this total.')}
            </p>
          )}
          <label>
            {t('Amount to refund')}
            <input
              type="number"
              min="1"
              max={selectedOrder ? Number(selectedOrder.total) : undefined}
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              placeholder={t('0')}
              required
            />
          </label>
          <label>
            {t('Reason for refund')}
            <input
              type="text"
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              placeholder={t('e.g. Customer returned an item')}
              required
            />
          </label>
          <label>
            {t('Recipient phone number')}
            <input
              type="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              required
            />
          </label>
          <label>
            {t('Mobile money provider')}
            <select
              value={form.payoutMethod}
              onChange={(e) => setForm({ ...form, payoutMethod: e.target.value })}
              required
            >
              <option value="mtn_momo">{t('MTN MoMo')}</option>
              <option value="airtel_money">{t('Airtel Money')}</option>
            </select>
          </label>

          {error && <div className="error-box" style={{ color: '#cc0000' }}>{error}</div>}
          {msg && <div className="success-box" style={{ color: '#2d6a4f' }}>{msg}</div>}

          <div className="form-actions">
            <button type="submit" className="pay-action" disabled={sending}>
              {sending ? t('Processing…') : t('Issue refund')}
            </button>
          </div>
        </form>
      </section>

      <section className="user-section">
        <h2>{t('Refund history')}</h2>
        {loading ? (
          <p>{t('Loading…')}</p>
        ) : refunds.length ? (
          <div className="user-table-wrap">
            <table className="user-table">
              <thead>
                <tr>
                  <th>{t('Order')}</th>
                  <th>{t('Amount')}</th>
                  <th>{t('Recipient phone')}</th>
                  <th>{t('Provider')}</th>
                  <th>{t('Reason')}</th>
                  <th>{t('Status')}</th>
                  <th>{t('Date')}</th>
                </tr>
              </thead>
              <tbody>
                {refunds.map((r, i) => (
                  <tr key={r.id || i}>
                    <td>{r.order || '—'}</td>
                    <td>{money(r.amount)}</td>
                    <td>{r.phone || '—'}</td>
                    <td>{r.payoutMethod === 'mtn_momo' ? t('MTN MoMo') : r.payoutMethod === 'airtel_money' ? t('Airtel Money') : '—'}</td>
                    <td>{r.reason || '—'}</td>
                    <td>
                      <span className={r.status === 'approved' ? 'user-active' : r.status === 'rejected' ? 'user-inactive' : 'user-pending'}>
                        {r.status}
                      </span>
                    </td>
                    <td>{r.date || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>{t('No refunds found.')}</p>
        )}
      </section>
    </div>
  )
}