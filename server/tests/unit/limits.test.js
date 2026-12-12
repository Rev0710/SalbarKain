// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
// Rate limiting, admin sign-in, and the per-buyer quantity, against the real
// controllers and limiters with the database stubbed out.
const assert = require('node:assert/strict');
const S = require('path').resolve(__dirname, '..', '..');

process.env.ALLOW_GUEST_RESERVATIONS = 'true';
const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const User = require(S + '/models/User');
const Batch = require(S + '/models/Batch');
const Claim = require(S + '/models/Claim');
const AuthLog = require(S + '/models/AuthLog');
AuthLog.create = async () => ({}); AuthLog.prototype.save = async function () { return this; };
const auth = require(S + '/controllers/authController');
const claims = require(S + '/controllers/claimController');
const { authLimiter, authNetworkLimiter, claimLimiter, registerLimiter } = require(S + '/middleware/rateLimiters');

const call = async (fn, req) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } }; try { await fn({ ip: '1.2.3.4', get: () => '', headers: {}, ...req }, res); return res; } catch (e) { return { code: e.statusCode || e.status || 500, body: { code: e.code, msg: e.message } }; } };

async function http(app, path, body, ip) {
  const server = app.listen(0); await new Promise(r => server.once('listening', r));
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  } finally { server.close(); }
}

