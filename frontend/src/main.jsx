import React, { useEffect } from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, useNavigate } from 'react-router-dom'
import { getWorkspaceBasePath } from './config/workspaceUrl'
import { isNativeApp, setupNativeApp } from './config/nativeApp'
import { applyRememberMe } from './config/rememberMe'
import App from './App'
import { SubscriptionProvider } from './context/SubscriptionContext'
import { OrdersProvider } from './context/OrdersContext'
import { UsersProvider } from './context/UsersContext'
import { SalaryProvider } from './context/SalaryContext'
import { AuditLogProvider } from './context/AuditLogContext'
import { AuthProvider } from './context/AuthContext'
import { ToastProvider } from './context/ToastContext'
import { NavigationTrail } from './components/BackButton'
import { CollapseOnNavigation } from './components/OnlyOneOpen'
import './styles.css'
import './styles/mobile.css'
import './styles/app-shell.css'
import './styles/dark-mode.css'
// The look (fonts, colours, frame): loaded last so it wins.
import './styles/theme.css'

const openExternalLinkInEdge = (href) => {
  const normalizedHref = href.startsWith('http://') || href.startsWith('https://') ? href : `https://${href}`
  // In the mobile app, leaving the app's own address opens the phone's browser.
  window.location.assign(isNativeApp ? normalizedHref : `microsoft-edge:${normalizedHref}`)
}

// Inside the mobile app: printing, downloads and new windows go to Android (no-op on the web).
setupNativeApp()
// "Remember Me" unticked: a new browser/app session starts signed out.
applyRememberMe()

// The router's navigate, set by <RouterLinkBridge>, so plain <a href="/..."> links are handled
// by the router like <Link>s (and the Back button knows the page they came from).
let routerNavigate = null
const routerBasename = getWorkspaceBasePath() || ''

function RouterLinkBridge() {
  const navigate = useNavigate()
  useEffect(() => {
    routerNavigate = navigate
    return () => { routerNavigate = null }
  }, [navigate])
  return null
}

document.addEventListener('click', (event) => {
  // A <Link> (or any handler) already dealt with this click: adding a second history
  // entry here broke the Back button.
  if (event.defaultPrevented) return
  const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
  if (!anchor) return

  const href = anchor.getAttribute('href')
  const target = anchor.getAttribute('target')
  if (!href) return

  // If link explicitly opens in new tab or is a download/mail/tel, let default behavior occur
  if (target === '_blank' || anchor.hasAttribute('download') || href.startsWith('mailto:') || href.startsWith('tel:')) return

  // Resolve URL relative to current location
  let url
  try { url = new URL(href, window.location.href) } catch (e) { url = null }

  // External absolute URLs — open in Edge (unless new tab)
  if (url && url.origin !== window.location.origin) {
    event.preventDefault()
    openExternalLinkInEdge(url.href)
    return
  }

  // Hash links — let browser handle
  if (href.startsWith('#')) return

  // Internal same-origin navigation: use history pushState + popstate so React Router handles it (SPA navigation)
  if (href.startsWith('/') || href.startsWith('./') || href.startsWith('../') || (url && url.origin === window.location.origin)) {
    event.preventDefault()
    const dest = url ? url.pathname + url.search + url.hash : href
    const insideApp = !routerBasename || dest === routerBasename || dest.startsWith(`${routerBasename}/`)
    if (routerNavigate && insideApp) {
      routerNavigate(dest.slice(routerBasename.length) || '/')
      return
    }
    window.history.pushState({}, '', dest)
    window.dispatchEvent(new PopStateEvent('popstate'))
    return
  }
})

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter
      basename={getWorkspaceBasePath() || undefined}
      future={{
        v7_startTransition: true,
        v7_relativeSplatPath: true,
      }}
    >
      <RouterLinkBridge />
      <NavigationTrail />
      <CollapseOnNavigation />
      <AuthProvider>
        <ToastProvider>
          <SubscriptionProvider>
            <OrdersProvider>
              <UsersProvider>
                <SalaryProvider>
                  <AuditLogProvider>
                    <App />
                  </AuditLogProvider>
                </SalaryProvider>
              </UsersProvider>
            </OrdersProvider>
          </SubscriptionProvider>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
)
