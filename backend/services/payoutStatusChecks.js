// Automatic payout status checks.
//
// After a manager presses "Approve & send", a mobile-money payout (refund, transfer or withdrawal)
// waits in 'processing' until MTN MoMo or Airtel Money confirms the money was sent. Only then
// does it count in the figures. This asks the provider every few minutes, so nobody has to press
// "Check payout status". The button still works and does the same thing.
//
// PAYOUT_STATUS_CHECK_SECONDS sets how often (default 120). 0 turns the checks off.
import { query } from '../config/database.js'
import { checkOutboundPayoutStatus } from './outboundPayoutService.js'
import { announceChange } from './liveUpdates.js'
import { logAudit } from '../utils/audit.js'

const PAYOUTS = [
  { type: 'refund', table: 'refunds', module: 'Refunds', name: 'Refund' },
  { type: 'transfer', table: 'transfers', module: 'Transfers', name: 'Transfer' },
  { type: 'withdrawal', table: 'withdrawals', module: 'Withdrawals', name: 'Withdrawal' },
]
const PER_RUN = 25

// Payout id -> the last error seen for it, so a lasting problem is logged once, not every run.
const lastError = new Map()
let running = false

/** Checks every payout still in 'processing'. Returns how many it moved to completed or failed. */
export async function checkProcessingPayouts() {
  if (running) return 0
  running = true
  let settled = 0
  try {
    for (const payout of PAYOUTS) {
      let rows = []
      try {
        ({ rows } = await query(
          `SELECT id, business_id, branch_id FROM ${payout.table}
           WHERE status = 'processing' AND payout_reference IS NOT NULL
           ORDER BY payout_requested_at NULLS LAST
           LIMIT ${PER_RUN}`
        ))
      } catch (error) {
        console.error(`[payouts] Could not list ${payout.table} waiting for the provider:`, error.message)
        continue
      }

      for (const row of rows) {
        try {
          const result = await checkOutboundPayoutStatus({
            type: payout.type,
            payoutId: row.id,
            businessId: row.business_id,
            branchId: row.branch_id,
          })
          lastError.delete(row.id)
          if (!result.changed) continue
          settled += 1
          const outcome = result.status === 'failed' ? 'failed' : 'was confirmed as sent'
          await logAudit({
            userId: null,
            actorName: 'System',
            action: `${payout.name} payout ${row.id} ${outcome} (${result.providerStatus || result.status})`,
            targetModule: payout.module,
            businessId: row.business_id,
            metadata: { payoutId: row.id, type: payout.type, status: result.status, providerStatus: result.providerStatus, automatic: true },
          })
          // Open screens (web and app) reload, so the payout and the figures update.
          announceChange(row.business_id, { path: `/api/manager/${payout.table}/${row.id}/status` })
        } catch (error) {
          if (lastError.get(row.id) !== error.message) {
            lastError.set(row.id, error.message)
            console.error(`[payouts] Could not check ${payout.type} payout ${row.id}:`, error.message)
          }
        }
      }
    }
  } finally {
    running = false
  }
  return settled
}

/** Starts the checks (once at start-up, then on a timer). Returns the timer, or null when off. */
export function startPayoutStatusChecks() {
  const seconds = Number(process.env.PAYOUT_STATUS_CHECK_SECONDS ?? 120)
  if (!(seconds > 0)) {
    console.log('[payouts] Automatic payout status checks are off (PAYOUT_STATUS_CHECK_SECONDS=0).')
    return null
  }
  const run = () => checkProcessingPayouts().catch((error) => {
    console.error('[payouts] Automatic payout check failed:', error.message)
  })
  const timer = setInterval(run, seconds * 1000)
  timer.unref?.()
  run()
  return timer
}
