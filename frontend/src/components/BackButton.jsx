import React, { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { usePreferences } from '../context/PreferencesContext'
import { isNativeApp } from '../config/nativeApp'

// Pages visited in this tab (or app session), oldest first. The router's own history covers
// normal use; this list covers the cases where it starts over: a page reload, a refresh on
// the website, or the app reopening on a page. Kept in sessionStorage, so it is per tab.
const TRAIL_KEY = 'barflow.backTrail'
const TRAIL_MAX = 30
// Sign-in screens are never somewhere to go back to.
const SIGN_IN_PAGES = /^\/(login|register|forgot-password|reset-password|auth|subscription-expired)(\/|$)/

const readTrail = () => {
  try {
    const trail = JSON.parse(sessionStorage.getItem(TRAIL_KEY) || '[]')
    return Array.isArray(trail) ? trail : []
  } catch {
    return []
  }
}
const writeTrail = (trail) => {
  try { sessionStorage.setItem(TRAIL_KEY, JSON.stringify(trail.slice(-TRAIL_MAX))) } catch { /* storage unavailable */ }
}

/** Records each page visited. Rendered once, inside the router (main.jsx). */
export function NavigationTrail() {
  const { pathname, search } = useLocation()
  useEffect(() => {
    if (SIGN_IN_PAGES.test(pathname)) {
      // A new sign-in starts a new trail (it may be a different account).
      if (pathname === '/login') writeTrail([])
      return
    }
    const here = pathname + search
    const trail = readTrail()
    if (trail[trail.length - 1] === here) return
    if (trail[trail.length - 2] === here) trail.pop() // went back
    else trail.push(here)
    writeTrail(trail)
  }, [pathname, search])
  return null
}

/**
 * Going back: the previous page, for every role, on the website and in the app.
 * The home page (`fallback`) only when there is no earlier page at all.
 * The returned function answers true when it went somewhere, false when already on the home
 * page (the phone's back button then leaves the app, see NativeBackHandler).
 */
export function useGoBack(fallback) {
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const { user } = useAuth()

  return () => {
    // Normal case: the router knows the previous page.
    if ((window.history.state?.idx ?? 0) > 0) {
      navigate(-1)
      return true
    }
    const role = String(user?.role || '').toLowerCase()
    const home = user?.isPlatformAdmin ? '/admin/dashboard' : role ? `/dashboard/${role}` : '/login'
    // Already on the home page (it has two addresses, e.g. /manager and /dashboard/manager):
    // there is nothing earlier to go back to.
    const clean = (path) => path.replace(/\/+$/, '') || '/'
    const homes = [fallback, home, role && `/${role}`, user?.isPlatformAdmin && '/admin'].filter(Boolean).map(clean)
    if (homes.includes(clean(pathname))) return false

    // The router started over (reload, app reopened): use the recorded pages.
    const here = pathname + search
    const trail = readTrail()
    const at = trail.lastIndexOf(here)
    const previous = at > 0 ? trail[at - 1] : at === -1 ? trail[trail.length - 1] : null
    if (previous && previous !== here) {
      navigate(previous, { replace: true })
      return true
    }
    // Nothing earlier: the home page, without stacking another copy of it.
    navigate(fallback || home, { replace: true })
    return true
  }
}

/**
 * The phone's back button in the Android app (mobile/android/.../MainActivity.java asks
 * window.__barflowGoBack()). Same as the top-bar Back button: the previous page; on the home
 * page it answers false and the app goes to the background, as Android apps do.
 * Without this, Android's default closed the app, and reopening it started on the home page.
 * Rendered once inside the router and AuthProvider (App.jsx). Does nothing on the website.
 */
export function NativeBackHandler() {
  const goBack = useGoBack()
  const latest = useRef(goBack)
  latest.current = goBack
  useEffect(() => {
    if (!isNativeApp) return undefined
    window.__barflowGoBack = () => latest.current() === true
    return () => { delete window.__barflowGoBack }
  }, [])
  return null
}

/** Top-bar back button. */
export default function BackButton({ fallback }) {
  const goBack = useGoBack(fallback)
  const { t } = usePreferences()

  return (
    <button type="button" className="back-btn" onClick={goBack} aria-label={t('Back')} title={t('Back')}>
      {t('Back')}
    </button>
  )
}
