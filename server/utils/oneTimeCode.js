const crypto = require('crypto');
const bcrypt = require('bcryptjs');

// Emailed 6-digit codes (password reset and password change).
// Five minutes leaves time for a slow email to arrive and be typed in, while
// staying well inside the 10-minute ceiling NIST SP 800-63B sets for codes
// sent to a user. Five wrong tries use the code up.
const CODE_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

function secret() {
  const key = process.env.AUTH_LOG_HMAC_SECRET || process.env.JWT_SECRET;
  if (!key) throw new Error('JWT_SECRET must be set to issue verification codes.');
  return key;
}

function newCode() {
  return String(crypto.randomInt(100000, 1000000));
}

// An HMAC keyed with a server secret is instant to compute (bcrypt at cost 12
// took about a second on Render's free CPU) and, because the key never leaves
// the server, a copy of the database alone cannot be used to guess the code.
function hashCode(userId, code) {
  return `hmac1$${crypto.createHmac('sha256', secret()).update(`one-time-code:${userId}:${code}`).digest('hex')}`;
}

async function codeMatches(userId, code, stored) {
  if (typeof stored !== 'string' || !stored || typeof code !== 'string') return false;
  // Codes issued before this change were bcrypt hashes; they still work until they expire.
  if (stored.startsWith('$2')) return bcrypt.compare(code, stored);
  const expected = Buffer.from(hashCode(userId, code));
  const actual = Buffer.from(stored);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

module.exports = { CODE_TTL_MS, RESEND_COOLDOWN_MS, MAX_ATTEMPTS, newCode, hashCode, codeMatches };
