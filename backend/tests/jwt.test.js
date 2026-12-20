import test from 'node:test'
import assert from 'node:assert/strict'
import {
  sign, verify, refreshedToken, resolveSecret, isProductionLike,
  SESSION_TTL_SECONDS, REFRESH_AFTER_SECONDS, MAX_SESSION_SECONDS,
} from '../config/jwt.js'

const T0 = Date.UTC(2026, 11, 20, 12, 0, 0)
const later = (seconds) => T0 + seconds * 1000

test('a token carries iat, exp and auth_time and verifies until it expires', () => {
  const token = sign({ id: 'u1', role: 'waiter' }, { now: T0 })
  const payload = verify(token, { now: T0 })
  assert.equal(payload.id, 'u1')
  assert.equal(payload.exp - payload.iat, SESSION_TTL_SECONDS)
  assert.equal(payload.auth_time, payload.iat)
  assert.ok(verify(token, { now: later(SESSION_TTL_SECONDS - 1) }))
  assert.equal(verify(token, { now: later(SESSION_TTL_SECONDS) }), null)
})

test('tokens made before expiry existed, damaged tokens and foreign signatures are refused', () => {
  const legacyBody = Buffer.from(JSON.stringify({ id: 'u1', role: 'owner' })).toString('base64url')
  const good = sign({ id: 'u1', role: 'owner' }, { now: T0 })
  const [, signature] = good.split('.')
  assert.equal(verify(`${legacyBody}.${signature}`, { now: T0 }), null)

  const forgedBody = Buffer.from(JSON.stringify({ id: 'u1', role: 'owner', exp: 9e9 })).toString('base64url')
  assert.equal(verify(`${forgedBody}.${signature}`, { now: T0 }), null)
  assert.equal(verify(`${good}x`, { now: T0 }), null)
  assert.equal(verify('not-a-token', { now: T0 }), null)
  assert.equal(verify(undefined), null)
})

test('a fresh token is handed out once a token is old enough, until the sign-in maximum', () => {
  const token = sign({ id: 'u1', role: 'manager' }, { now: T0 })
  const payload = verify(token, { now: T0 })
  assert.equal(refreshedToken(payload, { now: later(REFRESH_AFTER_SECONDS - 60) }), null)

  const fresh = refreshedToken(payload, { now: later(REFRESH_AFTER_SECONDS) })
  const freshPayload = verify(fresh, { now: later(REFRESH_AFTER_SECONDS) })
  assert.equal(freshPayload.id, 'u1')
  assert.equal(freshPayload.auth_time, payload.auth_time, 'the sign-in time is kept')
  assert.ok(freshPayload.exp > payload.exp)

  // Close to the maximum the fresh token ends at the maximum; after it there is none.
  const nearEnd = later(MAX_SESSION_SECONDS - 3600)
  const lastPayload = verify(sign({ ...payload }, { now: nearEnd - REFRESH_AFTER_SECONDS * 1000 }), { now: nearEnd })
  const last = verify(refreshedToken(lastPayload, { now: nearEnd }), { now: nearEnd })
  assert.equal(last.exp, payload.auth_time + MAX_SESSION_SECONDS)
  assert.equal(refreshedToken({ ...lastPayload, iat: lastPayload.iat }, { now: later(MAX_SESSION_SECONDS + 1) }), null)
})

test('the 2FA half-way token is never renewed', () => {
  const pending = verify(sign({ id: 'u1', twoFactorPending: true }, { expiresIn: 600, now: T0 }), { now: T0 })
  assert.equal(refreshedToken(pending, { now: later(REFRESH_AFTER_SECONDS) }), null)
})

test('production refuses a missing or default JWT_SECRET, warns about a short one; development falls back', () => {
  assert.throws(() => resolveSecret({ NODE_ENV: 'production' }), /JWT_SECRET/)
  assert.throws(() => resolveSecret({ RENDER: 'true', JWT_SECRET: 'barflow-dev-secret' }), /JWT_SECRET/)
  const strong = 'x'.repeat(48)
  assert.equal(resolveSecret({ NODE_ENV: 'production', JWT_SECRET: strong }), strong)

  const warn = console.warn
  const warnings = []
  console.warn = (message) => warnings.push(message)
  try {
    assert.equal(resolveSecret({ VERCEL: '1', JWT_SECRET: 'short-secret' }), 'short-secret')
    assert.ok(warnings.some((m) => /shorter than/.test(m)))
    assert.equal(resolveSecret({}), 'barflow-dev-secret')
  } finally {
    console.warn = warn
  }
  assert.equal(isProductionLike({ RENDER: 'true' }), true)
  assert.equal(isProductionLike({ NODE_ENV: 'development' }), false)
})
