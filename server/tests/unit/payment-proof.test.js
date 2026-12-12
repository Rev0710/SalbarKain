// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
const assert = require('node:assert/strict');
const S = require('path').resolve(__dirname, '..', '..');
const up = require(S + '/utils/uploadImage');
up.uploadPrivateImage = async () => ({ publicId: 'salbarkain/payment-proofs/r1', format: 'jpg' });
const expiry = require(S + '/utils/claimExpiry'); let expiredIds = []; expiry.expireClaimAndRestore = async (id) => { expiredIds.push(String(id)); return true; };
const Claim = require(S + '/models/Claim'); const User = require(S + '/models/User');
const mongoose = require('mongoose');
const c = require(S + '/controllers/claimController');
const id = new mongoose.Types.ObjectId(); const merchantId = new mongoose.Types.ObjectId();
let row, storeAccepts = true;
const DEVICE = 'device-token-abcdef123456';
function fresh(over = {}) { row = { _id: id, qrToken: 'AB23CD', deviceToken: DEVICE, status: 'pending', paymentMethod: 'online', paymentStatus: 'awaiting_proof', pickupDeadline: new Date(Date.now() + 10 * 60000), fullPickupDeadline: new Date(Date.now() + 40 * 60000), merchantId, ...over }; }
const matches = (f) => f.qrToken === row.qrToken && (f.deviceToken ? f.deviceToken === row.deviceToken : f.$or ? f.$or.some(o => o.deviceToken === row.deviceToken) : true);
Claim.findOne = (f) => { const q = { select() { return q; }, lean: async () => (matches(f) ? { ...row } : null) }; return q; };
Claim.findOneAndUpdate = (f, u) => { const ok = String(f._id) === String(row._id) && row.status === f.status && (f.paymentStatus?.$in ? f.paymentStatus.$in.includes(row.paymentStatus) : row.paymentStatus === f.paymentStatus) && row.pickupDeadline > f.pickupDeadline.$gt; if (ok) Object.assign(row, u.$set); const q = { select() { return q; }, lean: async () => (ok ? { ...row } : null) }; return q; };
User.findById = () => ({ select() { return this; }, lean: async () => ({ paymentSettings: { payAtStore: storeAccepts, payOnline: true, qrUrl: 'x', accountName: 'Store' } }) });
const call = async (fn, req) => { const res = { code: 200, body: null, status(x) { this.code = x; return this; }, json(b) { this.body = b; return this; }, set() { return this; } }; try { await fn({ params: { qrToken: 'ab23cd' }, ...req }, res); return res; } catch (e) { return { code: e.statusCode || 500, body: { code: e.code, msg: e.message } }; } };
const file = { buffer: Buffer.from('x'), mimetype: 'image/jpeg' };
(async () => {
  fresh(); let r = await call(c.submitPaymentProof, { body: { deviceToken: DEVICE } });
  assert.equal(r.body.code, 'PAYMENT_PROOF_REQUIRED'); console.log('ok  proof upload needs a file');
  fresh(); r = await call(c.submitPaymentProof, { body: { deviceToken: 'someone-elses-device-123' }, file });
  assert.equal(r.code, 404); console.log('ok  another device cannot upload proof for this pass');
  fresh(); r = await call(c.submitPaymentProof, { body: { deviceToken: DEVICE, reference: '<script>' }, file });
  assert.equal(r.body.code, 'INVALID_PAYMENT_REFERENCE'); console.log('ok  reference number is validated');
  fresh(); r = await call(c.submitPaymentProof, { body: { deviceToken: DEVICE, reference: '1029 384 756' }, file });
  assert.equal(r.code, 200, JSON.stringify(r.body)); assert.equal(row.paymentStatus, 'proof_submitted'); assert.equal(row.paymentReference, '1029 384 756');
  assert.equal(row.paymentProof.publicId, 'salbarkain/payment-proofs/r1'); assert.equal(+row.pickupDeadline, +row.fullPickupDeadline);
  console.log('ok  proof upload: status proof_submitted, receipt stored privately, hold extended to full pickup window');
  r = await call(c.submitPaymentProof, { body: { deviceToken: DEVICE }, file }); assert.equal(r.body.code, 'PAYMENT_ALREADY_SETTLED'); console.log('ok  second upload refused');
  fresh({ pickupDeadline: new Date(Date.now() - 1000) }); expiredIds = [];
  r = await call(c.submitPaymentProof, { body: { deviceToken: DEVICE }, file });
  assert.equal(r.body.code, 'PAYMENT_WINDOW_ENDED'); assert.deepEqual(expiredIds, [String(id)]); console.log('ok  late proof: reservation expires and the food goes back on sale');
  fresh(); storeAccepts = false; r = await call(c.payAtStoreInstead, { body: { deviceToken: DEVICE } });
  assert.equal(r.body.code, 'PAYMENT_METHOD_UNAVAILABLE'); console.log('ok  cannot switch to pay-at-store if the store is online-only');
  fresh(); storeAccepts = true; r = await call(c.payAtStoreInstead, { body: { deviceToken: DEVICE } });
  assert.equal(r.code, 200); assert.equal(row.paymentMethod, 'store'); assert.equal(row.paymentStatus, 'not_required'); assert.equal(+row.pickupDeadline, +row.fullPickupDeadline);
  console.log('ok  switch to pay at store: pickup code unlocked, full pickup window');
  // store cannot hand over while proof is missing
  fresh(); const doc = { ...row, merchantId, toString() {} };
  Claim.findOne = () => ({ select: async () => ({ ...row, merchantId: { toString: () => String(merchantId) } }) });
  r = await call(c.verifyClaim, { user: { id: String(merchantId), verified: true, verificationStatus: 'verified' }, ip: '1.1.1.1' });
  assert.equal(r.body.code, 'PAYMENT_PROOF_REQUIRED'); console.log('ok  store cannot complete the pickup before proof (pickup code alone is not enough)');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
