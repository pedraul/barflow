import React, { useEffect } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { buildWorkspaceUrl } from '../config/workspaceUrl'
import { isPlatformAdminUser } from '../config/nativeApp'

// Same home pages the sign-in form sends each role to.
const ROLE_HOME = {
  owner: '/owner/',
  manager: '/manager/',
  accountant: '/accountant/',
  waiter: '/waiter/',
  operator: '/operator/',
  kitchen: '/kitchen/',
  bar: '/bar/',
}

/**
 * "/": someone still signed in goes straight to their home page (the mobile app opens
 * here on every launch); otherwise the sign-in page.
 */
export default function HomeRedirect() {
  const { user, token } = useAuth()
  const role = String(user?.role || '').toLowerCase()
  const signedIn = Boolean(token && user)
  const home = signedIn && !isPlatformAdminUser(user) ? ROLE_HOME[role] : null

  useEffect(() => {
    // Business pages live under the business's workspace path, so load it fully.
    if (home) window.location.replace(buildWorkspaceUrl(user, home))
  }, [home, user])

  if (signedIn && isPlatformAdminUser(user)) return <Navigate to="/admin/dashboard" replace />
  if (home) return null
  return <Navigate to="/login" replace />
}