(async () => {
  // ---------- sign-in limits ----------
  const app = express(); app.set('trust proxy', 1); app.use(express.json());
  // Stand-in login: password "right" succeeds, anything else fails.
  app.post('/login', authNetworkLimiter, authLimiter, (req, res) => res.status(req.body.password === 'right' ? 200 : 401).json({ ok: req.body.password === 'right' }));
  app.post('/claim', (req, _res, next) => { if (req.body.user) req.user = { id: req.body.user }; next(); }, claimLimiter, (_req, res) => res.status(400).json({}));
  app.post('/register', registerLimiter, (_req, res) => res.status(201).json({}));
  const wifi = '203.0.113.10';
  for (let i = 0; i < 5; i += 1) assert.equal((await http(app, '/login', { email: 'ana@test.invalid', password: 'wrong' }, wifi)).status, 401);
  const locked = await http(app, '/login', { email: 'ana@test.invalid', password: 'wrong' }, wifi);
  assert.equal(locked.status, 429); assert.equal(locked.body.code, 'AUTH_RATE_LIMITED');
  console.log('ok  5 wrong passwords lock that email on that network (6th = 429)');
  for (const name of ['ben', 'cara', 'dan', 'eli', 'faye']) assert.equal((await http(app, '/login', { email: `${name}@test.invalid`, password: 'right' }, wifi)).status, 200);
  console.log('ok  other people on the same Wi-Fi still sign in');
  for (let i = 0; i < 25; i += 1) assert.equal((await http(app, '/login', { email: 'gina@test.invalid', password: 'right' }, wifi)).status, 200);
  console.log('ok  successful sign-ins are not counted (25 in a row)');
  assert.equal((await http(app, '/login', { email: 'ANA@test.invalid ', password: 'right' }, wifi)).status, 429);
  console.log('ok  email key ignores case and spaces');
  assert.equal((await http(app, '/login', { email: 'ana@test.invalid', password: 'right' }, '198.51.100.20')).status, 200);
  console.log('ok  the lock is per network+email, not global');
  let last;
  for (let i = 0; i < 60; i += 1) last = await http(app, '/login', { email: `spray${i}@test.invalid`, password: 'wrong' }, '198.51.100.30');
  assert.equal(last.status, 401);
  last = await http(app, '/login', { email: 'spray-last@test.invalid', password: 'wrong' }, '198.51.100.30');
  assert.equal(last.status, 429); console.log('ok  60 failed attempts across many emails from one network are capped');
  for (let i = 0; i < 20; i += 1) assert.equal((await http(app, '/register', {}, '198.51.100.40')).status, 201);
  assert.equal((await http(app, '/register', {}, '198.51.100.40')).status, 429); console.log('ok  sign-ups are capped at 20 per network');

  for (let i = 0; i < 5; i += 1) assert.equal((await http(app, '/claim', { user: 'u1' }, wifi)).status, 400);
  assert.equal((await http(app, '/claim', { user: 'u1' }, wifi)).status, 429);
  assert.equal((await http(app, '/claim', { user: 'u2' }, wifi)).status, 400);
  console.log('ok  reservation attempts are counted per account when signed in');

  // ---------- admin sign-in ----------
  const hash = await bcrypt.hash('Admin-Pass-1', 10);
  const adminRow = { _id: new mongoose.Types.ObjectId(), role: 'admin', name: 'Ops', email: 'ops@test.invalid', passwordHash: hash, verificationStatus: 'verified', verified: true, assignedMunicipality: 'ALL' };
  let rows = [adminRow]; User.updateOne = async () => ({ modifiedCount: 1 });
  User.findOne = (f) => ({ select: async () => rows.find(r => r.email === f.email && (!f.role || f.role === r.role)) || null });
  let r = await call(auth.login, { body: { email: 'ops@test.invalid', password: 'Admin-Pass-1' } });
  assert.equal(r.code, 403); assert.equal(r.body.code, 'ADMIN_SIGN_IN_REQUIRED'); console.log('ok  regular sign-in refuses admin accounts');
  r = await call(auth.adminLogin, { body: { email: 'ops@test.invalid', password: 'Admin-Pass-1', adminCode: 'SALBARKAIN_2026' } });
  assert.equal(r.code, 200); assert.ok(r.body.data.token); assert.equal(r.body.data.user.role, 'admin'); console.log('ok  admin signs in with password + SALBARKAIN_2026');
  r = await call(auth.adminLogin, { body: { email: ' OPS@test.invalid', password: 'Admin-Pass-1', adminCode: ' SALBARKAIN_2026 ' } });
  assert.equal(r.code, 200); console.log('ok  email case and code spaces are tolerated');
  for (const [label, body] of [['wrong code', { password: 'Admin-Pass-1', adminCode: 'SALBARKAIN_2025' }], ['lower-case code', { password: 'Admin-Pass-1', adminCode: 'salbarkain_2026' }], ['empty code', { password: 'Admin-Pass-1', adminCode: '' }], ['wrong password', { password: 'nope', adminCode: 'SALBARKAIN_2026' }]]) {
    r = await call(auth.adminLogin, { body: { email: 'ops@test.invalid', ...body } });
    assert.equal(r.code, 401, label); assert.equal(r.body.code, 'INVALID_ADMIN_CREDENTIALS'); assert.match(r.body.msg, /Email, password or admin code/);
  }
  console.log('ok  wrong code / password get the same vague 401');
  rows = [{ ...adminRow, role: 'merchant', email: 'shop@test.invalid' }];
  r = await call(auth.adminLogin, { body: { email: 'shop@test.invalid', password: 'Admin-Pass-1', adminCode: 'SALBARKAIN_2026' } });
  assert.equal(r.code, 401); console.log('ok  a store account cannot use the admin page even with the code');
  rows = [{ ...adminRow, verificationStatus: 'suspended' }];
  r = await call(auth.adminLogin, { body: { email: 'ops@test.invalid', password: 'Admin-Pass-1', adminCode: 'SALBARKAIN_2026' } });
  assert.equal(r.code, 403); assert.equal(r.body.code, 'ADMIN_ACCESS_REVOKED'); console.log('ok  a revoked admin is refused');
  rows = [adminRow];
  process.env.ADMIN_ACCESS_CODE = 'NEW-CODE-9';
  assert.equal((await call(auth.adminLogin, { body: { email: 'ops@test.invalid', password: 'Admin-Pass-1', adminCode: 'SALBARKAIN_2026' } })).code, 401);
  assert.equal((await call(auth.adminLogin, { body: { email: 'ops@test.invalid', password: 'Admin-Pass-1', adminCode: 'NEW-CODE-9' } })).code, 200);
  delete process.env.ADMIN_ACCESS_CODE; console.log('ok  ADMIN_ACCESS_CODE on the server replaces the default');
  r = await call(auth.adminLogin, { body: { email: 'ops@test.invalid', password: 'Admin-Pass-1' } });
  assert.equal(r.code, 400); console.log('ok  a missing code is a 400');

  // ---------- per-buyer quantity and network cap ----------
  const merchantId = new mongoose.Types.ObjectId();
  const chain = (v) => { const c = { session: () => c, select: () => c, lean: async () => v, then: (a, b) => Promise.resolve(v).then(a, b) }; return c; };
  let batchDoc; let pendingOnNetwork = 0; let networkChecked = false; let held = 0;
  mongoose.startSession = async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {}, abortTransaction: async () => {} });
  Claim.exists = async () => null;
  Claim.findOne = () => chain(null);
  Claim.find = () => chain([]);
  Claim.countDocuments = () => { networkChecked = true; return chain(pendingOnNetwork); };
  Claim.aggregate = () => chain(held ? [{ qty: held }] : []);
  Batch.findById = () => chain(batchDoc);
  User.findOne = () => chain({ _id: merchantId, phone: '09170000000', paymentSettings: {} });
  User.findOneAndUpdate = () => chain({ _id: 'ngo' });
  Batch.findOneAndUpdate = async () => { const e = new Error('passed'); e.code = 'PASSED_CHECKS'; e.statusCode = 299; throw e; };
  const mk = (over = {}) => ({ _id: new mongoose.Types.ObjectId(), itemName: 'Pandesal', merchantId, quantity: 30, isDonationOnly: false, price: 10, status: 'active', expiresAt: new Date(Date.now() + 3600e3), safeUntil: new Date(Date.now() + 7200e3), ...over });
  const claimReq = (qty, user) => ({ ip: '203.0.113.10', user, body: { batchId: String(batchDoc._id), qty, buyerName: 'Lia Buyer', phone: '09181234567', deviceToken: 'device-token-123456789', safetyAcknowledged: true } });

  batchDoc = mk({ maxPerBuyer: 15 });
  r = await call(claims.createClaim, claimReq(15)); assert.equal(r.body.code, 'PASSED_CHECKS', JSON.stringify(r.body)); console.log('ok  store limit 15: buyer can reserve 15');
  r = await call(claims.createClaim, claimReq(16)); assert.equal(r.code, 400); assert.equal(r.body.code, 'QUANTITY_LIMIT_EXCEEDED'); assert.match(r.body.msg, /up to 15 packs/); console.log('ok  16 is refused with "up to 15 packs per buyer"');
  batchDoc = mk({ maxPerBuyer: undefined });
  assert.equal((await call(claims.createClaim, claimReq(5))).body.code, 'PASSED_CHECKS');
  assert.equal((await call(claims.createClaim, claimReq(6))).body.code, 'QUANTITY_LIMIT_EXCEEDED'); console.log('ok  older listings keep the 5-pack default');
  batchDoc = mk({ maxPerBuyer: 1 });
  r = await call(claims.createClaim, claimReq(2)); assert.match(r.body.msg, /up to 1 pack per/); console.log('ok  singular wording for a limit of 1');
  batchDoc = mk({ maxPerBuyer: 3 });
  r = await call(claims.createClaim, claimReq(20, { id: String(new mongoose.Types.ObjectId()), role: 'ngo', verificationStatus: 'verified' })); assert.equal(r.body.code, 'PASSED_CHECKS'); console.log('ok  verified NGOs are not bound by the per-buyer limit');
  batchDoc = mk({ quantity: 20, maxPerBuyer: 15 }); held = 0;
  assert.equal((await call(claims.createClaim, claimReq(15))).body.code, 'PASSED_CHECKS'); console.log('ok  hold cap allows the full store limit (15 of 20)');
  held = 10; assert.equal((await call(claims.createClaim, claimReq(6))).body.code, 'GUEST_HOLD_LIMIT'); held = 0; console.log('ok  per-batch hold cap still applies');

  batchDoc = mk({ maxPerBuyer: 5 }); pendingOnNetwork = 2;
  networkChecked = false; r = await call(claims.createClaim, claimReq(1)); assert.equal(r.body.code, 'NETWORK_HOLD_LIMIT'); assert.ok(networkChecked); console.log('ok  guests: 3rd pending pass on one network is refused');
  networkChecked = false; r = await call(claims.createClaim, claimReq(1, { id: String(new mongoose.Types.ObjectId()), role: 'user' })); assert.equal(r.body.code, 'PASSED_CHECKS'); assert.equal(networkChecked, false); console.log('ok  signed-in residents on shared Wi-Fi are not capped by the network');
  console.log('ALL LIMIT/ADMIN/QTY CHECKS PASSED');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
