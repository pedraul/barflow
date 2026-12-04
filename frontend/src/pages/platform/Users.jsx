import React, { useEffect, useMemo, useState } from 'react'
import { Check, Eye, EyeOff, X } from 'lucide-react'
import { fetchAdmins, createAdmin, updateAdmin, resetAdminPassword, deleteAdmin } from '../../api/endpoints'
import { useToast } from '../../context/ToastContext'
import { useAuth } from '../../context/AuthContext'
import { usePreferences } from '../../context/PreferencesContext'
import { RecordActions, RecordBadge, RecordButton, RecordCard, RecordEmpty, RecordFab } from '../../components/RecordCard'

const ALL_PERMISSIONS = ['businesses', 'subscriptions', 'payments', 'users', 'reports', 'settings', 'backup']
const ROLES = ['super_admin', 'admin', 'billing']
const ROLE_LABELS = { super_admin: 'Super Admin', admin: 'Admin', billing: 'Billing' }
const PERMISSION_LABELS = {
  businesses: 'Businesses',
  subscriptions: 'Subscriptions',
  payments: 'Payments',
  users: 'Users',
  reports: 'Reports',
  settings: 'Settings',
  backup: 'Backup',
}
const MIN_PASSWORD = 6

const errorText = (e, fallback) => e?.response?.data?.error || e?.response?.data?.message || fallback

