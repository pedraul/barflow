import React, { useEffect, useMemo, useState } from 'react'
import { fetchPlatformAccounts } from '../../api/endpoints'
import { usePreferences } from '../../context/PreferencesContext'

// Every owner and staff account in every business. An email or username can be used only once
// on BarFlow, so when an owner is told one is taken but cannot see it in their staff list, this
// is where a super admin finds which business, branch and account holds it.
const ROLES = ['owner', 'manager', 'accountant', 'operator', 'waiter', 'kitchen', 'bar']
const ROLE_LABELS = {
  owner: 'Owner',
  manager: 'Manager',
  accountant: 'Accountant',
  operator: 'Operator',
  waiter: 'Waiter',
  kitchen: 'Kitchen',
  bar: 'Bar',
}

const errorText = (e, fallback) => e?.response?.data?.error || e?.response?.data?.message || fallback

export default function BusinessAccounts() {
  const { t } = usePreferences()
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [q, setQ] = useState('')
  const [businessFilter, setBusinessFilter] = useState('all')
  const [roleFilter, setRoleFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')

  const load = async () => {
    setLoadError('')
    try {
      setAccounts(await fetchPlatformAccounts())
    } catch (e) {
      setLoadError(errorText(e, t('Could not load accounts.')))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const businesses = useMemo(() => {
    const names = new Map()
    accounts.forEach((a) => { if (a.businessId && !names.has(a.businessId)) names.set(a.businessId, a.businessName || a.businessId) })
    return [...names].sort((x, y) => String(x[1]).localeCompare(String(y[1])))
  }, [accounts])
  const hasOrphans = accounts.some((a) => !a.businessId || !a.businessName)

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return accounts.filter((a) => {
      if (businessFilter === 'none' && a.businessId && a.businessName) return false
      if (businessFilter !== 'all' && businessFilter !== 'none' && a.businessId !== businessFilter) return false
      if (roleFilter !== 'all' && a.role !== roleFilter) return false
      if (statusFilter === 'active' && !a.isActive) return false
      if (statusFilter === 'inactive' && a.isActive) return false
      return !needle || [a.fullName, a.username, a.email, a.phone, a.businessName, a.branchName]
        .some((v) => String(v || '').toLowerCase().includes(needle))
    })
  }, [accounts, q, businessFilter, roleFilter, statusFilter])

  const roleText = (role) => t(ROLE_LABELS[role] || (role ? role.charAt(0).toUpperCase() + role.slice(1) : '—'))
  const businessText = (a) => a.businessName || t('No business')
  const lastLogin = (a) => (a.lastLogin ? new Date(a.lastLogin).toLocaleString() : t('Never'))
  const badge = (a) => (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${a.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
      {a.isActive ? t('Active') : t('Inactive')}
    </span>
  )

  if (loading) {
    return <div className="flex items-center justify-center py-20"><div className="animate-spin w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full" /></div>
  }

  return (
    <div className="platform-business-list space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('Business Accounts')}</h1>
          <p className="text-sm text-slate-500 mt-1">
            {accounts.length} {t('accounts in all businesses. An email or username can be used only once on BarFlow.')}
          </p>
        </div>
        <button onClick={load} className="px-4 py-2 text-sm bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition inline-flex items-center gap-2">
          {t('Refresh')}
        </button>
      </div>

      {loadError && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{loadError}</div>}

      <div className="platform-business-filters flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[220px]">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search name, email, username, phone, business...')}
            aria-label={t('Search')}
            className="w-full pl-3 pr-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none" />
        </div>
        <select value={businessFilter} onChange={(e) => setBusinessFilter(e.target.value)} aria-label={t('Business')} className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500 outline-none">
          <option value="all">{t('All businesses')}</option>
          {businesses.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          {hasOrphans && <option value="none">{t('No business')}</option>}
        </select>
        <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} aria-label={t('Role')} className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500 outline-none">
          <option value="all">{t('All roles')}</option>
          {ROLES.map((role) => <option key={role} value={role}>{roleText(role)}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label={t('Status')} className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500 outline-none">
          <option value="all">{t('All statuses')}</option>
          <option value="active">{t('Active')}</option>
          <option value="inactive">{t('Inactive')}</option>
        </select>
      </div>

      <div className="hidden md:block bg-white rounded-xl border border-slate-200 shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[960px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="text-left px-3 py-2 font-semibold">{t('Name')}</th>
                <th className="text-left px-3 py-2 font-semibold">{t('Email')}</th>
                <th className="text-left px-3 py-2 font-semibold">{t('Phone')}</th>
                <th className="text-left px-3 py-2 font-semibold">{t('Business')}</th>
                <th className="text-left px-3 py-2 font-semibold">{t('Branch')}</th>
                <th className="text-left px-3 py-2 font-semibold">{t('Role')}</th>
                <th className="text-left px-3 py-2 font-semibold">{t('Status')}</th>
                <th className="text-left px-3 py-2 font-semibold">{t('Last login')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && <tr><td colSpan={8} className="px-3 py-3 text-center text-slate-400">{t('No accounts found.')}</td></tr>}
              {filtered.map((a) => (
                <tr key={a.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="px-3 py-2">
                    <div className="font-semibold text-slate-900">{a.fullName || '—'}</div>
                    <div className="text-xs text-slate-400">{a.username ? `@${a.username}` : ''}</div>
                  </td>
                  <td className="px-3 py-2 text-slate-700">{a.email || '—'}</td>
                  <td className="px-3 py-2 text-slate-700">{a.phone || '—'}</td>
                  <td className={`px-3 py-2 ${a.businessName ? 'text-slate-700' : 'text-amber-700 font-semibold'}`}>{businessText(a)}</td>
                  <td className="px-3 py-2 text-slate-700">{a.branchName || '—'}</td>
                  <td className="px-3 py-2 text-slate-700">{roleText(a.role)}</td>
                  <td className="px-3 py-2">{badge(a)}</td>
                  <td className="px-3 py-2 text-slate-400">{lastLogin(a)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="platform-business-cards md:hidden space-y-3">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-10 text-center text-sm text-slate-500">
            {t('No accounts found.')}
          </div>
        ) : filtered.map((a) => (
          <article key={a.id} className="platform-business-card rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-base font-bold text-slate-900">{a.fullName || '—'}</h2>
                <p className="mt-1 truncate text-xs text-slate-500">{a.email || '—'}</p>
                <p className="mt-0.5 truncate text-xs text-slate-500">{a.username ? `@${a.username}` : ''}{a.username && a.phone ? ' · ' : ''}{a.phone}</p>
              </div>
              {badge(a)}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-sm">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{t('Business')}</p>
                <p className={`mt-0.5 truncate font-semibold ${a.businessName ? 'text-slate-800' : 'text-amber-700'}`}>{businessText(a)}</p>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{t('Branch')}</p>
                <p className="mt-0.5 truncate font-semibold text-slate-800">{a.branchName || '—'}</p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{t('Role')}</p>
                <p className="mt-0.5 font-semibold text-slate-800">{roleText(a.role)}</p>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{t('Last login')}</p>
                <p className="mt-0.5 truncate text-slate-700">{lastLogin(a)}</p>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  )
}
