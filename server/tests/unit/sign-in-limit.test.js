// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
// Sign-in limit (5 failed tries per email on a network) and the "tries left" note.
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..', '..');
const audit = require.resolve(path.join(root, 'utils/authAudit'));
require.cache[audit] = { id: audit, filename: audit, loaded: true, exports: { recordAuthEvent: async () => {}, hashIdentifier: (v) => String(v) } };
delete process.env.AUTH_RATE_LIMIT;
const User = require(path.join(root, 'models/User'));
User.findOne = () => ({ select: async () => null });
const express = require('express');
const { authLimiter, authNetworkLimiter } = require(path.join(root, 'middleware/rateLimiters'));
const { login } = require(path.join(root, 'controllers/authController'));
const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.post('/login', authNetworkLimiter, authLimiter, (req, res, next) => login(req, res).catch(next));
app.post('/ok', authNetworkLimiter, authLimiter, (req, res) => res.json({ ok: true }));
app.use((err, req, res, _next) => res.status(err.statusCode || 500).json({ code: err.code, message: err.message }));
const server = app.listen(0, async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, email, ip = '203.0.113.5') => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ email, password: 'wrong-password' }) }).then(async r => ({ status: r.status, body: await r.json() }));
  try {
    const msgs = [];
    for (let i = 0; i < 5; i += 1) { const r = await post('/login', 'a@test.invalid'); assert.equal(r.status, 401); msgs.push(r.body.message); }
    console.log(msgs.join('\n'));
    assert.match(msgs[0], /4 tries left before a 15-minute wait/);
    assert.match(msgs[3], /1 try left/);
    assert.match(msgs[4], /last try/);
    const sixth = await post('/login', 'a@test.invalid');
    console.log('ok  each failed try says how many tries are left (5 tries)');
    assert.equal(sixth.status, 429); assert.equal(sixth.body.code, 'AUTH_RATE_LIMITED');
    assert.match(sixth.body.message, /\(5\).*15 minutes/);
    console.log('ok  the 6th try is blocked for 15 minutes');
    const other = await post('/login', 'b@test.invalid');
    assert.equal(other.status, 401, 'another email on the same Wi-Fi is not locked');
    const elsewhere = await post('/login', 'a@test.invalid', '198.51.100.77');
    assert.equal(elsewhere.status, 401, 'a different network is counted separately');
    console.log('ok  other emails on the same Wi-Fi and other networks are not locked');
    for (let i = 0; i < 8; i += 1) assert.equal((await post('/ok', 'c@test.invalid')).status, 200, 'successful sign-ins are not counted');
    console.log('ok  successful sign-ins are not counted');
    console.log('signin tests passed');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { server.close(); }
});
