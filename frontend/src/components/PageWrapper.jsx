import React from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { usePreferences } from '../context/PreferencesContext'
import AppPreferences from './AppPreferences'
import { useGoBack } from './BackButton'

export default function PageWrapper() {
  const { t } = usePreferences()
  const location = useLocation()

  const showBack = typeof window !== 'undefined' && window.history.length > 1 && location.pathname !== '/login'

  // The previous page, as everywhere else (BackButton.jsx).
  const handleBack = useGoBack()

  const title = (() => {
    const parts = location.pathname.split('/').filter(Boolean)
    if (parts.length === 0) return t('Home')
    // An address ending in a record id ("/receipt/3f2a…") is titled by the part before it.
    const isId = (part) => /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(part) || /^\d+$/.test(part)
    const last = parts.length > 1 && isId(parts[parts.length - 1]) ? parts[parts.length - 2] : parts[parts.length - 1]
    return last.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  })()

  // The sign-in page is a full-screen design of its own, and the platform admin area
  // has its own header and navigation: no title bar, no padding.
  if (location.pathname === '/login' || location.pathname === '/admin' || location.pathname.startsWith('/admin/')) {
    return (
      <div className="page-screen">
        <main className="page-content page-content--bare">
          <Outlet />
        </main>
      </div>
    )
  }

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
        {/* Phones: language and theme sit here instead of floating over the form. */}
        <div className="right-placeholder header-preferences"><AppPreferences inline /></div>
      </header>
      <main className="page-content">
        <Outlet />
      </main>
    </div>
  )
}
