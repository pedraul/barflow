import React, { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { login, platformLogin } from '../../api/endpoints'
import { buildWorkspaceUrl } from '../../config/workspaceUrl'
import { usePreferences } from '../../context/PreferencesContext'

export default function Login() {
  const navigate = useNavigate()
  const { t } = usePreferences()
  const { login: setAuth } = useAuth()
  const [mode, setMode] = useState('business') // 'business' | 'admin'
  const [form, setForm] = useState({ username: '', password: '', email: '', password2: '' })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      if (mode === 'admin') {
        const data = await platformLogin(form.email, form.password2)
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
         const data = await login(form.username, form.password)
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
        setError(err.response?.data?.error || err.response?.data?.message || t('Login failed. Please try again.'))
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="web-login min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Brand (styles/theme.css .web-login-*) */}
        <div className="web-login-brand">
          <h1 className="web-login-wordmark">BarFlow</h1>
          <p className="web-login-tagline">{t('Multi-business management platform')}</p>
        </div>

        {/* Mode Toggle */}
        <div className="web-login-modes" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'business'}
            onClick={() => { setMode('business'); setError('') }}
            className={`web-login-mode${mode === 'business' ? ' is-on' : ''}`}
          >
            {t('Business Login')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'admin'}
            onClick={() => { setMode('admin'); setError('') }}
            className={`web-login-mode${mode === 'admin' ? ' is-on' : ''}`}
          >
            {t('Admin Login')}
          </button>
        </div>

        {/* Login Form */}
        <form onSubmit={handleSubmit} className="web-login-card space-y-4">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3">
              {error}
            </div>
          )}

          {mode === 'business' ? (
            <>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">{t('Username / Email')}</label>
                <input
                  type="text"
                  value={form.username}
                  onChange={(e) => setForm({ ...form, username: e.target.value })}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                  placeholder={t('Enter your username')}
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">{t('Password')}</label>
                <input
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                  placeholder={t('Enter your password')}
                  required
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="pay-action web-login-submit w-full disabled:opacity-50"
              >
                {loading ? t('Signing in...') : t('Sign In')}
              </button>
              <p className="text-center text-sm text-slate-500">
                {t("Don't have an account?")}{' '}
                <Link to="/register" className="text-indigo-600 font-semibold hover:underline">
                  {t('Register your business')}
                </Link>
              </p>
              <p className="text-center text-sm text-slate-500">
                <Link to="/forgot-password" className="text-indigo-600 font-semibold hover:underline">
                  {t('Forgot Password?')}
                </Link>
              </p>
            </>
          ) : (
            <>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">{t('Admin Email')}</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                  placeholder="admin@barflow.com"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">{t('Password')}</label>
                <input
                  type="password"
                  value={form.password2}
                  onChange={(e) => setForm({ ...form, password2: e.target.value })}
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                  placeholder={t('Enter admin password')}
                  required
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="pay-action web-login-submit w-full disabled:opacity-50"
              >
                {loading ? t('Signing in...') : t('Admin Sign In')}
              </button>
              <p className="text-center text-sm text-slate-500">
                <Link to="/forgot-password" className="text-indigo-600 font-semibold hover:underline">
                  {t('Forgot Password?')}
                </Link>
              </p>
            </>
          )}
        </form>
      </div>
    </div>
  )
}