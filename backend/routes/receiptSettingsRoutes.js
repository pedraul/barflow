import { Router } from 'express'
import { query } from '../config/database.js'
import authMiddleware from '../middleware/authMiddleware.js'
import { logAudit, getClientIp } from '../utils/audit.js'
import {
  cleanReceiptSettings, DEFAULT_RECEIPT_SETTINGS, ensureReceiptSettingsTable, readReceiptSettings,
} from '../utils/receiptSettings.js'

const router = Router()

// GET /api/operator/receipt-settings
// Returns the receipt display settings for the current business.
// Defaults are used when no settings row exists yet.
router.get('/receipt-settings', authMiddleware, async (req, res) => {
  try {
    res.json(await readReceiptSettings(req.user.businessId))
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// PUT /api/operator/receipt-settings
// Save the receipt display settings for the current business.
router.put('/receipt-settings', authMiddleware, async (req, res) => {
  try {
    await ensureReceiptSettingsTable()
    const businessId = req.user.businessId
    const { settings } = req.body

    if (!settings || typeof settings !== 'object') {
      return res.status(400).json({ error: 'settings object is required' })
    }

    // Only allow known keys (booleans for toggles, strings for custom text)
    const cleanSettings = cleanReceiptSettings(settings)

    await query(
      `INSERT INTO receipt_settings (business_id, settings, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (business_id)
       DO UPDATE SET settings = $2, updated_at = NOW()`,
      [businessId, JSON.stringify(cleanSettings)]
    )

    await logAudit({
      userId: req.user.id,
      actorName: req.user.full_name || req.user.email,
      action: 'Changed the receipt layout',
      targetModule: 'Receipts',
      ipAddress: getClientIp(req),
      businessId,
    })

    res.json({ ...DEFAULT_RECEIPT_SETTINGS, ...cleanSettings })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

export default router
