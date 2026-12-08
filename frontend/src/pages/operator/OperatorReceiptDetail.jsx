import { usePreferences } from '../../context/PreferencesContext'
import React, { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { fetchOrderReceipt } from '../../api/endpoints'
import { useLiveTick } from '../../live/liveUpdates'
import BusinessReceipt from '../../components/BusinessReceipt'
import OrderHistory from '../../components/OrderHistory'

/**
 * Staff view of an order's receipt: the business's own receipt (its details and receipt
 * layout settings), the same one customers see, plus the order's history.
 */
export default function OperatorReceiptDetail() {
  const { t } = usePreferences()
  const { id } = useParams()
  const navigate = useNavigate()
  // Goes up when someone else in the business changes data, so the receipt reloads.
  const liveTick = useLiveTick()
  const [doc, setDoc] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    fetchOrderReceipt(id)
      .then((data) => { if (active) { setDoc(data); setError('') } })
      .catch((err) => { if (active) setError(err.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [id, liveTick])

  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: '#6c757d' }}>{t("Loading receipt...")}</div>
  if (!doc) return (
    <div style={{ padding: 40, textAlign: 'center', color: '#6c757d' }}>{error ? t(error) : t("Receipt not found.")}{' '}
      <button className="secondary-action" onClick={() => navigate('/operator/receipts/printed')}>{t("Back")}</button>
    </div>
  )

  return (
    <div className="operator-receipt-print-page min-h-screen bg-slate-100 flex items-center justify-center p-4 sm:p-8 font-sans text-[#0B132B]">
      <div className="flex flex-col items-center">
        <div className="flex items-center gap-3 mb-4 no-print">
          <button className="secondary-action" onClick={() => navigate('/operator/receipts/' + (doc.payment?.status === 'PAID' ? 'printed' : 'draft'))}>{t("← Back")}</button>
          <button className="pay-action" onClick={() => window.print()}>{t("🖨 Print Receipt")}</button>
        </div>
        <BusinessReceipt doc={doc} />
        <div className="no-print" style={{ width: '100%', maxWidth: 380 }}>
          <OrderHistory history={doc.history || []} collapsible={false} title={t('Order history — who did what, and when')} />
        </div>
      </div>
    </div>
  )
}
