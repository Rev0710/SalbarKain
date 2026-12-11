const express = require('express');
const { rateLimit } = require('express-rate-limit');
const asyncHandler = require('../middleware/asyncHandler');
const { authenticate, authorizeRoles } = require('../middleware/auth');
const { getSetup, overview, listVerifications, getVerificationDocument, reviewVerification, listFlaggedBatches, reviewFlaggedBatch, exportMenro, leaderboard, setPartnerCertification, listAdminAuditLog, correctPartnerLocation, deletePartnerAccount } = require('../controllers/adminController');

const router = express.Router();
const { listTeam, inviteAdmin, renewInvite, setAdminAccess, renameSelf } = require('../controllers/adminTeamController');
const { listReports, decideReport, messageMerchant, markReplyRead, merchantRatings, merchantReviews } = require('../controllers/reportController');
const inviteLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, keyGenerator: (req) => `admin:${req.user.id}`, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'ADMIN_INVITE_RATE_LIMITED', message: 'Too many admin invitations. Try again in an hour.' } });
router.use(authenticate, authorizeRoles('admin'));
router.get('/setup', asyncHandler(getSetup));
router.get('/overview', asyncHandler(overview));
// Reports from buyers, NGOs and stores; store ratings.
router.get('/reports', asyncHandler(listReports));
router.post('/reports/:id/decision', asyncHandler(decideReport));
router.post('/reports/:id/message', asyncHandler(messageMerchant));
router.post('/reports/:id/reply-read', asyncHandler(markReplyRead));
router.get('/merchant-ratings', asyncHandler(merchantRatings));
router.get('/merchant-ratings/:merchantId/reviews', asyncHandler(merchantReviews));
router.get('/verifications', asyncHandler(listVerifications));
router.get('/verifications/:userId/document', asyncHandler(getVerificationDocument));
router.patch('/verifications/:userId', asyncHandler(reviewVerification));
router.get('/flagged', asyncHandler(listFlaggedBatches));
router.patch('/flagged/:batchId', asyncHandler(reviewFlaggedBatch));
router.get('/export-menro', asyncHandler(exportMenro));
// Admin team: one account per person.
router.get('/team', asyncHandler(listTeam));
router.post('/team', inviteLimiter, asyncHandler(inviteAdmin));
router.post('/team/:userId/invite-link', inviteLimiter, asyncHandler(renewInvite));
router.patch('/team/me', asyncHandler(renameSelf));
router.patch('/team/:userId', asyncHandler(setAdminAccess));
router.get('/leaderboard', asyncHandler(leaderboard));
router.patch('/leaderboard/:userId/certification', asyncHandler(setPartnerCertification));
router.get('/audit-log', asyncHandler(listAdminAuditLog));
router.patch('/partners/:userId/location', asyncHandler(correctPartnerLocation));
router.delete('/partners/:userId', asyncHandler(deletePartnerAccount));
module.exports = router;
