import test from 'node:test'
import assert from 'node:assert/strict'
import { sign, REFRESH_AFTER_SECONDS } from '../config/jwt.js'
import authMiddleware, { REFRESHED_TOKEN_HEADER } from '../middleware/authMiddleware.js'
import apiRouter from '../routes/index.js'
import { recordWrongCode, clearWrongCodes, MAX_WRONG_CODES } from '../utils/attemptLimiter.js'

function fakeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
    setHeader(name, value) { this.headers[name] = value },
  }
}

async function run(token) {
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {}, originalUrl: '/api/platform/stats' }
  const res = fakeResponse()
  let passed = false
  await authMiddleware(req, res, () => { passed = true })
  return { req, res, passed }
}

test('the 2FA half-way token is refused by signed-in routes', async () => {
  const { res, passed } = await run(sign({ id: 'u1', role: 'owner', twoFactorPending: true }, { expiresIn: 600 }))
  assert.equal(passed, false)
  assert.equal(res.statusCode, 401)
  assert.equal(res.body.code, 'TWO_FACTOR_REQUIRED')
})

test('an expired or missing token gets SESSION_EXPIRED / NOT_SIGNED_IN', async () => {
  const expired = sign({ id: 'a1', role: 'super_admin', isPlatformAdmin: true }, { now: Date.now() - 8 * 24 * 3600 * 1000 })
  const { res } = await run(expired)
  assert.equal(res.statusCode, 401)
  assert.equal(res.body.code, 'SESSION_EXPIRED')
  const { res: none } = await run(null)
  assert.equal(none.body.code, 'NOT_SIGNED_IN')
})

test('an older valid token passes and gets a renewed one in the response header', async () => {
  const old = sign({ id: 'a1', role: 'super_admin', isPlatformAdmin: true }, { now: Date.now() - (REFRESH_AFTER_SECONDS + 60) * 1000 })
  const { res, passed, req } = await run(old)
  assert.equal(passed, true)
  assert.equal(req.user.id, 'a1')
  assert.ok(res.headers[REFRESHED_TOKEN_HEADER])

  const recent = sign({ id: 'a1', role: 'super_admin', isPlatformAdmin: true })
  const { res: fresh } = await run(recent)
  assert.equal(fresh.headers[REFRESHED_TOKEN_HEADER], undefined)
})

test('the database reset and debug addresses no longer exist; adding activity entries needs sign-in', () => {
  const routes = apiRouter.stack.filter((layer) => layer.route).map((layer) => ({
    path: layer.route.path,
    methods: Object.keys(layer.route.methods),
    handlers: layer.route.stack.map((s) => s.handle),
  }))
  assert.equal(routes.some((r) => r.path === '/reset'), false)
  assert.equal(routes.some((r) => r.path === '/_debug/db'), false)
  const addLog = routes.find((r) => r.path === '/audit-logs' && r.methods.includes('post'))
  assert.ok(addLog)
  assert.equal(addLog.handlers[0], authMiddleware)
})

test('five wrong codes reach the limit, and a right code clears the count', () => {
  for (let i = 1; i < MAX_WRONG_CODES; i++) assert.equal(recordWrongCode('test:a'), false)
  assert.equal(recordWrongCode('test:a'), true)
  assert.equal(recordWrongCode('test:a'), false, 'the count starts over after the limit')

  recordWrongCode('test:b')
  clearWrongCodes('test:b')
  for (let i = 1; i < MAX_WRONG_CODES; i++) assert.equal(recordWrongCode('test:b'), false)
})
