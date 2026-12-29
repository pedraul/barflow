import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchStaffPermissions, updateManagerBranches, updateStaffPermissions } from '../../api/endpoints'
import { usePreferences } from '../../context/PreferencesContext'
import { useLiveRefresh } from '../../live/liveUpdates'

/** Accessible on/off switch (a button, so global mobile input rules don't distort it). */
function AccessSwitch({ checked, disabled, label, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`access-switch${checked ? ' is-on' : ''}${disabled ? ' is-busy' : ''}`}
    >
      <span className="access-switch-knob" />
    </button>
  )
}

// Some permissions are limited to certain roles (e.g. "Add tables" is managers only).
const canHave = (permission, user) =>
  !permission.roles || permission.roles.includes(String(user?.role || '').toLowerCase())

const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()

/** Owner grants / revokes per-worker access. Each toggle saves immediately. */
export default function StaffAccess() {
  // Reload when someone else in the business changes data (web or app).
  useLiveRefresh(() => load())
  const { t } = usePreferences()
  const [catalog, setCatalog] = useState([])
  const [users, setUsers] = useState([])
  const [branches, setBranches] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [savingKey, setSavingKey] = useState(null)
  const [search, setSearch] = useState('')

  const load = useCallback(async () => {
    try {
      const data = await fetchStaffPermissions()
      setCatalog(data.catalog || [])
      setUsers(data.users || [])
      setBranches(data.branches || [])
      setError(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const toggle = async (u, key) => {
    const next = u.permissions.includes(key) ? u.permissions.filter((p) => p !== key) : [...u.permissions, key]
    setSavingKey(`${u.id}:${key}`)
    try {
      const result = await updateStaffPermissions(u.id, next)
      setUsers((list) => list.map((x) => (x.id === u.id ? { ...x, permissions: result.permissions } : x)))
      setError(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setSavingKey(null)
    }
  }

  // A manager runs their own branch; the owner can give them other branches too.
  const toggleBranch = async (u, branchId) => {
    const current = u.extraBranchIds || []
    const next = current.includes(branchId) ? current.filter((id) => id !== branchId) : [...current, branchId]
    setSavingKey(`${u.id}:branch:${branchId}`)
    try {
      const result = await updateManagerBranches(u.id, next)
      setUsers((list) => list.map((x) => (x.id === u.id ? { ...x, extraBranchIds: result.extraBranchIds || [] } : x)))
      setError(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setSavingKey(null)
    }
  }

  const managers = useMemo(() => users.filter((u) => String(u.role || '').toLowerCase() === 'manager'), [users])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? users.filter((u) => `${u.name} ${u.role} ${u.branch}`.toLowerCase().includes(q)) : users
  }, [users, search])

  return (
    <div className="page staff-access-page">
      <div className="user-page-heading">
        <div>
          <p className="eyebrow">{t('Owner workspace')}</p>
          <h1>{t('Staff access')}</h1>
          <p>{t('Grant or revoke what each worker is allowed to do. Changes save immediately and are recorded in the audit log.')}</p>
        </div>
      </div>

      {error && <div className="subscription-lock" style={{ padding: 12 }}>{t('Error:')} {t(error)}</div>}

      <div className="access-catalog">
        {catalog.map((p) => (
          <div key={p.key} className="access-catalog-card">
            <div className="min-w-0">
              <div className="access-catalog-title">
                {t(p.label)}
                {p.roles && <span className="access-roles-tag">{p.roles.map((r) => t(r.charAt(0).toUpperCase() + r.slice(1))).join(', ')} {t('only')}</span>}
              </div>
              <div className="access-catalog-desc">{t(p.description)}</div>
            </div>
          </div>
        ))}
      </div>
      <p className="access-note">
        {t('Granted staff act only within their own branch, cannot manage Manager accounts or themselves, and cannot change anyone’s branch.')}
      </p>

      {/* Only with more than one branch: a manager can be given other branches to run. */}
      {branches.length > 1 && managers.length > 0 && (
        <section className="access-branches" aria-labelledby="access-branches-title">
          <h2 id="access-branches-title">{t('Managers: other branches')}</h2>
          <p>{t('Turn on a branch to let the manager run it too. They choose the branch they work in at the top of their screen.')}</p>
          <div className="access-branch-grid">
            {managers.map((u) => {
              const others = branches.filter((b) => String(b.id) !== String(u.branchId))
              const given = u.extraBranchIds || []
              return (
                <article key={u.id} className="access-card">
                  <header className="access-card-head">
                    <span className="access-avatar">{initials(u.name)}</span>
                    <div className="min-w-0">
                      <div className="access-card-name">{u.name}</div>
                      <div className="access-card-sub">{t('Own branch:')} {u.branch || '—'}</div>
                    </div>
                    <span className="access-count">{given.length}/{others.length}</span>
                  </header>
                  <ul className="access-card-list">
                    {others.map((b) => {
                      const k = `${u.id}:branch:${b.id}`
                      return (
                        <li key={b.id}>
                          <span>{b.name}</span>
                          <AccessSwitch
                            checked={given.includes(String(b.id))}
                            disabled={savingKey === k}
                            label={`${b.name} — ${u.name}`}
                            onChange={() => toggleBranch(u, String(b.id))}
                          />
                        </li>
                      )
                    })}
                  </ul>
                </article>
              )
            })}
          </div>
        </section>
      )}

      <div className="access-search">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('Search staff')}
          aria-label={t('Search staff')}
        />
      </div>

      {/* Phones: one card per worker, permissions listed with switches */}
      <div className="access-cards">
        {loading ? (
          <div className="access-empty">{t('Loading...')}</div>
        ) : visible.length === 0 ? (
          <div className="access-empty">{t('No staff found.')}</div>
        ) : visible.map((u) => (
          <article key={u.id} className="access-card">
            <header className="access-card-head">
              <span className="access-avatar">{initials(u.name)}</span>
              <div className="min-w-0">
                <div className="access-card-name">{u.name}</div>
                <div className="access-card-sub">{t(u.role)}{u.branch ? ` · ${u.branch}` : ''}</div>
              </div>
              <span className="access-count">{u.permissions.length}/{catalog.filter((p) => canHave(p, u)).length}</span>
            </header>
            <ul className="access-card-list">
              {catalog.filter((p) => canHave(p, u)).map((p) => {
                const k = `${u.id}:${p.key}`
                return (
                  <li key={p.key}>
                    <span>{t(p.label)}</span>
                    <AccessSwitch
                      checked={u.permissions.includes(p.key)}
                      disabled={savingKey === k}
                      label={`${t(p.label)} — ${u.name}`}
                      onChange={() => toggle(u, p.key)}
                    />
                  </li>
                )
              })}
            </ul>
          </article>
        ))}
      </div>

      <div className="access-table-wrap">
        <table className="access-table">
          <thead>
            <tr>
              <th className="access-col-worker">{t('Worker')}</th>
              <th>{t('Role')}</th>
              <th>{t('Branch')}</th>
              {catalog.map((p) => <th key={p.key} className="access-col-perm" title={t(p.description)}>{t(p.label)}</th>)}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={3 + catalog.length} className="access-table-empty">{t('Loading...')}</td></tr>
            ) : visible.length === 0 ? (
              <tr><td colSpan={3 + catalog.length} className="access-table-empty">{t('No staff found.')}</td></tr>
            ) : visible.map((u) => (
              <tr key={u.id}>
                <td className="access-col-worker">
                  <div className="access-worker">
                    <span className="access-avatar">{initials(u.name)}</span>
                    <span className="access-worker-name">{u.name}</span>
                  </div>
                </td>
                <td><span className={`access-role role-${String(u.role || '').toLowerCase()}`}>{t(u.role)}</span></td>
                <td className="access-branch">{u.branch || '—'}</td>
                {catalog.map((p) => {
                  const k = `${u.id}:${p.key}`
                  if (!canHave(p, u)) {
                    return (
                      <td key={p.key} className="access-col-perm">
                        <span className="access-na" title={t('Not available for this role')}>—</span>
                      </td>
                    )
                  }
                  return (
                    <td key={p.key} className="access-col-perm">
                      <AccessSwitch
                        checked={u.permissions.includes(p.key)}
                        disabled={savingKey === k}
                        label={`${t(p.label)} — ${u.name}`}
                        onChange={() => toggle(u, p.key)}
                      />
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
