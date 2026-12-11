const express = require('express');
const { rateLimit } = require('express-rate-limit');
const asyncHandler = require('../middleware/asyncHandler');
const { authenticate, authorizeRoles, requireVerified } = require('../middleware/auth');
const { listThreads, getThread, sendMessage, editMessage, unsendMessage } = require('../controllers/messageController');

const router = express.Router();
// Stores must be verified to talk to buyers; residents and NGOs only need an account.
const verifiedStore = (req, res, next) => (req.user.role === 'merchant' ? requireVerified(req, res, next) : next());
// Limits count per account (these routes run after sign-in), so people sharing
// one Wi-Fi network do not use up each other's allowance.
const perAccount = (req) => `account:${req.user.id}`;
const readLimiter = rateLimit({ windowMs: 60 * 1000, limit: 90, keyGenerator: perAccount, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'CHAT_RATE_LIMITED', message: 'Too many requests. Wait a moment.' } });
const sendLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, keyGenerator: perAccount, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'MESSAGE_RATE_LIMITED', message: 'You’re sending messages too fast. Wait a moment and try again.' } });

router.use(authenticate, authorizeRoles('user', 'ngo', 'merchant'), verifiedStore);
router.get('/threads', readLimiter, asyncHandler(listThreads));
router.get('/orders/:claimId', readLimiter, asyncHandler(getThread));
router.post('/orders/:claimId', sendLimiter, asyncHandler(sendMessage));
// Like Messenger: edit within 15 minutes, or unsend for everyone.
router.patch('/orders/:claimId/messages/:messageId', sendLimiter, asyncHandler(editMessage));
router.delete('/orders/:claimId/messages/:messageId', sendLimiter, asyncHandler(unsendMessage));

module.exports = router;
