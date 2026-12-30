// First: load backend/.env whatever folder the server is started from.
import './config/env.js'
import express from 'express'
import cors from 'cors'
import { isIP } from 'node:net'

import apiRouter from './routes/index.js'
import { enforceHttps, securityHeaders } from './middleware/securityHeaders.js'
import { REFRESHED_TOKEN_HEADER } from './middleware/authMiddleware.js'
import { checkJwtSecret } from './config/jwt.js'
import { isTransactionEncryptionConfigured } from './utils/transactionCrypto.js'
import { migrate, ensureBaseSchema } from './migrations/run.js'
import { seed, warnAboutDemoPasswords } from './seeders/seed.js'
import { announceChanges, startSharedLiveChannel } from './services/liveUpdates.js'
import { startPayoutStatusChecks } from './services/payoutStatusChecks.js'
import { activityLogger } from './middleware/activityLog.js'
import { repairProductImages } from './utils/productImage.js'
import { query } from './config/database.js'
import { checkMail } from './config/mail.js'

// A live server must not start without its own JWT_SECRET (anyone could sign tokens).
try {
  checkJwtSecret()
} catch (error) {
  console.error(`[security] ${error.message}`)
  process.exit(1)
}

const app = express()
const port = Number(process.env.PORT) || 5000

// Global middleware
const trustedProxyRanges = String(process.env.TRUST_PROXY || '')
  .split(',')
  .map((range) => range.trim())
  .filter(Boolean)
const namedProxyRanges = new Set(['loopback', 'linklocal', 'uniquelocal'])
for (const range of trustedProxyRanges) {
  const [address, prefix, ...extra] = range.split('/')
  const prefixLimit = isIP(address) === 4 ? 32 : 128
  if (
    extra.length ||
    (!namedProxyRanges.has(range) &&
      (!isIP(address) ||
        (prefix !== undefined && (!/^\d+$/.test(prefix) || Number(prefix) > prefixLimit))))
  ) {
    throw new Error(`Invalid TRUST_PROXY entry "${range}". Use explicit IP addresses, CIDRs, or named ranges.`)
  }
}
if (trustedProxyRanges.length) app.set('trust proxy', trustedProxyRanges)
app.disable('x-powered-by')
app.use(enforceHttps)
app.use(securityHeaders)
// The website is on another address than the API: let it read the renewed sign-in token.
app.use(cors({ exposedHeaders: [REFRESHED_TOKEN_HEADER] }))
app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ limit: '10mb', extended: true }))

// Database status, so a missing/unreachable database shows a clear error
// instead of crashing the server.
const database = { ready: false, error: null }
const databaseConfigured = Boolean(process.env.DATABASE_URL)

// Routes
app.get('/favicon.ico', (_req, res) => res.status(204).end())
app.get('/', (_req, res) => {
  res.json({
    status: database.ready ? 'ok' : 'degraded',
    message: 'BarSolution backend is running',
    database: database.ready ? 'connected' : (databaseConfigured ? 'unreachable' : 'DATABASE_URL is not set'),
  })
})
app.use('/api', (req, res, next) => {
  if (!databaseConfigured) {
    return res.status(503).json({ error: 'The server is not connected to a database (DATABASE_URL is not set).' })
  }
  next()
})
// After each successful change, tell the business's other open screens (web and app) to reload.
app.use('/api', announceChanges)
// Every change gets an activity log entry: who did it and when.
app.use('/api', activityLogger)
app.use('/api', apiRouter)

// Prepare the database, then start the server
async function start() {
  try {
    await ensureBaseSchema()

    console.log('Ensuring branch data schema is up to date...')
    // A failed migration is logged but must not take the API down: the
    // tables the newest features need are also created on first use.
    await migrate({
      only: [
        '20261005_add_branch_owned_products.sql',
        '20261024_add_subscription_payment_provider_fields.sql',
        '20261026_create_dining_tables.sql',
        '20261026_backfill_order_table_numbers.sql',
        '20261026_add_salary_payout_provider_fields.sql',
        '20261026_add_outbound_payout_provider_fields.sql',
        '20261029_repair_branch_owned_stock.sql',
        '20261029_fix_order_station_assignments.sql',
        '20261119_create_staff_shifts.sql',
        '20261120_create_user_permissions.sql',
        '20261121_add_payment_methods.sql',
        '20261121_create_transaction_ledger.sql',
        '20261121_scope_accounting_records.sql',
        '20261122_create_expenses_and_documents.sql',
        '20261204_add_product_image_version.sql',
        '20261208_order_work_log_and_table_waiters.sql',
        '20261208_fix_receipt_settings_business_id.sql',
        '20261218_add_refund_payout_fields.sql',
      ],
    }).catch((error) => {
      console.error('[startup] A database migration failed (server continues):', error.message)
    })

    if (process.env.RUN_DB_BOOTSTRAP === 'true') {
      console.log('Running database seeders...')
      await seed()
    }

    console.log('Database preparation complete.')
    database.ready = true

    // Stored item pictures get their fingerprint, and items saved with a picture web link get a
    // stored copy. In the background: the server answers requests meanwhile.
    repairProductImages(query).catch((error) => {
      console.error('[startup] Could not repair product pictures:', error.message)
    })

    // Demo accounts that still have their published demo password (seeders/seed.js).
    warnAboutDemoPasswords().catch((error) => {
      console.error('[startup] Could not check for demo passwords:', error.message)
    })

    // Several backend copies: share live updates through PostgreSQL (LIVE_UPDATES_CHANNEL).
    startSharedLiveChannel()

    // Approved mobile-money payouts (refunds, transfers, withdrawals): ask MTN / Airtel for the
    // result every few minutes, so confirmed payouts count without pressing "Check payout status".
    startPayoutStatusChecks()

    // Says in the log whether password-reset and 2FA emails can be sent.
    checkMail().catch(() => {})
  } catch (error) {
    // Keep serving, so the status page and API errors explain the problem.
    database.error = error.message
    console.error(
      databaseConfigured
        ? `[startup] Database unreachable (${error.message}). Check DATABASE_URL in backend/.env and that PostgreSQL is running.`
        : '[startup] DATABASE_URL is not set: add it to backend/.env and restart the backend.'
    )
  }
  if (!isTransactionEncryptionConfigured()) {
    console.error('[security] TRANSACTION_ENCRYPTION_KEY is missing or invalid: financial transactions will not be sealed.')
  }

  const server = app.listen(port, () => {
   console.log(`Server listening on port ${port}`)
  })

  server.on('error', (error) => {
    console.error('Failed to start server:', error.message)
    process.exit(1)
  })
}

start()
