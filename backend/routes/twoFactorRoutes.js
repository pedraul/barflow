import { Router } from 'express'
import {
  getTwoFactorSettings,
  updateTwoFactorSettings,
  sendTwoFactorCode,
  verifyTwoFactorCode,
} from '../controllers/twoFactorController.js'
import authMiddleware from '../middleware/authMiddleware.js'
import roleMiddleware from '../middleware/roleMiddleware.js'

const router = Router()

const ownerOrManager = [authMiddleware, roleMiddleware('owner', 'manager')]

// The signed-in person's own business only (see controllers/twoFactorController.js).
router.get('/settings', ...ownerOrManager, getTwoFactorSettings)
router.put('/settings', ...ownerOrManager, updateTwoFactorSettings)

// During sign-in: both need the tempToken from POST /auth/login.
router.post('/send-code', sendTwoFactorCode)
router.post('/verify', verifyTwoFactorCode)

export default router
