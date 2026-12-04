import axios from 'axios'
import { getAccountantBranch, isAccountantSession } from '../utils/accountantBranch'

const rawApiUrl = import.meta.env.VITE_API_URL || 'https://barflow-backend-tezw.onrender.com'
// Never talk to the API over plain HTTP from a deployed page (only a local dev server may use http).
const isLocalApi = /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(rawApiUrl)
const secureApiUrl = !isLocalApi && /^http:\/\//i.test(rawApiUrl) ? rawApiUrl.replace(/^http:/i, 'https:') : rawApiUrl
const normalized = secureApiUrl.replace(/\/+$/, '')
const baseURL = normalized.endsWith('/api') ? normalized : `${normalized}/api`

console.log('[axios] baseURL =', baseURL)

export const apiBaseURL = baseURL

// One id per open screen (tab or app). Sent with every request so live updates
// (src/live/liveUpdates.js) aren't echoed back to the screen that made the change.
export const clientId = (typeof crypto !== 'undefined' && crypto.randomUUID?.())
  || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

const api = axios.create({
  baseURL,
  headers: {
    'Content-Type': 'application/json',
  },
})

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('auth_token')

  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  config.headers['X-Client-Id'] = clientId

  // Accountants choose the branch they work in; the server checks it belongs to the business.
  const branch = isAccountantSession() ? getAccountantBranch() : ''
  if (branch) {
    config.headers['X-Branch-Id'] = branch
  }

  return config
})

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config
    const retryable = config &&
      config.method?.toLowerCase() === 'get' &&
      !axios.isCancel(error) &&
      (!error.response || [502, 503, 504].includes(error.response.status))

    if (!retryable || (config.__retryCount || 0) >= 2) {
      // Pages show error.message: use the server's own explanation (e.g. why an item could
      // not be saved) instead of "Request failed with status code 400".
      const serverMessage = error.response?.data?.error || error.response?.data?.message
      if (typeof serverMessage === 'string' && serverMessage.trim()) error.message = serverMessage
      return Promise.reject(error)
    }

    config.__retryCount = (config.__retryCount || 0) + 1
    await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** (config.__retryCount - 1)))
    return api.request(config)
  }
)

export default api