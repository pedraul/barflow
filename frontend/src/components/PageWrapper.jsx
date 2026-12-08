import React from 'react'
import { Outlet, useNavigate, useLocation } from 'react-router-dom'
import { usePreferences } from '../context/PreferencesContext'

export default function PageWrapper() {
  const { t } = usePreferences()
  const navigate = useNavigate()
  const location = useLocation()

  const showBack = typeof window !== 'undefined' && window.history.length > 1 && location.pathname !== '/login'

  const handleBack = () => {
    if (location.pathname === '/settings' || location.pathname.startsWith('/settings/')) {
      navigate('/dashboard/owner')
      return
    }
    navigate(-1)
  }

  const title = (() => {
    const parts = location.pathname.split('/').filter(Boolean)
    if (parts.length === 0) return t('Home')
    // An address ending in a record id ("/receipt/3f2a…") is titled by the part before it.
    const isId = (part) => /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(part) || /^\d+$/.test(part)
    const last = parts.length > 1 && isId(parts[parts.length - 1]) ? parts[parts.length - 2] : parts[parts.length - 1]
    return last.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  })()

  return (
    <div className="page-screen">
      <header className="mobile-header">
        {showBack ? (
          <button
            type="button"
            className="back-btn"
            onClick={handleBack}
            aria-label={t('Back')}
          >
            {t('Back')}
          </button>
        ) : (
          <div className="back-placeholder" />
        )}
        <div className="mobile-title">{t(title)}</div>
        <div className="right-placeholder" />
      </header>
      <main className="page-content">
        <Outlet />
      </main>
    </div>
  )
}
