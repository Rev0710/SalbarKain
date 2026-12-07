const express = require('express');
const asyncHandler = require('../middleware/asyncHandler');
const { optionalAuth } = require('../middleware/auth');
const { rateLimit } = require('express-rate-limit');
const { myImpact } = require('../controllers/impactController');

// The admin impact export and heatmap live under /api/admin (adminController).
const router = express.Router();
router.post('/mine', rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false }), optionalAuth, asyncHandler(myImpact));
module.exports = router;
