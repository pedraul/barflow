import crypto from 'crypto'
import { query } from '../config/database.js'
import { sign, verify } from '../config/jwt.js'
import { logAudit, getClientIp } from '../utils/audit.js'
import { recordWrongCode, clearWrongCodes } from '../utils/attemptLimiter.js'
import { sendVerificationEmail } from '../services/emailService.js'

// Two-step sign-in for business accounts.
//
// POST /auth/login answers { requires2FA, tempToken } instead of a sign-in when 2FA is on. The
// tempToken (10 minutes, twoFactorPending) is refused by every other route; it is only good for:
//   POST /auth/2fa/send-code  { tempToken }        -> emails a 6-digit code to the account's address
//   POST /auth/2fa/verify     { tempToken, code }  -> the real sign-in token
// Codes are sent by email only: SMS and authenticator apps are not built.

const CODE_TTL_MS = 5 * 60 * 1000
const MAX_CODES_PER_15_MIN = 5

/** The pending sign-in in a tempToken, or null. */
function pendingSignIn(tempToken) {
  const payload = verify(tempToken)
  return payload?.twoFactorPending && payload.id ? payload : null
}

const pendingError = (res) => res.status(401).json({
  error: 'This sign-in has expired. Please sign in again.',
  code: 'SESSION_EXPIRED',
})

