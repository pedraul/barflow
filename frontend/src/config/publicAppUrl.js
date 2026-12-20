// Address that customer-facing QR codes and payment links open.
// Set VITE_PUBLIC_APP_URL to choose it; otherwise the address of the current page is used.
export const PUBLIC_APP_URL = (import.meta.env.VITE_PUBLIC_APP_URL || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/$/, '')

if (import.meta.env.PROD && PUBLIC_APP_URL) {
  let publicUrl
  try {
    publicUrl = new URL(PUBLIC_APP_URL)
  } catch {
    throw new Error('VITE_PUBLIC_APP_URL must be a valid absolute URL.')
  }
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname.toLowerCase())
  if (
    publicUrl.username ||
    publicUrl.password ||
    (publicUrl.protocol !== 'https:' && !isLoopback)
  ) {
    throw new Error('VITE_PUBLIC_APP_URL must use HTTPS outside local development.')
  }
}

