const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { recordAuthEvent } = require('../utils/authAudit');

const WINDOW_MS = 15 * 60 * 1000;

function emailOf(req) {
  return typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : '';
}

function makeLimiter({ limit, code, message, keyGenerator, skipSuccessfulRequests = false }) {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests,
    ...(keyGenerator ? { keyGenerator } : {}),
    async handler(req, res) {
      if (code === 'AUTH_RATE_LIMITED') await recordAuthEvent(req, 'rate_limited', { email: emailOf(req) || undefined });
      res.status(429).json({ success: false, code, message });
    },
  });
}

// Sign-in limits: 5 failed attempts per email (on the same network) within 15
// minutes, then that email waits 15 minutes. Counting network and email together
// means one person mistyping a password does not lock out everyone on the same
// Wi-Fi. Successful sign-ins are not counted, and signing in on more devices is fine.
const AUTH_ATTEMPTS = Number(process.env.AUTH_RATE_LIMIT) || 5;
const authLimiter = makeLimiter({
  limit: AUTH_ATTEMPTS,
  code: 'AUTH_RATE_LIMITED',
  message: `Too many failed sign-in attempts (${AUTH_ATTEMPTS}) for this email. Try again in 15 minutes.`,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip || '')}|${emailOf(req)}`,
});

// A second, looser ceiling per network stops one device from trying many emails.
const authNetworkLimiter = makeLimiter({
  limit: Number(process.env.AUTH_NETWORK_RATE_LIMIT) || 60,
  code: 'AUTH_RATE_LIMITED',
  message: 'Too many failed sign-in attempts from this network. Try again in 15 minutes.',
  skipSuccessfulRequests: true,
});

// New accounts are counted per network whether or not they succeed, so one
// device cannot create accounts in bulk. A class or venue can still sign up.
const registerLimiter = makeLimiter({
  limit: Number(process.env.REGISTER_RATE_LIMIT) || 20,
  code: 'AUTH_RATE_LIMITED',
  message: 'Too many new accounts from this network. Try again in 15 minutes.',
});

// Claims are counted per account when signed in, otherwise per network.
const claimLimiter = makeLimiter({
  limit: Number(process.env.CLAIM_RATE_LIMIT) || 5,
  code: 'CLAIM_RATE_LIMITED',
  message: 'Too many reservation attempts. Try again in 15 minutes.',
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${ipKeyGenerator(req.ip || '')}`),
});

module.exports = { authLimiter, authNetworkLimiter, registerLimiter, claimLimiter };
