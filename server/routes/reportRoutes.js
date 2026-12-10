const express = require('express');
const { rateLimit } = require('express-rate-limit');
const asyncHandler = require('../middleware/asyncHandler');
const { imageUpload } = require('../middleware/upload');
const { authenticate, authorizeRoles } = require('../middleware/auth');
const { createSystemReport, listMyReports } = require('../controllers/reportController');

const router = express.Router();

// A store can send up to 5 problem reports an hour.
const systemReportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `system-report:${req.user.id}`,
  handler: (_req, res) => res.status(429).json({ success: false, code: 'REPORT_LIMIT_REACHED', message: 'You’ve sent several reports in the last hour. We’re reviewing them; try again later.' }),
});

router.post('/system', authenticate, authorizeRoles('merchant'), systemReportLimiter, imageUpload.single('screenshot'), asyncHandler(createSystemReport));
router.get('/mine', authenticate, authorizeRoles('merchant'), asyncHandler(listMyReports));

module.exports = router;