export default function Users() {
  const { showSuccess } = useToast()
  const { user } = useAuth()
  const { t, language } = usePreferences()
  const [admins, setAdmins] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [pageError, setPageError] = useState('')
  const [q, setQ] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [roleFilter, setRoleFilter] = useState('all')
  // One sheet at a time: { type: 'form' | 'password' | 'delete', ... }
  const [sheet, setSheet] = useState(null)
  const [sheetError, setSheetError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { load() }, [])

  // Escape closes the open sheet, as on any dialog.
  useEffect(() => {
    if (!sheet) return undefined
    const onKey = (e) => { if (e.key === 'Escape' && !busy) closeSheet() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [sheet, busy])

  const load = async () => {
    setLoadError('')
    try {
      setAdmins(await fetchAdmins())
    } catch (e) {
      console.error('Failed to load admins:', e)
      setLoadError(errorText(e, t('Could not load administrators.')))
    } finally {
      setLoading(false)
    }
  }

  const openSheet = (next) => { setSheetError(''); setSheet(next) }
  const closeSheet = () => { setSheetError(''); setSheet(null) }

  const isSelf = (a) => user?.id != null && String(user.id) === String(a.id)
  // Same rules as the server: nobody removes their own account; only a super admin removes
  // another super admin, and one active super admin always remains.
  const iAmSuperAdmin = String(user?.role || '').toLowerCase() === 'super_admin'
  const isLastSuperAdmin = (a) => a.role === 'super_admin' && a.isActive
    && !admins.some((other) => other.id !== a.id && other.role === 'super_admin' && other.isActive)
  const mayRemove = (a) => !isSelf(a) && (a.role !== 'super_admin' || (iAmSuperAdmin && !isLastSuperAdmin(a)))
  // Turning an account back on is always allowed; turning it off follows the rules above.
  const canDeactivate = (a) => (!a.isActive && !isSelf(a)) || mayRemove(a)
  const canDelete = (a) => mayRemove(a)

  const openCreate = () => openSheet({ type: 'form', mode: 'create', name: '', email: '', phone: '', password: '', role: 'admin', permissions: ['businesses', 'subscriptions', 'payments', 'reports'] })
  const openEdit = (a) => openSheet({ type: 'form', mode: 'edit', id: a.id, name: a.name || '', email: a.email || '', phone: a.phone || '', role: a.role, permissions: a.permissions || [] })

  // Runs a change; a failure is shown in the open sheet, or above the list when none is open.
  const run = async (action, success) => {
    const inSheet = !!sheet
    setBusy(true)
    setSheetError('')
    setPageError('')
    try {
      await action()
      closeSheet()
      await load()
      showSuccess(success)
    } catch (e) {
      const message = errorText(e, t('Something went wrong. Please try again.'))
      if (inSheet) setSheetError(message)
      else setPageError(message)
    } finally {
      setBusy(false)
    }
  }

  const saveForm = (e) => {
    e.preventDefault()
    const f = sheet
    const payload = { name: f.name.trim(), email: f.email.trim(), phone: f.phone.trim(), role: f.role, permissions: f.permissions }
    if (f.mode === 'create') {
      if (f.password.length < MIN_PASSWORD) { setSheetError(t('Password must be at least 6 characters.')); return }
      run(() => createAdmin({ ...payload, password: f.password }), t('Changes saved successfully.'))
    } else {
      run(() => updateAdmin(f.id, payload), t('Changes saved successfully.'))
    }
  }

  const savePassword = (e) => {
    e.preventDefault()
    if (sheet.password.length < MIN_PASSWORD) { setSheetError(t('Password must be at least 6 characters.')); return }
    run(() => resetAdminPassword(sheet.admin.id, sheet.password), t('Password reset successfully.'))
  }

  const toggleActive = (a) => run(() => updateAdmin(a.id, { isActive: !a.isActive }), t('Status updated successfully.'))
  const remove = (a) => run(() => deleteAdmin(a.id), t('Deleted successfully.'))

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return admins.filter((a) => {
      if (statusFilter === 'active' && !a.isActive) return false
      if (statusFilter === 'inactive' && a.isActive) return false
      if (roleFilter !== 'all' && a.role !== roleFilter) return false
      return !needle || [a.name, a.email, a.phone, ROLE_LABELS[a.role] || a.role].some((v) => String(v || '').toLowerCase().includes(needle))
    })
  }, [admins, q, statusFilter, roleFilter])

  const formatDate = (value, withTime = true) => {
    if (!value) return t('Never')
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return t('Never')
    const options = withTime
      ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
      : { day: 'numeric', month: 'short', year: 'numeric' }
    try {
      return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : language, options).format(date)
    } catch {
      return withTime ? date.toLocaleString() : date.toLocaleDateString()
    }
  }
  const roleText = (a) => (ROLE_LABELS[a.role] ? t(ROLE_LABELS[a.role]) : a.role)
  const accessText = (a) => (a.role === 'super_admin' ? t('Full access') : `${(a.permissions || []).length} ${t('module(s)')}`)
  const statusBadge = (a) => <RecordBadge tone={a.isActive ? 'emerald' : 'red'}>{a.isActive ? t('Active') : t('Inactive')}</RecordBadge>
  const nameWithYou = (a) => (
    <>
      {a.name}
      {isSelf(a) && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 align-middle text-[10px] font-semibold uppercase tracking-wide text-slate-600">{t('You')}</span>}
    </>
  )
  // Why a card has no Deactivate or Delete button.
  const lockedNote = (a) => {
    if (isSelf(a)) return t('You cannot deactivate or delete your own account.')
    if (a.role !== 'super_admin' || mayRemove(a)) return ''
    if (!iAmSuperAdmin) return t('Only a super admin can deactivate or delete another super admin.')
    return t('The last active super admin cannot be deactivated or deleted.')
  }
  const openPassword = (a) => openSheet({ type: 'password', admin: a, password: '', show: false })

  return (
    <div className="admin-users record-list space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('Users')}</h1>
          <p className="text-sm text-slate-500 mt-1">{admins.length} {t('platform administrators')}</p>
        </div>
        <button type="button" onClick={openCreate} className="record-list-add px-4 py-2 text-sm bg-indigo-600 text-white font-semibold rounded-lg hover:bg-indigo-700 transition inline-flex items-center gap-2">
          {t('Create Admin')}
        </button>
      </div>

      {/* Filters, as on the Businesses page */}
      <div className="record-filters flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[220px]">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search name, email, phone...')} aria-label={t('Search admins...')}
            className="w-full pl-3 pr-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none" />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label={t('Status')} className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500 outline-none">
          <option value="all">{t('All statuses')}</option>
          <option value="active">{t('Active')}</option>
          <option value="inactive">{t('Inactive')}</option>
        </select>
        <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} aria-label={t('Role')} className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500 outline-none">
          <option value="all">{t('All roles')}</option>
          {ROLES.map((r) => <option key={r} value={r}>{t(ROLE_LABELS[r])}</option>)}
        </select>
      </div>

      {(loadError || pageError) && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          <span>{loadError || pageError}</span>
          {loadError
            ? <button type="button" onClick={() => { setLoading(true); load() }} className="font-semibold underline">{t('Retry')}</button>
            : <button type="button" onClick={() => setPageError('')} aria-label={t('Close')} title={t('Close')}><X size={16} aria-hidden="true" /></button>}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-20"><div className="animate-spin w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full" /></div>
      ) : (
        <>
          {/* Computers: table */}
          <div className="hidden md:block bg-white rounded-xl border border-slate-200 shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="text-left px-3 py-2 font-semibold">{t('Administrator')}</th>
                    <th className="text-left px-3 py-2 font-semibold">{t('Role')}</th>
                    <th className="text-left px-3 py-2 font-semibold">{t('Permissions')}</th>
                    <th className="text-left px-3 py-2 font-semibold">{t('Last Login')}</th>
                    <th className="text-left px-3 py-2 font-semibold">{t('Status')}</th>
                    <th className="sticky right-0 z-20 text-right px-3 py-2 font-semibold bg-slate-50">{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 && <tr><td colSpan={6} className="px-3 py-3 text-center text-slate-400">{t('No admins found.')}</td></tr>}
                  {filtered.map((a) => (
                    <tr key={a.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900">{nameWithYou(a)}</div>
                        <div className="text-xs text-slate-400">{a.email}</div>
                        {a.phone && <div className="text-xs text-slate-400">{a.phone}</div>}
                      </td>
                      <td className="px-3 py-2 text-slate-700">{roleText(a)}</td>
                      <td className="px-3 py-2 text-slate-700">{accessText(a)}</td>
                      <td className="px-3 py-2 text-slate-400">{formatDate(a.lastLogin)}</td>
                      <td className="px-3 py-2">{statusBadge(a)}</td>
                      <td className="sticky right-0 z-10 px-3 py-2 bg-white text-right">
                        <div className="flex min-w-max justify-end gap-1.5">
                          <TableButton label={t('Edit')} onClick={() => openEdit(a)} color="text-blue-600 hover:bg-blue-50" />
                          <TableButton label={t('Reset password')} onClick={() => openPassword(a)} color="text-slate-600 hover:bg-slate-100" />
                          {canDeactivate(a) && (
                            <TableButton label={t(a.isActive ? 'Deactivate' : 'Activate')} onClick={() => toggleActive(a)} disabled={busy} color={a.isActive ? 'text-amber-600 hover:bg-amber-50' : 'text-emerald-600 hover:bg-emerald-50'} />
                          )}
                          {canDelete(a) && (
                            <TableButton label={t('Delete')} onClick={() => openSheet({ type: 'delete', admin: a })} color="text-red-600 hover:bg-red-50" />
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Phones: cards, in the same format as the Businesses page */}
          <div className="record-cards md:hidden space-y-3">
            {filtered.length === 0 ? (
              <RecordEmpty>{t('No admins found.')}</RecordEmpty>
            ) : filtered.map((a) => (
              <RecordCard
                key={a.id}
                title={nameWithYou(a)}
                lines={[a.email, a.phone]}
                badge={statusBadge(a)}
                facts={[
                  { label: t('Role'), value: roleText(a) },
                  { label: t('Permissions'), value: accessText(a) },
                  { label: t('Last Login'), value: formatDate(a.lastLogin) },
                  { label: t('Registered'), value: a.createdAt ? formatDate(a.createdAt, false) : t('N/A') },
                ]}
              >
                <RecordActions first>
                  <RecordButton tone="indigo" onClick={() => openEdit(a)}>{t('Edit')}</RecordButton>
                  <RecordButton tone="outline" onClick={() => openPassword(a)}>{t('Reset password')}</RecordButton>
                </RecordActions>
                {(canDeactivate(a) || canDelete(a)) && (
                  <RecordActions>
                    {canDeactivate(a) && (
                      <RecordButton tone={a.isActive ? 'amber' : 'emerald'} onClick={() => toggleActive(a)} disabled={busy}>{t(a.isActive ? 'Deactivate' : 'Activate')}</RecordButton>
                    )}
                    {canDelete(a) && (
                      <RecordButton tone="red" onClick={() => openSheet({ type: 'delete', admin: a })}>{t('Delete')}</RecordButton>
                    )}
                  </RecordActions>
                )}
                {lockedNote(a) && <p className="mt-2 text-[11px] leading-4 text-slate-500">{lockedNote(a)}</p>}
              </RecordCard>
            ))}
          </div>
        </>
      )}

      <RecordFab label={t('Create Admin')} onClick={openCreate} />

      {sheet?.type === 'form' && (
        <Sheet onClose={busy ? undefined : closeSheet} label={sheet.mode === 'create' ? t('Create Admin') : t('Edit Admin')} className="admin-form-sheet">
          <form onSubmit={saveForm} className="admin-form">
            <div className="admin-form-head">
              <h2>{sheet.mode === 'create' ? t('Create Admin') : t('Edit Admin')}</h2>
              <button type="button" onClick={closeSheet} aria-label={t('Close')} title={t('Close')}><X aria-hidden="true" /></button>
            </div>
            <div className="admin-form-body">
              <Field label={t('Full Name')} value={sheet.name} onChange={(v) => setSheet({ ...sheet, name: v })} autoComplete="name" required />
              <Field label={t('Email')} type="email" value={sheet.email} onChange={(v) => setSheet({ ...sheet, email: v })} autoComplete="email" inputMode="email" autoCapitalize="none" required />
              <Field label={t('Phone')} type="tel" value={sheet.phone} onChange={(v) => setSheet({ ...sheet, phone: v })} autoComplete="tel" inputMode="tel" />
              {sheet.mode === 'create' && (
                <PasswordField
                  label={t('Password')}
                  hint={t('At least 6 characters')}
                  value={sheet.password}
                  shown={!!sheet.show}
                  onToggle={() => setSheet({ ...sheet, show: !sheet.show })}
                  onChange={(v) => setSheet({ ...sheet, password: v })}
                  t={t}
                />
              )}

              <div className="admin-field">
                <span className="admin-field-label" id="admin-role-label">{t('Role')}</span>
                <div className="admin-segmented" role="radiogroup" aria-labelledby="admin-role-label">
                  {ROLES.map((r) => (
                    <button
                      key={r}
                      type="button"
                      role="radio"
                      aria-checked={sheet.role === r}
                      className={sheet.role === r ? 'is-active' : ''}
                      onClick={() => setSheet({ ...sheet, role: r })}
                    >
                      {t(ROLE_LABELS[r])}
                    </button>
                  ))}
                </div>
              </div>

              <div className="admin-field">
                <span className="admin-field-label">{t('Permissions')}</span>
                <div className="admin-perm-grid">
                  {ALL_PERMISSIONS.map((p) => {
                    const on = sheet.role === 'super_admin' || sheet.permissions.includes(p)
                    return (
                      <button
                        key={p}
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        disabled={sheet.role === 'super_admin'}
                        className={`admin-perm-chip${on ? ' is-on' : ''}`}
                        onClick={() => setSheet({ ...sheet, permissions: sheet.permissions.includes(p) ? sheet.permissions.filter((x) => x !== p) : [...sheet.permissions, p] })}
                      >
                        <span className="admin-perm-check">{on && <Check aria-hidden="true" />}</span>
                        <span>{t(PERMISSION_LABELS[p])}</span>
                      </button>
                    )
                  })}
                </div>
                {sheet.role === 'super_admin' && <p className="admin-field-hint">{t('Super admins always have full access.')}</p>}
              </div>
              {sheetError && <p className="admin-sheet-error" role="alert">{sheetError}</p>}
            </div>
            <div className="admin-form-foot">
              <button type="button" className="admin-btn admin-btn-secondary" onClick={closeSheet} disabled={busy}>{t('Cancel')}</button>
              <button type="submit" className="admin-btn admin-btn-primary" disabled={busy}>
                {busy ? t('Saving...') : sheet.mode === 'create' ? t('Create') : t('Save')}
              </button>
            </div>
          </form>
        </Sheet>
      )}

      {sheet?.type === 'password' && (
        <Sheet onClose={busy ? undefined : closeSheet} label={t('Reset password')}>
          <form onSubmit={savePassword}>
            <h2>{t('Reset password')}</h2>
            <p>{t('Set a new password for')} <strong>{sheet.admin.name}</strong>.</p>
            <div className="admin-sheet-fields">
              <PasswordField
                label={t('New password')}
                hint={t('At least 6 characters')}
                value={sheet.password}
                shown={!!sheet.show}
                onToggle={() => setSheet({ ...sheet, show: !sheet.show })}
                onChange={(v) => setSheet({ ...sheet, password: v })}
                autoFocus
                t={t}
              />
            </div>
            {sheetError && <p className="admin-sheet-error" role="alert">{sheetError}</p>}
            <div className="admin-sheet-buttons">
              <button type="button" className="admin-btn admin-btn-secondary" onClick={closeSheet} disabled={busy}>{t('Cancel')}</button>
              <button type="submit" className="admin-btn admin-btn-primary" disabled={busy}>{busy ? t('Saving...') : t('Save password')}</button>
            </div>
          </form>
        </Sheet>
      )}

      {sheet?.type === 'delete' && (
        <Sheet onClose={busy ? undefined : closeSheet} label={t('Delete admin?')}>
          <h2>{t('Delete admin?')}</h2>
          <p><strong>{sheet.admin.name}</strong> {t('will lose access to the admin area. This cannot be undone.')}</p>
          {sheetError && <p className="admin-sheet-error" role="alert">{sheetError}</p>}
          <div className="admin-sheet-buttons">
            <button type="button" className="admin-btn admin-btn-secondary" onClick={closeSheet} disabled={busy}>{t('Cancel')}</button>
            <button type="button" className="admin-btn admin-btn-danger" onClick={() => remove(sheet.admin)} disabled={busy}>{busy ? t('Deleting...') : t('Delete')}</button>
          </div>
        </Sheet>
      )}
    </div>
  )
}

// Uses the app's dialog styles: centred on computers, a bottom sheet on phones (styles/mobile.css).
function Sheet({ onClose, label, className = '', children }) {
  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div className={`confirm-dialog admin-sheet ${className}`} role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  )
}

// A labelled button in the computer table, as on the Businesses page.
function TableButton({ label, onClick, disabled = false, color }) {
  return (
    <button type="button" title={label} onClick={onClick} disabled={disabled} className={`whitespace-nowrap rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold transition disabled:opacity-40 ${color}`}>
      {label}
    </button>
  )
}

function Field({ label, value, onChange, type = 'text', ...rest }) {
  return (
    <label className="admin-field">
      <span className="admin-field-label">{label}</span>
      <input className="admin-input" type={type} value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...rest} />
    </label>
  )
}

function PasswordField({ label, hint, value, shown, onToggle, onChange, autoFocus = false, t }) {
  return (
    <label className="admin-field">
      <span className="admin-field-label">{label}</span>
      <span className="admin-input-wrap">
        <input
          className="admin-input"
          type={shown ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="new-password"
          autoFocus={autoFocus}
          minLength={MIN_PASSWORD}
          required
        />
        <button type="button" className="admin-input-eye" onClick={onToggle} aria-label={shown ? t('Hide password') : t('Show password')} title={shown ? t('Hide password') : t('Show password')}>
          {shown ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
        </button>
      </span>
      {hint && <span className="admin-field-hint">{hint}</span>}
    </label>
  )
}
