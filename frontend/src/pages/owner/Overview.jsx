import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useOwner } from '../../context/OwnerContext'
import { usePreferences } from '../../context/PreferencesContext'
import { useLiveRefresh } from '../../live/liveUpdates'
import { useOnlyOneOpen } from '../../components/OnlyOneOpen'

// Plain number formatter (no currency symbol)
const fmt = (v) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })

export default function Overview() {
  // Reload when someone else in the business changes data (web or app).
  useLiveRefresh(() => loadData())
  const { t } = usePreferences()
  const { fetchReportSummary, fetchSubscription, fetchBranches, branches, activeBranchId, setActiveBranchId, loading } = useOwner()
  const navigate = useNavigate()
  const [summary, setSummary] = useState(null)
  const [branchData, setBranchData] = useState([])
  const [activity, setActivity] = useState([])
  const [showActivity, setShowActivity, activityRef] = useOnlyOneOpen(false)
  const [subscription, setSubscription] = useState(null)

  useEffect(() => {
    loadData()
    loadSubscription()
    fetchBranches().catch(() => {})
    const refreshTimer = window.setInterval(() => {
      loadData()
      loadSubscription()
    }, 30000)
    return () => window.clearInterval(refreshTimer)
  }, [activeBranchId])

  const loadData = async () => {
    try {
      const data = await fetchReportSummary()
      setSummary(data.summary)
      setBranchData(data.branchPerformance || [])
      setActivity(data.recentActivity || [])
    } catch (e) {
      console.error('Failed to load report summary:', e)
    }
  }

  const loadSubscription = async () => {
    try {
      const sub = await fetchSubscription()
      setSubscription(sub)
    } catch (e) {
      console.error('Failed to load subscription:', e)
    }
  }

  // The owner's eight cards (their sketch, in its order). All money figures come from the same paid
  // orders (backend financialSummaryService), so they agree: cash + mobile money + Airtel money
  // (+ card, other) = sales before refunds; Total Sales = that minus refunds; VAT is the 18% inside
  // Total Sales; Gross Profit = Total Sales without VAT, minus the cost of the items sold.
  const refunds = Number(summary?.refunds) || 0
  const cardSales = Number(summary?.cardSales) || 0
  const otherSales = Number(summary?.otherSales) || 0
  const kpis = [
    { label: 'Total Sales', value: summary?.totalSales, hint: refunds > 0 ? `${t('Paid orders')} ${fmt(summary?.grossSales)} − ${t('refunds')} ${fmt(refunds)}` : t('Paid orders, VAT included') },
    { label: 'Gross Profit', value: summary?.grossProfit, hint: `${t('Sales without VAT')} ${fmt(summary?.netSales)} − ${t('cost of items')} ${fmt(summary?.costOfGoods)}` },
    { label: 'Total VAT', value: summary?.vatDue, hint: t('The 18% VAT inside Total Sales') },
    { label: 'Cash', value: summary?.cashSales, hint: t('Paid in cash') },
    { label: 'Mobile money', value: summary?.mtnMoneySales, hint: t('Paid with MTN MoMo') },
    { label: 'Airtel money', value: summary?.airtelMoneySales, hint: t('Paid with Airtel Money') },
    { label: 'Unpaid orders', value: summary?.unpaidOrderValue, hint: t('Placed orders awaiting payment') },
    { label: 'Cancelled / returned items', value: summary?.cancelledReturnedValue, hint: `${t('Cancelled orders')} ${fmt(summary?.cancelledOrderValue)} + ${t('returned items')} ${fmt(summary?.returnedItemsValue)}` },
    // Only when there are some, so the payment cards still add up to the paid orders.
    ...(cardSales > 0 ? [{ label: 'Card', value: cardSales, hint: t('Paid by card (POS)') }] : []),
    ...(otherSales > 0 ? [{ label: 'Other payments', value: otherSales, hint: t('Paid orders without a recorded method') }] : []),
  ]
  const when = (iso) => {
    if (!iso) return ''
    const date = new Date(iso)
    const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${time}`
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">{t('Owner command center')}</p>
          <h1 className="text-2xl font-black text-slate-900">{t('Overview Dashboard')}</h1>
          <p className="text-sm text-slate-500">{t('Statistical summary across waiters, manager, accountant and client QR orders.')}</p>
        </div>
        <select value={activeBranchId} onChange={(e) => setActiveBranchId(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white">
          <option value="all">{t('All branches')}</option>
          {branches.filter((branch) => branch.isActive !== false).map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </select>
      </div>

      {subscription && !subscription.isActive && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-4 flex items-center justify-between">
          <span className="font-medium">{t('⚠ No active subscription. System features are locked until you renew your plan.')}</span>
          <button onClick={() => navigate('/owner/subscription')} className="px-4 py-2 bg-amber-600 text-white rounded-lg font-medium hover:bg-amber-700 transition">{t('Renew Now')}</button>
        </div>
      )}

      {subscription && subscription.isActive && subscription.aboutToExpire && (
        <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl p-4 flex items-center justify-between">
          <span className="font-medium">{t('⏰ Your subscription expires in')} {subscription.daysRemaining} {t('day(s).')}</span>
          <button onClick={() => navigate('/owner/subscription')} className="px-4 py-2 bg-red-600 text-white rounded-lg font-medium hover:bg-red-700 transition">{t('Renew')}</button>
        </div>
      )}

      <div className="owner-kpi-grid grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {kpis.map((k) => (
          <button type="button" key={k.label} onClick={() => navigate('/owner/revenue')} className="w-full min-w-0 text-left bg-white border border-slate-200 rounded-xl p-4 sm:p-5 shadow-sm transition hover:border-indigo-300 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-indigo-500">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">{t(k.label)}</p>
            <p className="text-xl sm:text-2xl font-black text-slate-900 mt-1 break-words">{fmt(k.value)} <span className="text-xs font-semibold text-slate-400">RWF</span></p>
            <p className="text-xs text-slate-400 mt-1">{k.hint}</p>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
          <div className="flex justify-between items-center mb-4">
            <h3 className="font-bold text-slate-900">{t('Branch Performance')}</h3>
          </div>
          <div className="space-y-3">
            {branchData.length === 0 && <p className="text-sm text-slate-400 text-center py-4">{t('No branch data available')}</p>}
            {branchData.map((b, idx) => (
              <div key={idx} className="flex items-center justify-between p-3 bg-slate-50 rounded-lg">
                <div>
                  <p className="font-semibold text-slate-900 text-sm">{b.name || b.branchName || `Branch ${idx + 1}`}</p>
                  <p className="text-xs text-slate-500">{b.orders || b.orderCount || 0} {t('orders')}</p>
                </div>
                <p className="font-bold text-slate-900">{fmt(b.revenue)}</p>
              </div>
            ))}
          </div>
        </div>

        <div ref={activityRef} className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm self-start">
          <button
            type="button"
            onClick={() => setShowActivity((v) => !v)}
            aria-expanded={showActivity}
            className="w-full flex justify-between items-center text-left focus:outline-none"
          >
            <span className="flex items-center gap-2">
              <h3 className="font-bold text-slate-900">{t('Recent Activity')}</h3>
              {activity.length > 0 && (
                <span className="text-xs font-semibold bg-blue-50 text-blue-600 rounded-full px-2 py-0.5">{activity.length}</span>
              )}
            </span>
          </button>
          {showActivity && (
          <div className="space-y-3 mt-4">
            {activity.length === 0 && <p className="text-sm text-slate-400 text-center py-4">{t('No recent activity')}</p>}
            {activity.map((a, idx) => (
              <div key={a.id || idx} className="flex items-start gap-3 p-3 bg-slate-50 rounded-lg">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-slate-900 break-words">{a.action || t('Activity')}</p>
                  <p className="text-xs text-slate-500">{[a.actor, a.module && t(a.module)].filter(Boolean).join(' · ')}</p>
                </div>
                <span className="text-xs text-slate-400 whitespace-nowrap">{when(a.timestamp)}</span>
              </div>
            ))}
            {activity.length > 0 && (
              <button type="button" onClick={() => navigate('/owner/logs?view=activity')} className="text-sm font-semibold text-indigo-600 hover:underline">
                {t('Important changes only. See every entry in Logs')}
              </button>
            )}
          </div>
          )}
        </div>
      </div>

    </div>
  )
}
