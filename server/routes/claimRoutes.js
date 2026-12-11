const express = require('express');
const { rateLimit } = require('express-rate-limit');
const asyncHandler = require('../middleware/asyncHandler');
const { claimLimiter } = require('../middleware/rateLimiters');
const { imageUpload } = require('../middleware/upload');
const { authenticate, authorizeRoles, optionalAuth, requireVerified } = require('../middleware/auth');
const { createClaim, listMyActiveClaims, extendByBuyer, markOnMyWay, extendByStore, cancelClaim, submitPaymentProof, payAtStoreInstead, listMerchantPayments, reviewPayment, verifyClaim, reviewClaim, listMerchantActiveClaims, listMerchantHistory, ngoImpact, merchantImpact, getClaimStatus, listRecentRescues, previewClaim } = require('../controllers/claimController');
const { myImpact } = require('../controllers/impactController');

const router = express.Router();
router.get('/my-impact', rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false }), optionalAuth, asyncHandler(myImpact));
// Open pickup passes for the signed-in buyer or NGO, on whichever device they use.
router.get('/mine', authenticate, authorizeRoles('user', 'ngo'), rateLimit({ windowMs: 60 * 1000, limit: 30, keyGenerator: (req) => `account:${req.user.id}`, standardHeaders: 'draft-8', legacyHeaders: false }), asyncHandler(listMyActiveClaims));
router.get('/merchant-active', authenticate, authorizeRoles('merchant'), requireVerified, asyncHandler(listMerchantActiveClaims));
// Online payments: receipts the store checks, and its record for refund requests.
router.get('/merchant-payments', authenticate, authorizeRoles('merchant'), requireVerified, asyncHandler(listMerchantPayments));
router.patch('/merchant-payments/:claimId/review', rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false }), authenticate, authorizeRoles('merchant'), requireVerified, asyncHandler(reviewPayment));
router.get('/merchant-history', authenticate, authorizeRoles('merchant'), requireVerified, asyncHandler(listMerchantHistory));
router.get('/merchant-impact', authenticate, authorizeRoles('merchant'), requireVerified, asyncHandler(merchantImpact));
router.get('/ngo-impact', authenticate, authorizeRoles('ngo'), requireVerified, asyncHandler(ngoImpact));
router.get('/ngo-stats', authenticate, authorizeRoles('ngo'), requireVerified, asyncHandler(ngoImpact));
router.get('/recent-rescues', rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false }), asyncHandler(listRecentRescues));
router.get('/:qrToken/status', rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false }), asyncHandler(getClaimStatus));
router.get('/:qrToken/preview', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false }), authenticate, authorizeRoles('merchant'), requireVerified, asyncHandler(previewClaim));
router.post('/', optionalAuth, claimLimiter, asyncHandler(createClaim));
router.patch('/:qrToken/cancel', optionalAuth, asyncHandler(cancelClaim));
// Running late: 15 more minutes once ("Need more time"), or tell the store you're on the way.
const latePickupLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false });
router.post('/:qrToken/extend', latePickupLimiter, optionalAuth, asyncHandler(extendByBuyer));
router.post('/:qrToken/on-my-way', latePickupLimiter, optionalAuth, asyncHandler(markOnMyWay));
// The store gives a late buyer 15 more minutes.
router.post('/merchant/:claimId/extend', authenticate, authorizeRoles('merchant'), requireVerified, latePickupLimiter, asyncHandler(extendByStore));
// Online payment: upload the receipt (unlocks the pickup code), or switch to paying at the store.
const paymentProofLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'PAYMENT_PROOF_RATE_LIMITED', message: 'Too many uploads. Try again in a few minutes.' } });
router.post('/:qrToken/payment-proof', paymentProofLimiter, optionalAuth, imageUpload.single('proof'), asyncHandler(submitPaymentProof));
router.patch('/:qrToken/pay-at-store', paymentProofLimiter, optionalAuth, asyncHandler(payAtStoreInstead));
router.patch('/:qrToken/verify', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false }), authenticate, authorizeRoles('merchant'), requireVerified, asyncHandler(verifyClaim));
router.post('/:qrToken/review', rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false }), optionalAuth, asyncHandler(reviewClaim));

module.exports = router;
