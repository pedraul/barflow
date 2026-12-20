import test from 'node:test'
import assert from 'node:assert/strict'
import { enforceHttps, securityHeaders } from '../middleware/securityHeaders.js'
import { getFrontendUrl } from '../utils/frontendUrl.js'

function createResponse() {
  return {
    headers: {},
    statusCode: null,
    body: null,
    setHeader(name, value) {
      this.headers[name] = value
    },
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  }
}

test('production HTTPS enforcement ignores an untrusted forwarded-protocol header', () => {
  const originalNodeEnv = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    const response = createResponse()
    let continued = false
    enforceHttps(
      { secure: false, headers: { 'x-forwarded-proto': 'https' } },
      response,
      () => { continued = true }
    )
    assert.equal(continued, false)
    assert.equal(response.statusCode, 403)
    assert.deepEqual(response.body, { error: 'HTTPS is required.' })
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = originalNodeEnv
  }
})

test('production HTTPS requests continue and receive HSTS', () => {
  const originalNodeEnv = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    const response = createResponse()
    let continued = false
    const request = { secure: true, path: '/' }
    enforceHttps(request, response, () => { continued = true })
    securityHeaders(request, response, () => {})
    assert.equal(continued, true)
    assert.equal(response.headers['Strict-Transport-Security'], 'max-age=31536000; includeSubDomains')
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = originalNodeEnv
  }
})

test('development HTTP remains available without advertising HSTS', () => {
  const originalNodeEnv = process.env.NODE_ENV
  delete process.env.NODE_ENV
  try {
    const response = createResponse()
    let continued = false
    const request = { secure: false, path: '/' }
    enforceHttps(request, response, () => { continued = true })
    securityHeaders(request, response, () => {})
    assert.equal(continued, true)
    assert.equal(response.headers['Strict-Transport-Security'], undefined)
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = originalNodeEnv
  }
})

test('frontend links reject HTTP outside localhost development', () => {
  const originalNodeEnv = process.env.NODE_ENV
  const originalFrontendUrl = process.env.FRONTEND_URL
  process.env.NODE_ENV = 'production'
  process.env.FRONTEND_URL = 'http://app.example.com'
  try {
    assert.throws(() => getFrontendUrl(), /FRONTEND_URL must use HTTPS/)
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = originalNodeEnv
    if (originalFrontendUrl === undefined) delete process.env.FRONTEND_URL
    else process.env.FRONTEND_URL = originalFrontendUrl
  }
})
