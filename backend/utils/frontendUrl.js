const LOCAL_FRONTEND_URL = 'http://localhost:5173'

export function getFrontendUrl() {
  const configuredUrl = String(process.env.FRONTEND_URL || '').trim()
  const frontendUrl = configuredUrl || (process.env.NODE_ENV === 'production' ? '' : LOCAL_FRONTEND_URL)
  if (!frontendUrl) {
    throw new Error('FRONTEND_URL must be set to the HTTPS website URL in production.')
  }

  let parsedUrl
  try {
    parsedUrl = new URL(frontendUrl)
  } catch {
    throw new Error('FRONTEND_URL must be a valid absolute URL.')
  }

  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsedUrl.hostname.toLowerCase())
  if (
    parsedUrl.username ||
    parsedUrl.password ||
    (parsedUrl.protocol !== 'https:' && !(parsedUrl.protocol === 'http:' && isLoopback && process.env.NODE_ENV !== 'production'))
  ) {
    throw new Error('FRONTEND_URL must use HTTPS except for localhost development.')
  }

  return parsedUrl.toString().replace(/\/+$/, '')
}
