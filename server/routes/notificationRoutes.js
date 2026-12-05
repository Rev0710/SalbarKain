const express = require('express');
const { rateLimit } = require('express-rate-limit');
const asyncHandler = require('../middleware/asyncHandler');
const { authenticate, authorizeRoles } = require('../middleware/auth');
const { listNotifications, summary, markRead } = require('../controllers/notificationController');

const router = express.Router();
// Counted per account (after sign-in), so a shared Wi-Fi network is not one bucket.
const limiter = rateLimit({ windowMs: 60 * 1000, limit: 60, keyGenerator: (req) => `account:${req.user.id}`, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'NOTIFICATIONS_RATE_LIMITED', message: 'Too many requests. Wait a moment.' } });

router.use(authenticate, authorizeRoles('user', 'ngo', 'merchant'), limiter);
router.get('/', asyncHandler(listNotifications));
router.get('/summary', asyncHandler(summary));
router.patch('/read', asyncHandler(markRead));

module.exports = router;
