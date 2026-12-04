import React, { useEffect, useMemo, useState } from 'react'
import { useOwner } from '../../context/OwnerContext'
import { X } from 'lucide-react'
import { usePreferences } from '../../context/PreferencesContext'
import Modal from '../../components/Modal'
import { RecordActions, RecordBadge, RecordButton, RecordCard, RecordEmpty, RecordFab } from '../../components/RecordCard'
import { useLiveRefresh } from '../../live/liveUpdates'

const ROLES = ['manager', 'accountant', 'waiter', 'kitchen', 'bar', 'operator']
const fmt = (v) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'RWF', minimumFractionDigits: 0 }).format(v || 0)

export default function UserManagement() {
  // Reload when someone else in the business changes data (web or app).
  useLiveRefresh(() => loadUsers())
  const { t } = usePreferences()
  const { fetchUsers, createUser, updateUser, deleteUser, resetUserPassword, fetchBranches, activeBranchId, loading } = useOwner()
  const [users, setUsers] = useState([])
  const [branches, setBranches] = useState([])
  const [showModal, setShowModal] = useState(false)
  const [editingUser, setEditingUser] = useState(null)
  const [form, setForm] = useState({ username: '', fullName: '', email: '', phone: '', password: '', role: 'waiter', branch: '', salary: '', isActive: true, avatar: '' })
  const [resetUser, setResetUser] = useState(null)
  const [newPassword, setNewPassword] = useState('')
  const [pwError, setPwError] = useState('')
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [message, setMessage] = useState('')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const activeBranches = branches.filter((branch) => branch.isActive)
  // The top-bar branch limits the list; say so, or an empty list looks like "no staff".
  const shownBranch = activeBranchId !== 'all' ? branches.find((branch) => branch.id === activeBranchId)?.name : ''
  // The business's main branch: the one marked main, else one named "Main Branch", else the oldest.
  const mainBranch = activeBranches.find((b) => b.isMain)
    || activeBranches.find((b) => String(b.name || '').trim().toLowerCase() === 'main branch')
    || activeBranches[0]
  // The branch the dropdown shows when the user hasn't picked one: the top-bar branch, else the main branch.
  const defaultBranchId = activeBranchId !== 'all' && activeBranches.some((b) => b.id === activeBranchId)
    ? activeBranchId
    : mainBranch?.id || ''
  const selectedBranch = form.branch || defaultBranchId

  useEffect(() => {
    loadUsers()
    fetchBranches().then(setBranches).catch(() => setBranches([]))
  }, [activeBranchId])

  const loadUsers = async () => {
    try {
      setUsers(await fetchUsers())
    } catch (e) {
      console.error(e)
      setMessage(`${t('Could not load the staff list.')} ${e.message || ''}`.trim())
    }
  }

  const openCreate = () => {
    setEditingUser(null)
    setForm({ username: '', fullName: '', email: '', phone: '', password: '', role: 'waiter', branch: '', salary: '', isActive: true, avatar: '' })
    setFormError('')
    setShowModal(true)
  }

  const openEdit = (u) => {
    setEditingUser(u)
    setForm({ username: u.username || '', fullName: u.fullName || u.name, email: u.email, phone: u.phone || '', password: '', role: u.role, branch: u.branchId || '', salary: (u.salary || 0).toString(), isActive: u.isActive !== false, avatar: u.avatar || '' })
    setShowModal(true)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setMessage('')
    setFormError('')
    setSaving(true)
    try {
      if (editingUser) {
        const payload = {}
        if (form.username !== (editingUser.username || '')) payload.username = form.username
        if (form.fullName !== (editingUser.fullName || editingUser.name)) payload.fullName = form.fullName
        if (form.email !== editingUser.email) payload.email = form.email
        if (form.phone !== (editingUser.phone || '')) payload.phone = form.phone
        if (form.role !== editingUser.role) payload.role = form.role
        payload.branch = selectedBranch || null
        payload.salary = parseFloat(form.salary) || 0
        payload.isActive = form.isActive
        await updateUser(editingUser.id, payload)
      } else {
        await createUser({ ...form, branch: selectedBranch, salary: parseFloat(form.salary) || 0 })
      }
      setShowModal(false)
      await loadUsers()
      setMessage(editingUser ? t('User updated successfully.') : t('Employee created successfully.'))
    } catch (e) {
      // Show the error inside the modal; the page-level message is hidden behind it.
      const message = e.message || t('Request failed')
      setFormError(/already exists/i.test(message)
        ? t('This email or username is already used by an account on BarFlow: in your business (another branch, a deactivated account or your own owner account) or in another business. Use a different email and username.')
        : message)
    } finally {
      setSaving(false)
    }
  }

  const handleResetPassword = async (e) => {
    e.preventDefault()
    if (!newPassword || newPassword.length < 6) { setPwError(t('Password must be at least 6 characters.')); return }
    setPwError('')
    try {
      await resetUserPassword(resetUser.id, newPassword)
      closeReset()
      setMessage(t('Password reset successfully.'))
    } catch (err) { setPwError(err.message || t('Request failed')) }
  }
  const openReset = (u) => { setResetUser(u); setNewPassword(''); setPwError('') }
  const closeReset = () => { setResetUser(null); setNewPassword(''); setPwError('') }

  const handleDelete = async (u) => {
    if (!window.confirm(`${t('Remove account for')} ${u.fullName || u.name}? ${t('Accounts with required order or other history will be deactivated instead.')}`)) return
    try {
      const result = await deleteUser(u.id)
      setMessage(result?.message || t('User deleted successfully.'))
      await loadUsers()
    } catch (e) { setMessage(e.message) }
  }

  const toggleStatus = async (u) => {
    try {
      await updateUser(u.id, { isActive: !u.isActive })
      await loadUsers()
      setMessage(u.isActive ? t('User deactivated successfully.') : t('User activated successfully.'))
    } catch (e) { setMessage(e.message) }
  }

  const isActive = (u) => u.isActive !== false
  const roleText = (role) => (role ? t(role.charAt(0).toUpperCase() + role.slice(1)) : '—')
  const visibleUsers = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false
      if (statusFilter === 'active' && !isActive(u)) return false
      if (statusFilter === 'inactive' && isActive(u)) return false
      return !needle || [u.fullName, u.name, u.username, u.email, u.phone].some((v) => String(v || '').toLowerCase().includes(needle))
    })
  }, [users, query, roleFilter, statusFilter])
  const statusBadge = (u) => <RecordBadge tone={isActive(u) ? 'emerald' : 'red'}>{isActive(u) ? t('Active') : t('Inactive')}</RecordBadge>

  return (
    <div className="staff-registry-page record-list p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('Staff Registry')}</h1>
          <p className="text-sm text-slate-500 mt-1">
            {users.length} {t('staff accounts')}
            {shownBranch ? ` · ${t('Branch')}: ${shownBranch}` : ` · ${t('All branches')}`}
          </p>
        </div>
        <button type="button" onClick={openCreate} className="record-list-add px-4 py-2 text-sm bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 transition inline-flex items-center gap-2">
          {t('Register New Employee')}
        </button>
      </div>

      {/* Filters, as on the platform Businesses page */}
      <div className="record-filters flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[220px]">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search name, email, phone...')} aria-label={t('Search users')}
            className="w-full pl-3 pr-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none" />
        </div>
        {/* The branch is picked in the top bar, as on every owner page. */}
        <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} aria-label={t('Role')} className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-blue-500 outline-none">
          <option value="all">{t('All roles')}</option>
          {ROLES.map((r) => <option key={r} value={r}>{roleText(r)}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label={t('Status')} className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-blue-500 outline-none">
          <option value="all">{t('All statuses')}</option>
          <option value="active">{t('Active')}</option>
          <option value="inactive">{t('Inactive')}</option>
        </select>
      </div>

      {message && <div className="p-4 bg-blue-50 border border-blue-200 text-blue-800 rounded-xl text-sm font-medium">{message}</div>}

      {/* Computers: table */}
      <div className="staff-registry-table-card hidden md:block bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="staff-registry-table-scroll overflow-x-auto">
          <table className="staff-registry-table w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200">
                {['Name', 'Username', 'Email', 'Phone', 'Role', 'Branch', 'Salary', 'Status', 'Actions'].map((h) => (
                  <th key={h} className={`text-left p-2 font-semibold text-slate-500 text-xs uppercase tracking-wider ${h === 'Actions' ? 'sticky right-0 z-20 min-w-[176px] bg-white shadow-[-8px_0_12px_-12px_rgba(15,23,42,0.5)]' : ''}`}>{t(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleUsers.map((u) => (
                <tr key={u.id} className="group hover:bg-slate-50 transition">
                  <td className="p-2 font-medium text-slate-900">{u.fullName || u.name}</td>
                  <td className="p-2 text-slate-600">{u.username || '—'}</td>
                  <td className="p-2 text-slate-600">{u.email}</td>
                  <td className="p-2 text-slate-600">{u.phone || '—'}</td>
                  <td className="p-2">
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-medium role-pill role-${u.role}`}>{u.role}</span>
                  </td>
                  <td className="p-2 text-slate-600">{u.branchName || u.branch || '—'}</td>
                  <td className="p-2 font-medium text-slate-900">{fmt(u.salary)}</td>
                  <td className="p-2">
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-medium ${isActive(u) ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
                      {isActive(u) ? t('Active') : t('Inactive')}
                    </span>
                  </td>
                  <td className="staff-registry-actions p-2">
                    <div className="flex items-center gap-2">
                      <button onClick={() => openEdit(u)} className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition" title={t('Edit')}>{t('Edit')}</button>
                      <button onClick={() => handleDelete(u)} className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg transition" title={t('Delete')}>{t('Delete')}</button>
                      <button onClick={() => toggleStatus(u)} className={`p-1.5 rounded-lg transition ${isActive(u) ? 'text-amber-600 hover:bg-amber-50' : 'text-emerald-600 hover:bg-emerald-50'}`} title={isActive(u) ? t('Deactivate') : t('Activate')}>{isActive(u) ? t('Deactivate') : t('Activate')}</button>
                      <button onClick={() => openReset(u)} className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg transition" title={t('Reset password')}>{t('Reset password')}</button>
                    </div>
                  </td>
                </tr>
              ))}
              {!visibleUsers.length && (
                <tr><td colSpan={9} className="p-8 text-center text-slate-400">{t('No staff records found.')}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Phones: cards, in the same format as the platform Businesses page */}
      <div className="record-cards md:hidden space-y-3">
        {!visibleUsers.length ? (
          <RecordEmpty>{t('No staff records found.')}</RecordEmpty>
        ) : visibleUsers.map((u) => (
          <RecordCard
            key={u.id}
            title={u.fullName || u.name}
            lines={[u.email, u.phone]}
            badge={statusBadge(u)}
            facts={[
              { label: t('Role'), value: roleText(u.role) },
              { label: t('Branch'), value: u.branchName || u.branch || '—' },
              { label: t('Salary'), value: fmt(u.salary) },
              { label: t('Username'), value: u.username || '—' },
            ]}
          >
            <RecordActions first>
              <RecordButton tone="blue" onClick={() => openEdit(u)}>{t('Edit')}</RecordButton>
              <RecordButton tone="outline" onClick={() => openReset(u)}>{t('Reset password')}</RecordButton>
            </RecordActions>
            <RecordActions>
              <RecordButton tone={isActive(u) ? 'amber' : 'emerald'} onClick={() => toggleStatus(u)}>{isActive(u) ? t('Deactivate') : t('Activate')}</RecordButton>
              <RecordButton tone="red" onClick={() => handleDelete(u)}>{t('Delete')}</RecordButton>
            </RecordActions>
          </RecordCard>
        ))}
      </div>

      {loading && <p className="text-center text-slate-400">{t('Loading…')}</p>}

      <RecordFab label={t('New employee')} onClick={openCreate} tone="blue" />

      {resetUser && (
        <Modal title={t('Reset password')} onClose={closeReset}>
          <form onSubmit={handleResetPassword}>
            <p>{t('Set a new password for')} <strong>{resetUser.fullName || resetUser.name}</strong>.</p>
            <label className="mt-4 block">
              <span className="block text-sm font-semibold text-slate-700 mb-1.5">{t('New password')}</span>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={t('New password (min 6 chars)')}
                autoComplete="new-password"
                autoFocus
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:border-blue-500"
              />
            </label>
            {pwError && <div role="alert" className="mt-3 p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm font-medium">{pwError}</div>}
            <div className="owner-reset-actions mt-5 flex justify-end gap-3">
              <button type="button" onClick={closeReset} className="px-4 py-2 border border-slate-200 text-slate-700 rounded-lg font-medium hover:bg-slate-50 transition">{t('Cancel')}</button>
              <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition">{t('Save password')}</button>
            </div>
          </form>
        </Modal>
      )}

      {showModal && (
        <div className="owner-user-modal-backdrop fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => setShowModal(false)}>
          <div className="owner-user-modal bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="owner-user-modal-header flex justify-between items-center p-5 border-b border-slate-200">
              <h2 className="text-lg font-bold text-slate-900">{editingUser ? t('Edit Employee') : t('Register New Employee')}</h2>
              <button onClick={() => setShowModal(false)} className="text-slate-400 hover:text-slate-600"><X size={20} /></button>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">{t('Username')}</label>
                <input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder={t('e.g. john.doe')} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-500" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">{t('Full Name *')}</label>
                <input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-500" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">{t('Email *')}</label>
                <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-500" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">{t('Phone Number')}</label>
                <input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder={t('e.g. 0788123456')} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-500" />
              </div>
              {!editingUser && (
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">{t('Password *')}</label>
                  <input type="password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-500" />
                </div>
              )}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">{t('Role *')}</label>
                <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-500">
                  {ROLES.map((r) => <option key={r} value={r}>{r.charAt(0).toUpperCase() + r.slice(1)}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">{t('Branch')}</label>
                <select value={selectedBranch} onChange={(e) => setForm({ ...form, branch: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-500">
                  {!activeBranches.length && <option value="">{t('Main Branch will be created automatically')}</option>}
                  {activeBranches.map((branch) => <option key={branch.id} value={branch.id}>{branch.id === mainBranch?.id ? `${branch.name} (${t('Main branch')})` : branch.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">{t('Salary')}</label>
                <input type="number" value={form.salary} onChange={(e) => setForm({ ...form, salary: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-500" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">{t('Active')}</label>
                <select value={form.isActive.toString()} onChange={(e) => setForm({ ...form, isActive: e.target.value === 'true' })} className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-500">
                  <option value="true">{t('Active')}</option>
                  <option value="false">{t('Inactive')}</option>
                </select>
              </div>
              {formError && <div role="alert" className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm font-medium">{formError}</div>}
              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 border border-slate-200 text-slate-700 rounded-lg font-medium hover:bg-slate-50 transition">{t('Cancel')}</button>
                <button type="submit" disabled={saving} className="px-4 py-2 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition disabled:opacity-60">{saving ? t('Saving…') : editingUser ? t('Save Changes') : t('Create Employee')}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
