import crypto from 'crypto'

// Sign-in tokens: <base64url JSON payload>.<HMAC-SHA256 signature>, signed with JWT_SECRET.
//
// Every token carries iat / exp (seconds) and auth_time (when the person signed in):
//   - a token is valid for SESSION_TTL_SECONDS;
//   - once it is older than REFRESH_AFTER_SECONDS, authMiddleware sends a fresh one in the
//     X-Refreshed-Token response header, so people who keep using BarFlow stay signed in;
//   - no fresh token after MAX_SESSION_SECONDS from the sign-in: then they sign in again.
// Tokens without exp (made before tokens expired) are refused.

export const SESSION_TTL_SECONDS = 7 * 24 * 3600
export const REFRESH_AFTER_SECONDS = 12 * 3600
export const MAX_SESSION_SECONDS = 30 * 24 * 3600
// The short-lived token between the password and the emailed 2FA code.
export const TWO_FACTOR_TTL_SECONDS = 10 * 60

const DEV_SECRET = 'barflow-dev-secret'
const MIN_SECRET_LENGTH = 32

/** Production, or a hosting platform (Render, Vercel) even when NODE_ENV was not set there. */
export function isProductionLike(env = process.env) {
  return env.NODE_ENV === 'production' || Boolean(env.RENDER) || Boolean(env.VERCEL)
}

/**
 * The signing secret. In production a missing or default JWT_SECRET is an error: the default is
 * public in the repository, so anyone could sign tokens with it. A shorter secret than
 * MIN_SECRET_LENGTH is allowed with a warning (refusing it would take a running server down).
 * On a developer's computer the default is used with a warning.
 */
export function resolveSecret(env = process.env) {
  const secret = String(env.JWT_SECRET || '').trim()
  if (isProductionLike(env)) {
    if (!secret || secret === DEV_SECRET) {
      throw new Error(
        'JWT_SECRET must be set to a random value in production (at least '
        + `${MIN_SECRET_LENGTH} characters). Generate one with: `
        + 'node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))"'
      )
    }
    if (secret.length < MIN_SECRET_LENGTH) {
      console.warn(`[security] JWT_SECRET is shorter than ${MIN_SECRET_LENGTH} characters: replace it with a longer random value (everyone signs in again once).`)
    }
    return secret
  }
  if (!secret) {
    console.warn('[security] JWT_SECRET is not set: using the development secret (never do this on a live server).')
    return DEV_SECRET
  }
  return secret
}

let cachedSecret = null
const secret = () => cachedSecret ?? (cachedSecret = resolveSecret())

/** Called at start-up so a bad production secret stops the server instead of failing later. */
export function checkJwtSecret() {
  secret()
}

const nowSeconds = (now) => Math.floor(now / 1000)
const signatureOf = (body) => crypto.createHmac('sha256', secret()).update(body).digest('base64url')

/**
 * Signs `payload`. `expiresIn` is in seconds. `auth_time` is kept from the payload when it
 * has one (a refreshed token), otherwise it is now (a new sign-in).
 */
export function sign(payload, { expiresIn = SESSION_TTL_SECONDS, now = Date.now() } = {}) {
  const { iat: _iat, exp: _exp, ...rest } = payload || {}
  const iat = nowSeconds(now)
  const full = { ...rest, auth_time: Number.isFinite(rest.auth_time) ? rest.auth_time : iat, iat, exp: iat + expiresIn }
  const body = Buffer.from(JSON.stringify(full)).toString('base64url')
  return `${body}.${signatureOf(body)}`
}

/** The token's payload, or null when it is not signed by us, is damaged, or has expired. */
export function verify(token, { now = Date.now() } = {}) {
  if (typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  const [body, signature] = parts
  const expected = Buffer.from(signatureOf(body))
  const given = Buffer.from(signature)
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null
  let payload
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString())
  } catch {
    return null
  }
  if (!payload || typeof payload !== 'object') return null
  if (!Number.isFinite(payload.exp) || payload.exp <= nowSeconds(now)) return null
  return payload
}

/**
 * A fresh token for a verified payload when the current one is old enough to renew and the
 * sign-in is not older than MAX_SESSION_SECONDS; otherwise null. The fresh token never
 * outlives the sign-in's maximum.
 */
export function refreshedToken(payload, { now = Date.now() } = {}) {
  if (!payload || payload.twoFactorPending) return null
  const current = nowSeconds(now)
  if (!Number.isFinite(payload.iat) || current - payload.iat < REFRESH_AFTER_SECONDS) return null
  const authTime = Number.isFinite(payload.auth_time) ? payload.auth_time : payload.iat
  const remaining = authTime + MAX_SESSION_SECONDS - current
  if (remaining <= 0) return null
  return sign({ ...payload, auth_time: authTime }, { expiresIn: Math.min(SESSION_TTL_SECONDS, remaining), now })
}
