import React, { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Menu } from 'lucide-react'
import { usePreferences } from '../context/PreferencesContext'

// Phone navigation in the style of a mobile app: a bottom tab bar with the role's main
// pages and a "Menu" tab that opens the full navigation drawer. Shown on phones only
// (see styles/app-shell.css); computers keep the existing top bar and drawer.

/** Whether `pathname` is inside the page at `path` ('/owner/' only matches the dashboard itself). */
export function matchesPath(path, pathname) {
  if (!path) return false
  const clean = (value) => value.replace(/\/+$/, '') || '/'
  const target = clean(path)
  const current = clean(pathname)
  if (path.endsWith('/')) return current === target
  return current === target || current.startsWith(`${target}/`)
}

/** Title of the current page: the most specific matching menu item, or BarFlow. */
export function pageTitleFor(links = [], pathname) {
  let best = null
  for (const link of links) {
    if (link?.path && matchesPath(link.path, pathname) && (!best || link.path.length > best.path.length)) best = link
  }
  return best?.label || 'BarFlow'
}

export default function MobileTabBar({ tabs = [], onMenu, menuOpen = false }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { t } = usePreferences()

  // Lets the page leave room for the bar and move the floating language/theme
  // buttons into the menu on phones.
  useEffect(() => {
    document.body.classList.add('has-mobile-tabbar')
    return () => document.body.classList.remove('has-mobile-tabbar')
  }, [])

  // Only the most specific match is active (/kitchen/orders is "All orders", not "Display").
  const activePath = tabs
    .filter((tab) => matchesPath(tab.path, pathname))
    .reduce((best, tab) => (!best || tab.path.length > best.length ? tab.path : best), null)

  return (
    <nav className="mobile-tabbar" aria-label={t('Main navigation')}>
      {tabs.map((tab) => {
        const active = !menuOpen && tab.path === activePath
        return (
          <button
            key={tab.path}
            type="button"
            className={`mobile-tab${active ? ' is-active' : ''}`}
            aria-current={active ? 'page' : undefined}
            onClick={() => navigate(tab.path)}
          >
            {tab.icon}
            <span>{t(tab.label)}</span>
          </button>
        )
      })}
      {onMenu && (
        <button
          type="button"
          className={`mobile-tab${menuOpen ? ' is-active' : ''}`}
          aria-expanded={menuOpen}
          onClick={onMenu}
        >
          <Menu aria-hidden="true" />
          <span>{t('Menu')}</span>
        </button>
      )}
    </nav>
  )
}
