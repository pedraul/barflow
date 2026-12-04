import React, { useEffect, useState } from 'react'
import { fetchPlans, createPlan, updatePlan } from '../../api/endpoints'
import { useToast } from '../../context/ToastContext'
import { usePreferences } from '../../context/PreferencesContext'

// The admin sets the annual price; monthly and quarterly follow from it (the server applies
// the same split when the plan is saved, so every page charges the same amounts).
const cyclePrices = (annual) => {
  const yearly = Number(annual) || 0
  return { monthly: Math.round(yearly / 12), quarterly: Math.round(yearly / 4), annually: Math.round(yearly) }
}
const formatRwf = (value) => `${Math.round(Number(value) || 0).toLocaleString()} RWF`

export default function SubscriptionPlans() {
  const { showSuccess } = useToast()
  const { t } = usePreferences()
  const [plans, setPlans] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState(null)
  
  // Single base price state (Annual Price)
  const [form, setForm] = useState({
    name: '',
    description: '',
    priceYearly: '',
    features: ''
  })
  
  const [saving, setSaving] = useState(false)

  useEffect(() => { load(true) }, [])

  const load = async (initial = false) => {
    if (initial) setLoading(true)
    try {
      const data = await fetchPlans()
      setPlans(data)
    } catch (e) {
      console.error('Failed to load plans:', e)
    } finally {
      setLoading(false)
    }
  }

  const resetForm = () => {
    setForm({
      name: '',
      description: '',
      priceYearly: '',
      features: ''
    })
    setEditing(null)
    setShowForm(false)
  }

  const handleEdit = (plan) => {
    setForm({
      name: plan.name,
      description: plan.description || '',
      priceYearly: String(plan.priceYearly || ''),
      features: (plan.features || []).join('\n'),
    })
    setEditing(plan.id)
    setShowForm(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSaving(true)
    
    try {
      const payload = {
        name: form.name,
        description: form.description,
        priceMonthly: Math.round((Number(form.priceYearly) / 12) * 100) / 100 || 0,
        priceYearly: Number(form.priceYearly) || 0,
        discountQuarterly: 0,
        discountAnnually: 0,
        features: form.features.split('\n').filter(Boolean).map(f => f.trim()),
      }
      
      if (editing) {
        await updatePlan(editing, payload)
      } else {
        await createPlan(payload)
      }
      resetForm()
      await load(false)
      showSuccess(t('Changes saved successfully.'))
    } catch (e) {
      console.error('Failed to save plan:', e)
      alert(t('Failed to save plan.'))
    } finally {
      setSaving(false)
    }
  }

  if (loading && plans.length === 0) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-spin w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('Subscription Plans')}</h1>
          <p className="text-sm text-slate-500 mt-1">{t('Manage pricing plans for businesses')}</p>
        </div>
        <button
          onClick={() => { showForm ? resetForm() : setShowForm(true) }}
          className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition font-medium"
        >
          {showForm ? t('Cancel') : t('Add Plan')}
        </button>
      </div>

      {/* Form */}
      {showForm && (
        <form onSubmit={handleSubmit} className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-4">
          <h2 className="font-bold text-slate-900">{editing ? t('Edit Plan') : t('New Plan')}</h2>
          
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">{t('Plan Name')}</label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white"
                placeholder={t('e.g. Standard Tier, Enterprise')}
                required
              />
            </div>
            
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">{t('Description')}</label>
              <input
                type="text"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>

            {/* Annual Price Field */}
            <div className="sm:col-span-2 bg-indigo-50/50 p-4 rounded-xl border border-indigo-100">
              <div>
                <label className="block text-sm font-bold text-indigo-950 mb-1">{t('Annual Price (RWF)')}</label>
                <input
                  type="number"
                  value={form.priceYearly}
                  onChange={(e) => setForm({ ...form, priceYearly: e.target.value })}
                  className="w-full px-3 py-2 border border-indigo-200 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white font-semibold"
                  placeholder={t('e.g. 480000')}
                  min="1"
                  required
                />
              </div>
              {/* Monthly and quarterly update as the annual price is typed. */}
              <div className="mt-3 grid grid-cols-3 gap-2" aria-live="polite">
                {[
                  ['Monthly', cyclePrices(form.priceYearly).monthly],
                  ['Quarterly', cyclePrices(form.priceYearly).quarterly],
                  ['Annually', cyclePrices(form.priceYearly).annually],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-lg border border-indigo-100 bg-white px-3 py-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{t(label)}</p>
                    <p className="mt-0.5 text-sm font-bold text-slate-900">{formatRwf(value)}</p>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-xs text-slate-500">{t('Calculated automatically from the annual price.')}</p>
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">{t('Features (one per line)')}</label>
              <textarea
                value={form.features}
                onChange={(e) => setForm({ ...form, features: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                rows={4}
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2 bg-indigo-600 text-white font-semibold rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition"
          >
            {saving ? t('Saving...') : editing ? t('Update Plan') : t('Create Plan')}
          </button>
        </form>
      )}

      {/* Plans Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {plans.map((plan) => {
          const annualPrice = plan.priceYearly || 0
          const prices = cyclePrices(annualPrice)

          return (
            <div key={plan.id} className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between mb-4">
                  <div>
                    <h3 className="font-bold text-lg text-slate-900">{plan.name}</h3>
                    <p className="text-sm text-slate-500 mt-1">{plan.description}</p>
                  </div>
                  {!plan.isActive && (
                    <span className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-500 rounded-full">{t('Inactive')}</span>
                  )}
                </div>

                <div className="mb-4 space-y-1">
                  <p className="text-2xl font-bold text-slate-900">{annualPrice.toLocaleString()} RWF <span className="text-xs font-normal text-slate-500">{t('/ year')}</span></p>
                  <div className="grid grid-cols-2 gap-2 pt-2">
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{t('Monthly')}</p>
                      <p className="mt-0.5 text-sm font-bold text-slate-800">{formatRwf(prices.monthly)}</p>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{t('Quarterly')}</p>
                      <p className="mt-0.5 text-sm font-bold text-slate-800">{formatRwf(prices.quarterly)}</p>
                    </div>
                  </div>
                </div>

                <ul className="space-y-2 mb-6">
                  {(plan.features || []).map((f, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm text-slate-600">
                      {f}
                    </li>
                  ))}
                </ul>
              </div>

              <button
                onClick={() => handleEdit(plan)}
                className="w-full py-2 text-sm font-semibold text-indigo-600 bg-indigo-50 rounded-lg hover:bg-indigo-100 transition mt-auto"
              >
                {t('Edit Plan')}
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}