// GET /auth/2fa/settings (owner, manager): the business's own settings, else the platform's.
export async function getTwoFactorSettings(req, res) {
  try {
    const businessId = req.user?.businessId
    let settings = null

    if (businessId) {
      const { rows } = await query('SELECT * FROM two_factor_settings WHERE business_id = $1 LIMIT 1', [businessId])
      if (rows.length) settings = rows[0]
    }
    if (!settings) {
      const { rows } = await query(
        "SELECT * FROM two_factor_settings WHERE scope = 'platform' AND business_id IS NULL ORDER BY updated_at DESC LIMIT 1"
      )
      if (rows.length) settings = rows[0]
    }
    if (!settings) {
      return res.json({ isEnabled: false, method: 'email', scope: 'business', businessId })
    }
    res.json({
      id: settings.id,
      isEnabled: settings.is_enabled,
      method: 'email',
      scope: settings.scope,
      businessId: settings.business_id,
    })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
}

// PUT /auth/2fa/settings (owner, manager): always the signed-in person's own business.
// (It used to accept scope "platform" and any businessId, so one business could switch 2FA for
// every business on BarFlow, or for another business.)
export async function updateTwoFactorSettings(req, res) {
  try {
    const { isEnabled, method = 'email' } = req.body || {}
    if (method !== 'email') {
      return res.status(400).json({ error: 'Verification codes can only be sent by email for now.' })
    }
    const businessId = req.user?.businessId
    if (!businessId) {
      return res.status(403).json({ error: 'No business associated with this account.' })
    }

    const { rows } = await query(
      `INSERT INTO two_factor_settings (scope, business_id, is_enabled, method, updated_at)
       VALUES ('business', $1, $2, 'email', NOW())
       ON CONFLICT (scope, business_id) DO UPDATE SET
         is_enabled = EXCLUDED.is_enabled,
         method = EXCLUDED.method,
         updated_at = EXCLUDED.updated_at
       RETURNING *`,
      [businessId, !!isEnabled]
    )

    await logAudit({
      userId: req.user?.id,
      actorName: req.user?.full_name || req.user?.email || 'System',
      action: `${isEnabled ? 'Enabled' : 'Disabled'} two-step sign-in (email codes) for the business`,
      targetModule: 'Security',
      ipAddress: getClientIp(req),
      businessId,
    })

    res.json({
      id: rows[0].id,
      isEnabled: rows[0].is_enabled,
      method: 'email',
      scope: rows[0].scope,
      businessId: rows[0].business_id,
    })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
}

// POST /auth/2fa/send-code { tempToken }: the code goes to the account's own email address.
export async function sendTwoFactorCode(req, res) {
  try {
    const pending = pendingSignIn(req.body?.tempToken)
    if (!pending) return pendingError(res)

    const { rows: userRows } = await query(
      'SELECT id, full_name, email FROM users WHERE id = $1 AND is_active = TRUE',
      [pending.id]
    )
    if (!userRows.length) return pendingError(res)
    const user = userRows[0]

    const { rows: recent } = await query(
      "SELECT COUNT(*)::int AS n FROM two_factor_codes WHERE user_id = $1 AND created_at > NOW() - INTERVAL '15 minutes'",
      [user.id]
    )
    if (recent[0].n >= MAX_CODES_PER_15_MIN) {
      return res.status(429).json({ error: 'Too many codes were requested. Wait 15 minutes, then sign in again.' })
    }

    // Only the newest code works.
    await query('UPDATE two_factor_codes SET used = TRUE WHERE user_id = $1 AND used = FALSE', [user.id])
    const code = String(crypto.randomInt(100000, 1000000))
    await query(
      `INSERT INTO two_factor_codes (user_id, code, method, expires_at)
       VALUES ($1, $2, 'email', $3)`,
      [user.id, code, new Date(Date.now() + CODE_TTL_MS)]
    )

    const emailSent = await sendVerificationEmail(user.email, code, user.full_name || '')

    await logAudit({
      userId: user.id,
      actorName: user.full_name || user.email,
      action: 'Sent 2FA verification code',
      targetModule: 'Security',
      ipAddress: getClientIp(req),
      businessId: pending.businessId,
    })

    if (!emailSent) {
      return res.status(500).json({ error: 'Failed to send verification email. Please check SMTP configuration.' })
    }
    res.json({ success: true, message: 'Verification code sent.' })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
}

// POST /auth/2fa/verify { tempToken, code }: the right code finishes the sign-in.
export async function verifyTwoFactorCode(req, res) {
  try {
    const pending = pendingSignIn(req.body?.tempToken)
    if (!pending) return pendingError(res)
    const code = String(req.body?.code || '').trim()
    if (!/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: 'Enter the 6-digit code from the email.' })
    }

    const { rows } = await query(
      `SELECT id FROM two_factor_codes
       WHERE user_id = $1 AND code = $2 AND used = FALSE AND expires_at > NOW()
       ORDER BY created_at DESC LIMIT 1`,
      [pending.id, code]
    )
    if (!rows.length) {
      if (recordWrongCode(`user:${pending.id}`)) {
        await query('UPDATE two_factor_codes SET used = TRUE WHERE user_id = $1 AND used = FALSE', [pending.id])
        return res.status(429).json({ error: 'Too many wrong codes. Request a new code.' })
      }
      return res.status(400).json({ error: 'Invalid or expired verification code.' })
    }
    clearWrongCodes(`user:${pending.id}`)
    await query('UPDATE two_factor_codes SET used = TRUE WHERE id = $1', [rows[0].id])

    const { rows: userRows } = await query(
      'SELECT avatar_url FROM users WHERE id = $1 AND is_active = TRUE',
      [pending.id]
    )
    if (!userRows.length) return pendingError(res)
    await query('UPDATE users SET last_login = NOW() WHERE id = $1', [pending.id])

    // The real sign-in: same details, without the pending mark, and a new sign-in time.
    const { twoFactorPending: _pending, iat: _iat, exp: _exp, auth_time: _authTime, ...payload } = pending
    const token = sign(payload)

    await logAudit({
      userId: pending.id,
      actorName: pending.name || pending.email,
      action: 'User login (2FA verified)',
      targetModule: 'Authentication',
      ipAddress: getClientIp(req),
      businessId: pending.businessId,
    })

    res.json({ success: true, token, user: { ...payload, avatar: userRows[0].avatar_url || '' } })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
}
