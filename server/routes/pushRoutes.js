const express = require('express');
const { rateLimit } = require('express-rate-limit');
const asyncHandler = require('../middleware/asyncHandler');
const { authenticate, authorizeRoles } = require('../middleware/auth');
const { getSettings, subscribe, unsubscribe, updatePreferences } = require('../controllers/pushController');

const router = express.Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, keyGenerator: (req) => `account:${req.user.id}`, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'PUSH_RATE_LIMITED', message: 'Too many alert changes. Try again in a few minutes.' } });

router.use(authenticate, authorizeRoles('user', 'ngo', 'merchant'), limiter);
router.get('/settings', asyncHandler(getSettings));
router.post('/subscribe', asyncHandler(subscribe));
router.post('/unsubscribe', asyncHandler(unsubscribe));
router.patch('/preferences', asyncHandler(updatePreferences));

module.exports = router;
