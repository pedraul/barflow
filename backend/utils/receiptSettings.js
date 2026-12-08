import { query } from '../config/database.js'

/**
 * How a business's receipts look: which lines are shown (booleans) and custom texts that
 * replace the business details on the receipt (empty = use the business's own details).
 */
export const DEFAULT_RECEIPT_SETTINGS = {
  showBusinessName: true,
  businessNameText: '',
  showDescription: true,
  descriptionText: '',
  showAddress: true,
  addressText: '',
  showPhone: true,
  phoneText: '',
  showEmail: true,
  emailText: '',
  showTin: true,
  tinText: '',
  showReceiptNo: true,
  showDate: true,
  showTime: true,
  showWaiter: true,
  showTable: true,
  showOrderType: true,
  showClientName: true,
  showClientPhone: true,
  showItems: true,
  showSubtotal: true,
  showDiscount: true,
  showTotal: true,
  showPaymentMethod: true,
  showAmountPaid: true,
  showPaymentRef: true,
  showPaymentStatus: true,
  showCustomerNumber: true,
  showFooterNote: true,
  footerNoteText: '',
}

let tableReady = null
/** Creates the table on first use (business ids are UUIDs). */
export function ensureReceiptSettingsTable() {
  if (!tableReady) {
    tableReady = query(`
      CREATE TABLE IF NOT EXISTS receipt_settings (
        id SERIAL PRIMARY KEY,
        business_id UUID NOT NULL UNIQUE,
        settings JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      )
    `).catch((error) => {
      tableReady = null
      throw error
    })
  }
  return tableReady
}

/** The business's receipt settings, with defaults for anything not saved. */
export async function readReceiptSettings(businessId) {
  if (!businessId) return { ...DEFAULT_RECEIPT_SETTINGS }
  try {
    await ensureReceiptSettingsTable()
    const { rows } = await query('SELECT settings FROM receipt_settings WHERE business_id = $1', [businessId])
    return { ...DEFAULT_RECEIPT_SETTINGS, ...(rows[0]?.settings || {}) }
  } catch (error) {
    console.error('[receipt] settings not read:', error.message)
    return { ...DEFAULT_RECEIPT_SETTINGS }
  }
}

/** Keeps only known keys with the right type. */
export function cleanReceiptSettings(settings) {
  const clean = {}
  for (const [key, fallback] of Object.entries(DEFAULT_RECEIPT_SETTINGS)) {
    if (typeof settings?.[key] === typeof fallback) clean[key] = typeof fallback === 'string' ? settings[key].slice(0, 300) : settings[key]
  }
  return clean
}
