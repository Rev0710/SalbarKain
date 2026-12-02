const express = require('express');
const { rateLimit } = require('express-rate-limit');
const asyncHandler = require('../middleware/asyncHandler');
const { authenticate, authorizeRoles } = require('../middleware/auth');
const { lguOfficersEnabled } = require('../utils/features');
const { overview, listVerifications, getVerificationDocument, reviewVerification, listFlaggedBatches, reviewFlaggedBatch, restoreFlaggedBatch, exportMenro, inviteLguAdmin, listLguAdmins, createLguActivationLink, resendLguInvite, setLguOfficerStatus, leaderboard, setPartnerCertification, listAdminAuditLog, correctPartnerLocation, deletePartnerAccount } = require('../controllers/adminController');

const router = express.Router();
const lguInviteLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'LGU_INVITE_RATE_LIMITED', message: 'Too many LGU invitations were issued. Try again in an hour.' } });
router.use(authenticate, authorizeRoles('admin'));
router.get('/overview', asyncHandler(overview));
router.get('/verifications', asyncHandler(listVerifications));
router.get('/verifications/:userId/document', asyncHandler(getVerificationDocument));
router.patch('/verifications/:userId', asyncHandler(reviewVerification));
router.get('/flagged', asyncHandler(listFlaggedBatches));
router.patch('/flagged/:batchId', asyncHandler(reviewFlaggedBatch));
router.get('/flagged-batches', asyncHandler(listFlaggedBatches));
router.patch('/flagged-batches/:batchId/restore', asyncHandler(restoreFlaggedBatch));
router.get('/export-menro', asyncHandler(exportMenro));
// Municipal LGU officer management is off until SalbarKain partners with LGUs.
if (lguOfficersEnabled()) {
  router.post('/invite-lgu', lguInviteLimiter, asyncHandler(inviteLguAdmin));
  router.get('/lgu-officers', asyncHandler(listLguAdmins));
  router.post('/officers/:officerId/activation-link', lguInviteLimiter, asyncHandler(createLguActivationLink));
  router.post('/officers/:officerId/resend-invite', lguInviteLimiter, asyncHandler(resendLguInvite));
  router.patch('/officers/:officerId/status', asyncHandler(setLguOfficerStatus));
}
router.get('/leaderboard', asyncHandler(leaderboard));
router.patch('/leaderboard/:userId/certification', asyncHandler(setPartnerCertification));
router.get('/audit-log', asyncHandler(listAdminAuditLog));
router.patch('/partners/:userId/location', asyncHandler(correctPartnerLocation));
router.delete('/partners/:userId', asyncHandler(deletePartnerAccount));
module.exports = router;
