import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import * as api from '../../api/endpoints'
import { usePreferences } from '../../context/PreferencesContext'
import { useLiveRefresh } from '../../live/liveUpdates'

const money = (value) => `${Number(value || 0).toLocaleString()} RWF`

export default function ApproveRefunds() {
  // Reload when someone else in the business changes data (web or app).
  useLiveRefresh(() => load())
  const { t } = usePreferences()
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState(null)

  const load = () => {
    api.fetchPendingRefunds()
      .then((data) => setItems(data || []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  const approve = async (id, order) => {
    const request = items.find((item) => item.id === id)
    if (!window.confirm(`${t('Send')} ${money(request?.amount)} ${t('to')} ${request?.phone || ''} (${request?.payoutMethod || ''})?`)) return
    try {
      const result = await api.approveRefund(id)
      setMsg(`${t('Refund payout for order')} ${order || 'N/A'}: ${t(result.status)}${result.providerStatus ? ` (${result.providerStatus})` : ''}.`)
      load()
    } catch (e) {
      setMsg(e.response?.data?.error || e.message || t('Approval failed.'))
    }
  }

  const reject = async (id, order) => {
    try {
      await api.rejectRefund(id)
      setMsg(`${t('Refund for order')} ${order || 'N/A'} ${t('rejected.')}`)
      load()
    } catch (e) {
      setMsg(e.response?.data?.error || e.message || t('Rejection failed.'))
    }
  }

  const checkStatus = async (id, order) => {
    try {
      const result = await api.checkRefundPayoutStatus(id)
      setMsg(`${t('Refund payout for order')} ${order || 'N/A'}: ${t(result.status)}${result.providerStatus ? ` (${result.providerStatus})` : ''}.`)
      load()
    } catch (e) {
      setMsg(e.response?.data?.error || e.message || t('Unable to check payout status.'))
    }
  }

  return (
    <div className="page manager-approve">
      <div className="user-page-heading">
        <div><p className="eyebrow">{t('Manager workspace')}</p><h1>{t('Approve refunds')}</h1><p>{t('Refund requests awaiting your approval.')}</p></div>
      </div>
      <section className="user-section">
        {loading ? <p>{t('Loading…')}</p> : items.length ? (
          <div className="user-table-wrap"><table className="user-table">
            <thead><tr><th>{t('Order')}</th><th>{t('Amount')}</th><th>{t('Recipient phone')}</th><th>{t('Provider')}</th><th>{t('Status')}</th><th>{t('Reason')}</th><th>{t('Action')}</th></tr></thead>
            <tbody>{items.map((r, i) => (
              <tr key={r.id || i}><td>{r.order}</td><td>{money(r.amount)}</td><td>{r.phone || '—'}</td><td>{r.payoutMethod || '—'}</td><td>{r.status}</td><td>{r.reason}</td>
                <td className="user-actions">
                   {r.status === 'pending' && <>
                     <button type="button" className="pay-action" onClick={() => approve(r.id, r.order)}>{t('Approve & send')}</button>
                     <button type="button" className="secondary-action" onClick={() => reject(r.id, r.order)} style={{ marginLeft: '8px' }}>{t('Reject')}</button>
                   </>}
                   {r.status === 'processing' && <button type="button" className="pay-action" onClick={() => checkStatus(r.id, r.order)}>{t('Check payout status')}</button>}
                </td></tr>
            ))}</tbody>
          </table></div>
        ) : <p>{t('No pending refunds.')} <Link to="/manager/transfer">{t('Back')}</Link></p>}
        {msg && <p className="creation-success">{msg}</p>}
      </section>
    </div>
  )
}
