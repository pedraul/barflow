import React, { useState, useCallback, useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useSubscription } from '../context/SubscriptionContext'
import { usePreferences } from '../context/PreferencesContext'
import BranchBadge from './BranchBadge'
import ShiftControl from './ShiftControl'
import BackButton from './BackButton'
import MobileTabBar, { pageTitleFor } from './MobileTabBar'
import AppPreferences from './AppPreferences'

/**
 * Staff app shell. `links` (the role's menu items) gives the page title on phones and
 * `tabs` the phone bottom tab bar; the drawer (`sidebar`) is the full menu.
 */
export default function Layout({ children, navLinks, sidebar, logoutButton, links = [], tabs = [] }) {
  const { status } = useSubscription()
  const { t } = usePreferences()
  const location = useLocation()
  const { pathname } = location
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  // My account stays open without a subscription (as before it used this layout).
  const isSubscriptionRoute = pathname.startsWith('/dashboard/owner') || pathname.startsWith('/owner/subscription') || pathname.startsWith('/account')
  const isLoginRoute = pathname === '/login'
  const isSystemDisabled = !isLoginRoute && !isSubscriptionRoute && status !== 'active'

  const closeMobileMenu = useCallback(() => setMobileMenuOpen(false), [])

  // Following any link or tab (even to the page you are on) collapses the menu so only the
  // chosen page is shown.
  useEffect(() => { setMobileMenuOpen(false) }, [location.key])

  return (
    <div className="layout-root">
      {/* One top bar for phone and computer: menu toggle + back button */}
      {sidebar && (
        <>
          {mobileMenuOpen && (
            <div
              className="sidebar-overlay"
              onClick={closeMobileMenu}
            />
          )}
          <header className="mobile-topbar app-topbar">
            <button
              type="button"
              className="mobile-menu-button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={t('Toggle navigation')}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? '✕' : '☰'}
            </button>
            {/* No back arrow on a main tab page (phones); elsewhere it goes back. */}
            <BackButton />
            <div className="mobile-brand">BarFlow</div>
            <div className="mobile-page-title">{t(pageTitleFor(links, pathname))}</div>
            <BranchBadge />
            <div className="shift-control-slot"><ShiftControl /></div>
            {logoutButton && <div className="mobile-logout-wrapper">{logoutButton}</div>}
            {/* Computers: language and theme sit in the bar (floating, they covered Logout). */}
            <div className="topbar-preferences"><AppPreferences inline /></div>
          </header>
        </>
      )}

      <div className="layout-body">
        {/* Collapsible navigation drawer (all screen sizes) */}
        {sidebar && (
          <aside
            className={`sidebar sidebar-mobile ${mobileMenuOpen ? 'sidebar-open' : ''}`}
            onClick={(event) => {
              if (event.target.closest('button, a')) closeMobileMenu()
            }}
          >
            {sidebar}
            <div className="drawer-preferences"><AppPreferences inline /></div>
          </aside>
        )}

        {navLinks && !sidebar && (
          <nav className="page-nav-wrapper" aria-label={t('Page navigation')}>
            {navLinks}
          </nav>
        )}

        <main className="app-content">
          {isSystemDisabled ? (
            <div className="subscription-lock">
              <h1>{t('Subscription required')}</h1>
              <p>{t('This BarFlow account is disabled because there is no active subscription.')}</p>
            </div>
          ) : children}
        </main>
      </div>
      {sidebar && tabs.length > 0 && (
        <MobileTabBar tabs={tabs} menuOpen={mobileMenuOpen} onMenu={() => setMobileMenuOpen((open) => !open)} />
      )}
    </div>
  )
}
