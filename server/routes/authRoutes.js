const express = require('express');
const { rateLimit } = require('express-rate-limit');
const asyncHandler = require('../middleware/asyncHandler');
const { authLimiter } = require('../middleware/rateLimiters');
const { kybUpload, imageUpload } = require('../middleware/upload');
const { googleSignIn, getMyProfile, updateMyProfile, changeMyEmail, changeMyPassword, registerUser, forgotPassword, resetPassword, register, login, submitVerificationUpdate, requestPasswordCode, confirmPasswordChange, verifyLguInvite, activateLguAdmin } = require('../controllers/authController');
const { authenticate, authorizeRoles } = require('../middleware/auth');
const { lguOfficersEnabled } = require('../utils/features');

const router = express.Router();
const passwordCodeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 3, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'PASSWORD_CODE_RATE_LIMITED', message: 'Too many password-code requests. Try again in 15 minutes.' } });
const passwordChangeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'PASSWORD_CHANGE_RATE_LIMITED', message: 'Too many password-change attempts. Try again in 15 minutes.' } });
const forgotPasswordLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'RESET_REQUEST_RATE_LIMITED', message: 'Too many reset requests. Try again in 15 minutes.' } });
const resetPasswordLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'RESET_RATE_LIMITED', message: 'Too many reset attempts. Try again in 15 minutes.' } });
router.use(authLimiter);
router.post('/register', kybUpload, asyncHandler(register));
router.post('/login', asyncHandler(login));
router.post('/google', asyncHandler(googleSignIn));
router.post('/register-user', asyncHandler(registerUser));
router.post('/forgot-password', forgotPasswordLimiter, asyncHandler(forgotPassword));
router.post('/reset-password', resetPasswordLimiter, asyncHandler(resetPassword));
// LGU officer activation is off until SalbarKain partners with LGUs.
if (lguOfficersEnabled()) {
  router.get('/verify-invite/:token', asyncHandler(verifyLguInvite));
  router.post('/activate-lgu', asyncHandler(activateLguAdmin));
}
const profileLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'PROFILE_RATE_LIMITED', message: 'Too many profile changes. Try again in 15 minutes.' } });
// Resident profile
router.get('/me', authenticate, authorizeRoles('user'), asyncHandler(getMyProfile));
router.patch('/me', profileLimiter, authenticate, authorizeRoles('user'), imageUpload.single('avatar'), asyncHandler(updateMyProfile));
router.patch('/me/email', passwordChangeLimiter, authenticate, authorizeRoles('user'), asyncHandler(changeMyEmail));
router.patch('/me/password', passwordChangeLimiter, authenticate, authorizeRoles('user'), asyncHandler(changeMyPassword));
router.post('/request-password-code', passwordCodeLimiter, authenticate, authorizeRoles('merchant', 'ngo', 'admin'), asyncHandler(requestPasswordCode));
router.patch('/confirm-password-change', passwordChangeLimiter, authenticate, authorizeRoles('merchant', 'ngo', 'admin'), asyncHandler(confirmPasswordChange));
router.patch('/verification', authenticate, authorizeRoles('merchant', 'ngo'), kybUpload, asyncHandler(submitVerificationUpdate));

module.exports = router;
