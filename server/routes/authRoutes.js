const express = require('express');
const { rateLimit } = require('express-rate-limit');
const asyncHandler = require('../middleware/asyncHandler');
const { authLimiter, authNetworkLimiter, registerLimiter } = require('../middleware/rateLimiters');
const { kybUpload, imageUpload } = require('../middleware/upload');
const { googleSignIn, getMyProfile, updateMyProfile, changeMyEmail, changeMyPassword, registerUser, forgotPassword, resetPassword, register, login, adminLogin, submitVerificationUpdate, requestPasswordCode, confirmPasswordChange, verifyAdminInvite, activateAdmin } = require('../controllers/authController');
const { authenticate, authorizeRoles } = require('../middleware/auth');

const router = express.Router();
const passwordCodeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 3, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'PASSWORD_CODE_RATE_LIMITED', message: 'Too many password-code requests. Try again in 15 minutes.' } });
const passwordChangeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'PASSWORD_CHANGE_RATE_LIMITED', message: 'Too many password-change attempts. Try again in 15 minutes.' } });
const forgotPasswordLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'RESET_REQUEST_RATE_LIMITED', message: 'Too many reset requests. Try again in 15 minutes.' } });
const resetPasswordLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'RESET_RATE_LIMITED', message: 'Too many reset attempts. Try again in 15 minutes.' } });
// Only sign-in and sign-up are limited here; signed-in profile requests have their own limits below.
const signInLimits = [authNetworkLimiter, authLimiter];
router.post('/register', registerLimiter, kybUpload, asyncHandler(register));
router.post('/login', ...signInLimits, asyncHandler(login));
router.post('/admin-login', ...signInLimits, asyncHandler(adminLogin));
router.post('/google', ...signInLimits, asyncHandler(googleSignIn));
router.post('/register-user', registerLimiter, asyncHandler(registerUser));
router.post('/forgot-password', forgotPasswordLimiter, asyncHandler(forgotPassword));
router.post('/reset-password', resetPasswordLimiter, asyncHandler(resetPassword));
// New admins set their own password from the link a teammate sent them.
router.get('/admin-invite/:token', ...signInLimits, asyncHandler(verifyAdminInvite));
router.post('/admin-activate', ...signInLimits, asyncHandler(activateAdmin));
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
