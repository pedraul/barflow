import nodemailer from 'nodemailer'

// The one email connection for every message BarFlow sends (password reset, 2FA codes,
// registration and subscription notices).
//
// Settings in backend/.env. Either naming works:
//   SMTP_USER / SMTP_PASS                 any SMTP server (with SMTP_HOST, SMTP_PORT)
//   EMAIL_USER / EMAIL_APP_PASSWORD       a Gmail address and its 16-letter app password
// SMTP_HOST defaults to Gmail (smtp.gmail.com, port 587). SMTP_FROM (or EMAIL_FROM) sets the
// sender; by default the account itself, which Gmail requires anyway.
// Settings are read when an email is sent, so whichever way the server loaded .env applies.
// (Only the SMTP_* names used to be read, so a .env with EMAIL_USER / EMAIL_APP_PASSWORD sent
// nothing: "Missing credentials for PLAIN".)

const env = (...names) => names.map((name) => String(process.env[name] || '').trim()).find(Boolean) || ''

export function mailSettings() {
  const user = env('SMTP_USER', 'EMAIL_USER')
  // Google shows app passwords in groups of four ("abcd efgh ijkl mnop"): the spaces are not part of it.
  const pass = env('SMTP_PASS', 'SMTP_PASSWORD', 'EMAIL_APP_PASSWORD', 'EMAIL_PASSWORD').replace(/\s+/g, '')
  const host = env('SMTP_HOST', 'EMAIL_HOST') || 'smtp.gmail.com'
  const port = Number(env('SMTP_PORT', 'EMAIL_PORT')) || 587
  const from = env('SMTP_FROM', 'EMAIL_FROM') || (user ? `BarFlow <${user}>` : 'BarFlow <no-reply@barflow.com>')
  return { user, pass, host, port, from, configured: Boolean(user && pass) }
}

let transporter = null
let transporterKey = ''

/** The shared connection (made again if the settings changed). */
export function mailTransport() {
  const s = mailSettings()
  const key = `${s.host}:${s.port}:${s.user}:${s.pass}`
  if (!transporter || key !== transporterKey) {
    transporter = nodemailer.createTransport({
      host: s.host,
      port: s.port,
      secure: s.port === 465,
      auth: { user: s.user, pass: s.pass },
    })
    transporterKey = key
  }
  return transporter
}

/** Sends one email. Throws a clear error when no email account is set up. */
export async function sendMail({ to, subject, text, html }) {
  const s = mailSettings()
  if (!s.configured) {
    throw new Error('Email is not set up: add EMAIL_USER and EMAIL_APP_PASSWORD (or SMTP_USER and SMTP_PASS) to backend/.env.')
  }
  return mailTransport().sendMail({ from: s.from, to, subject, text: text || '', html: html || text || '' })
}

/** Start-up check: signs in to the email server once and logs whether email works. */
export async function checkMail() {
  const s = mailSettings()
  if (!s.configured) {
    console.warn('[email] Not set up: password-reset and 2FA emails cannot be sent. Add EMAIL_USER and EMAIL_APP_PASSWORD to backend/.env.')
    return false
  }
  try {
    await mailTransport().verify()
    console.log(`[email] Ready: sending as ${s.user} through ${s.host}:${s.port}.`)
    return true
  } catch (error) {
    console.error(`[email] Cannot sign in to ${s.host} as ${s.user}: ${error.message}`)
    return false
  }
}
