import React, { useState, useRef, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import * as api from '../../api/endpoints'
import { useAuth } from '../../context/AuthContext'
import { usePreferences } from '../../context/PreferencesContext'
import { buildWorkspaceUrl } from '../../config/workspaceUrl'
export default function TwoFactorVerify() {
  const [searchParams] = useSearchParams()
  const tempToken = searchParams.get('tempToken')
  const email = searchParams.get('email') || ''
  const method = searchParams.get('method') || 'email'
  const navigate = useNavigate()
  const { login, user } = useAuth()
  const { t } = usePreferences()

  const [otp, setOtp] = useState(['', '', '', '', '', ''])
  const [timer, setTimer] = useState(45)
  const inputRefs = useRef([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [pendingDashboard, setPendingDashboard] = useState('')

  const userId = searchParams.get('userId')
  const adminId = searchParams.get('adminId')
  const role = searchParams.get('role')
  const isPlatformAdmin = searchParams.get('isPlatformAdmin') === 'true'

  const ROLE_DASHBOARD = {
    owner: '/owner/',
    manager: '/manager/',
    accountant: '/accountant/',
    waiter: '/waiter/',
    operator: '/operator/',
    kitchen: '/kitchen/',
    bar: '/bar/',
    super_admin: '/admin/dashboard',
  }

  useEffect(() => {
    if (pendingDashboard && user) {
      navigate(pendingDashboard, { replace: true })
      setPendingDashboard('')
    }
  }, [pendingDashboard, user, navigate])

  useEffect(() => {
    if (!tempToken && !isPlatformAdmin) {
      navigate('/login', { replace: true })
    }
  }, [tempToken, isPlatformAdmin, navigate])

  useEffect(() => {
    if (isPlatformAdmin && email && adminId) {
      // For platform admin, the code is already sent by the login endpoint
      setTimer(45)
    } else if (tempToken) {
      setLoading(true)
      api.sendTwoFactorCode(tempToken)
        .then(() => setTimer(45))
        .catch((err) => setError(err.message || t('Failed to send verification code.')))
        .finally(() => setLoading(false))
    }
  }, [tempToken, email, userId, adminId, method, isPlatformAdmin, navigate, t])

  useEffect(() => {
    if (timer > 0) {
      const interval = setInterval(() => {
        setTimer((prev) => prev - 1)
      }, 1000)
      return () => clearInterval(interval)
    }
  }, [timer])

  const handleChange = (element, index) => {
    const value = element.value
    if (isNaN(Number(value))) return false

    const newOtp = [...otp]
    newOtp[index] = value.substring(value.length - 1)
    setOtp(newOtp)

    if (value && index < 5) {
      inputRefs.current[index + 1].focus()
    }
  }

  const handleKeyDown = (e, index) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      inputRefs.current[index - 1].focus()
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const code = otp.join('')
      if (isPlatformAdmin && adminId) {
        const result = await api.verifyPlatform2FA(adminId, code)
        if (result.token) {
          login({
            token: result.token,
            user: result.user,
          })
          const dashboardRole = String(result.user?.role || role || '').toLowerCase()
          const dashboard = ROLE_DASHBOARD[dashboardRole] || '/admin/dashboard'
          setPendingDashboard(dashboard)
        }
      } else {
        // The server returns the real sign-in only for the right code (the tempToken alone
        // is refused everywhere else).
        const result = await api.verifyTwoFactorCode(tempToken, code)
        if (result.success && result.token) {
          const rawUser = result.user || decodeJwtPayload(result.token) || {}
          login({
            token: result.token,
            user: {
              id: rawUser.id || userId,
              name: rawUser.name || '',
              email: rawUser.email || email,
              phone: rawUser.phone || '',
              role: rawUser.role || role || '',
              branch: rawUser.branch || '',
              branchId: rawUser.branchId || null,
              avatar: rawUser.avatar || '',
              businessId: rawUser.businessId || '',
              businessName: rawUser.businessName || '',
              subscriptionStatus: rawUser.subscriptionStatus || '',
              subscriptionExpired: rawUser.subscriptionExpired,
              unpaidAccessGranted: rawUser.unpaidAccessGranted === true,
              businessVerified: rawUser.businessVerified === true,
            },
          })
          const dashboardRole = String(rawUser.role || role || '').toLowerCase()
          const dashboard = ROLE_DASHBOARD[dashboardRole] || '/'
          window.location.assign(buildWorkspaceUrl({ ...rawUser, businessSlug: rawUser.businessSlug }, dashboard))
        }
      }
    } catch (err) {
      setError(err.message || t('Invalid or expired code.'))
    } finally {
      setLoading(false)
    }
  }

  function decodeJwtPayload(token) {
    try {
      if (!token || typeof token !== 'string') return null
      const parts = token.split('.')
      if (parts.length < 2) return null
      const payload = parts[0]
      const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
      const padded = base64.padEnd(base64.length + (4 - base64.length % 4) % 4, '=')
      const decoded = atob(padded)
      return JSON.parse(decoded)
    } catch {
      return null
    }
  }

  const handleResend = async () => {
    if (timer > 0) return
    setError('')
    setLoading(true)
    try {
      await api.sendTwoFactorCode(tempToken)
      setTimer(45)
    } catch (err) {
      setError(err.message || t('Failed to resend code.'))
    } finally {
      setLoading(false)
    }
  }

  const formattedTime = `00:${timer.toString().padStart(2, '0')}`

  return (
    <div className="min-h-screen bg-[#F8F9FD] flex flex-col justify-center items-center p-4 font-sans text-gray-800">
      <div className="bg-white rounded-2xl shadow-[0_10px_30px_rgba(0,0,0,0.04)] w-full max-w-[480px] p-8 md:p-10 text-center flex flex-col items-center">
        
        <div className="flex items-center gap-2 mb-8">
          <div className="flex flex-col items-start leading-tight">
            <span className="font-bold text-xl tracking-tight text-[#1E1B4B]">
              Bar<span className="text-[#5B41DE]">Flow</span>
            </span>
            <span className="text-[10px] text-gray-400 font-medium tracking-wide">
              {t('Smart Bar Management')}
            </span>
          </div>
        </div>

        <h1 className="text-2xl font-bold text-[#1E1B4B] mb-2 tracking-tight">
          {t('Two-Factor Authentication')}
        </h1>
        <p className="text-sm text-gray-500 mb-6 font-normal">
          {t('Enter the 6-digit code sent to')} <br />
          <span className="font-semibold text-[#5B41DE]">{email || t('your email')}</span>
        </p>

        <form onSubmit={handleSubmit} className="w-full">
          <div className="flex gap-2.5 mb-6 justify-center w-full">
            {otp.map((data, index) => (
              <input
                key={index}
                type="text"
                maxLength="1"
                aria-label={`${t('Verification code digit')} ${index + 1}`}
                ref={(el) => (inputRefs.current[index] = el)}
                value={data}
                onChange={(e) => handleChange(e.target, index)}
                onKeyDown={(e) => handleKeyDown(e, index)}
                className="w-11 h-12 md:w-12 md:h-12 border-2 border-gray-200 rounded-xl text-center text-lg font-bold text-gray-800 focus:border-[#5B41DE] focus:ring-0 focus:outline-none transition-colors"
              />
            ))}
          </div>

          {error && (
            <div className="w-full bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3 mb-4">
              {error}
            </div>
          )}

          {loading && otp.every((v) => v === '') && (
            <p className="text-sm text-gray-500 mb-4">{t('Sending verification code...')}</p>
          )}

          <button
            type="submit"
            className="w-full bg-[#5B41DE] hover:bg-[#4C33CF] active:scale-[0.99] text-white font-medium py-3.5 rounded-xl shadow-md shadow-indigo-100 transition-all flex items-center justify-center gap-2 mb-6 disabled:opacity-50 disabled:cursor-not-allowed"
            disabled={loading || otp.some((v) => v === '')}
          >
            <span>{loading ? t('Verifying...') : t('Verify')}</span>
          </button>
        </form>

        <div className="relative w-full flex items-center justify-center mb-6">
          <div className="border-t border-gray-100 w-full"></div>
          <span className="bg-white px-3 text-[10px] text-gray-400 font-medium absolute">
            {t('or')}
          </span>
        </div>

        <button
          onClick={handleResend}
          disabled={timer > 0 || loading}
          className={`flex items-center gap-2 text-sm font-semibold transition-colors mb-2 ${
            timer > 0 ? 'text-gray-400 cursor-not-allowed' : 'text-[#5B41DE] hover:underline'
          }`}
        >
          <span>{t('Resend Code')}</span>
        </button>

        <p className="text-xs text-gray-400 font-medium">
          {t('You can request a new code in')}{' '}
          <span className="text-gray-700 font-semibold">{formattedTime}</span>
        </p>
      </div>

      <div className="mt-8 flex items-center gap-2 text-xs text-gray-500 font-normal">
        <span>{t("Didn't receive the code? Check your spam folder or try again.")}</span>
      </div>
    </div>
  )
}
