const express = require('express');
const { rateLimit } = require('express-rate-limit');
const asyncHandler = require('../middleware/asyncHandler');
const { imageUpload } = require('../middleware/upload');
const { authenticate, authorizeRoles } = require('../middleware/auth');
const { getNgoProfile, updateNgoProfile } = require('../controllers/ngoController');

const router = express.Router();
const profileLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, code: 'PROFILE_RATE_LIMITED', message: 'Too many profile changes. Try again in 15 minutes.' } });

// NGO organization profile (details, map pin, photo).
router.get('/profile', authenticate, authorizeRoles('ngo'), asyncHandler(getNgoProfile));
router.patch('/profile', profileLimiter, authenticate, authorizeRoles('ngo'), imageUpload.single('photo'), asyncHandler(updateNgoProfile));

module.exports = router;
