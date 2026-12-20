import React, { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { ArrowLeft, Eye, EyeOff, ShieldCheck } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { login, platformLogin } from '../../api/endpoints'
import { buildWorkspaceUrl } from '../../config/workspaceUrl'
import { usePreferences } from '../../context/PreferencesContext'
import { rememberedChoice, setRememberMe } from '../../config/rememberMe'
import { retrySignIn, signInError } from '../../utils/retrySignIn'

// Solid person and lock icons, as in the BarFlow sign-in design.
const PersonIcon = () => (
  <svg className="login-field-icon" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
    <circle cx="12" cy="7.2" r="4.7" />
    <path d="M2.8 21.5c0-5 4.1-8.4 9.2-8.4s9.2 3.4 9.2 8.4c0 .6-.4.9-.9.9H3.7c-.5 0-.9-.3-.9-.9z" />
  </svg>
)
const LockIcon = () => (
  <svg className="login-field-icon" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
    <path fillRule="evenodd" d="M7 9.5V7a5 5 0 0 1 10 0v2.5h.6c1.3 0 2.4 1.1 2.4 2.4v8.2c0 1.3-1.1 2.4-2.4 2.4H6.4A2.4 2.4 0 0 1 4 20.1v-8.2c0-1.3 1.1-2.4 2.4-2.4zm2.3 0h5.4V7a2.7 2.7 0 0 0-5.4 0zM12 13.6a1.7 1.7 0 0 0-.85 3.17v1.73a.85.85 0 0 0 1.7 0v-1.73A1.7 1.7 0 0 0 12 13.6z" />
  </svg>
)

export default function Login() {
  const navigate = useNavigate()
  const { t } = usePreferences()
  const { login: setAuth } = useAuth()
  const [mode, setMode] = useState('business') // 'business' | 'admin'
  const [form, setForm] = useState({ username: '', password: '', email: '', password2: '' })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  // The server did not answer yet (restarting or waking up): trying again, see retrySignIn.
  const [waiting, setWaiting] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [remember, setRemember] = useState(rememberedChoice)
  const isAdmin = mode === 'admin'

  const switchMode = (next) => {
    setMode(next)
    setError('')
    setShowPassword(false)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      if (mode === 'admin') {
        const data = await retrySignIn(() => platformLogin(form.email.trim(), form.password2), { onWait: () => setWaiting(true) })
        setRememberMe(remember)
        if (data.requires2FA) {
          const params = new URLSearchParams({
            email: data.user?.email || form.email,
            method: data.method,
            adminId: data.user?.id,
            role: 'super_admin',
            isPlatformAdmin: 'true',
          })
          navigate(`/auth/2fa?${params.toString()}`)
          return
        }
        setAuth({ token: data.token, user: data.user })
        navigate('/admin/dashboard')
      } else {
         const data = await retrySignIn(() => login(form.username.trim(), form.password), { onWait: () => setWaiting(true) })
         setRememberMe(remember)
         if (data.requires2FA) {
           const params = new URLSearchParams({
             tempToken: data.tempToken,
             email: data.user?.email || form.username,
             method: data.method,
             userId: data.user?.id,
             role: data.user?.role,
           })
           navigate(`/auth/2fa?${params.toString()}`)
           return
         }
         setAuth({ token: data.token, user: data.user })
        // Route based on role
        const role = String(data.user.role || '').toLowerCase()
        if (data.user.subscriptionExpired && data.user.unpaidAccessGranted !== true && role !== 'owner') {
          window.location.assign(buildWorkspaceUrl(data.user, '/subscription-expired'))
          return
        }
        if (data.user.subscriptionExpired && data.user.unpaidAccessGranted !== true && role === 'owner') {
          window.location.assign(buildWorkspaceUrl(data.user, '/owner/subscription'))
          return
        }
        const roleRoutes = {
          owner: '/owner/',
          manager: '/manager/',
          accountant: '/accountant/',
          waiter: '/waiter/',
          operator: '/operator/',
          kitchen: '/kitchen/',
          bar: '/bar/',
        }
        window.location.assign(buildWorkspaceUrl(data.user, roleRoutes[role] || '/'))
      }
    } catch (err) {
      const status = err.response?.status
      const data = err.response?.data
      if (status === 403 && data?.code === 'SUBSCRIPTION_PENDING') {
        setError(t('Your business subscription is pending activation. Please complete payment and wait for admin verification.'))
      } else {
        setError(signInError(err, t))
      }
    } finally {
      setLoading(false)
      setWaiting(false)
    }
  }

  const identity = isAdmin ? form.email : form.username
  const password = isAdmin ? form.password2 : form.password

  return (
    <div className="login-screen">
      <div className="login-card">
        <img className="login-hero" src="/login-hero.webp" alt={t('BarFlow — Order · Manage · Grow')} />

        <form onSubmit={handleSubmit} className="login-form">
          {isAdmin && <p className="login-mode-label">{t('Platform admin sign in')}</p>}

          {error && <div className="login-error" role="alert">{error}</div>}

          <label className="login-field">
            <PersonIcon />
            <input
              type={isAdmin ? 'email' : 'text'}
              value={identity}
              onChange={(e) => setForm(isAdmin ? { ...form, email: e.target.value } : { ...form, username: e.target.value })}
              placeholder={isAdmin ? t('Admin Email') : t('Email or Username')}
              aria-label={isAdmin ? t('Admin Email') : t('Email or Username')}
              autoComplete="username"
              autoCapitalize="none"
              required
            />
          </label>

          <label className="login-field">
            <LockIcon />
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setForm(isAdmin ? { ...form, password2: e.target.value } : { ...form, password: e.target.value })}
              placeholder={t('Password')}
              aria-label={t('Password')}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              className="login-eye"
              onClick={() => setShowPassword((shown) => !shown)}
              aria-label={showPassword ? t('Hide password') : t('Show password')}
              title={showPassword ? t('Hide password') : t('Show password')}
            >
              {showPassword ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
            </button>
          </label>

          <div className="login-row">
            <label className="login-remember">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              <span>{t('Remember Me')}</span>
            </label>
            <Link to="/forgot-password" className="login-link">{t('Forgot Password?')}</Link>
          </div>

          <button type="submit" disabled={loading} className="login-submit">
            {loading ? (waiting ? t('Connecting to the server…') : t('Signing in...')) : isAdmin ? t('Admin Log In') : t('Log In')}
          </button>

          {!isAdmin && (
            <p className="login-signup">
              {t("Don't have an account?")}{' '}
              <Link to="/register" className="login-link">{t('Sign Up')}</Link>
            </p>
          )}

          {/* Switch between business and platform admin sign-in: a clear button, not a footnote. */}
          <p className="login-footnote">
            <button type="button" className="login-admin-switch" onClick={() => switchMode(isAdmin ? 'business' : 'admin')}>
              {isAdmin ? <ArrowLeft aria-hidden="true" /> : <ShieldCheck aria-hidden="true" />}
              <span>{isAdmin ? t('Back to business login') : t('Admin Login')}</span>
            </button>
          </p>
        </form>
      </div>
    </div>
  )
}