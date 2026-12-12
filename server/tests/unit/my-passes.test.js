// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
// Open pickup passes for an account, on any device.
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..', '..');
const mongoose = require('mongoose');
const Claim = require(path.join(root, 'models/Claim'));
const expiryPath = require.resolve(path.join(root, 'utils/claimExpiry'));
const expired = [];
require.cache[expiryPath] = { id: expiryPath, filename: expiryPath, loaded: true, exports: { expireClaimAndRestore: async (id) => { expired.push(String(id)); } } };
const { listMyActiveClaims } = require(path.join(root, 'controllers/claimController'));
const userId = new mongoose.Types.ObjectId().toString();
const storeId = new mongoose.Types.ObjectId();
const batchId = new mongoose.Types.ObjectId();
const queries = [];
Claim.find = (filter) => {
  queries.push(filter);
  if (filter.pickupDeadline.$lte) return { select: () => ({ lean: async () => [{ _id: 'old1' }] }) };
  const rows = [{ _id: new mongoose.Types.ObjectId(), qrToken: 'ABC123', batchId: { _id: batchId, itemName: 'Ube ensaymada', isMagicBayong: false }, merchantId: { _id: storeId, storeName: 'Panaderia', address: 'Molo', contactNumber: '0917', pickupInstructions: 'Side door', storefrontPhotoUrl: 'x.jpg', location: { coordinates: [122.5, 10.7] }, paymentSettings: { payOnline: true, qrUrl: 'q.png', accountName: 'Lola', accountNumber: '0917', provider: 'GCash', payAtStore: true } }, qty: 2, quantity: 2, priceAtClaim: 20, totalPrice: 40, paymentMethod: 'online', paymentStatus: 'awaiting_proof', pickupDeadline: new Date(Date.now() + 600000), status: 'pending' }];
  const chain = { select: () => chain, populate: () => chain, sort: () => chain, limit: (n) => { chain.n = n; return chain; }, lean: async () => rows };
  return chain;
};
(async () => {
  const out = {};
  const res = { set() { return res; }, json(b) { out.body = b; return res; } };
  await listMyActiveClaims({ user: { id: userId, role: 'user' } }, res);
  const pass = out.body.data.passes[0];
  assert.deepEqual(expired, ['old1'], 'overdue passes are expired first');
  assert.equal(String(queries[1].claimantUserId), userId); assert.equal(queries[1].isNgoClaim, false); assert.equal(queries[1].status, 'pending');
  assert.equal(pass.qrToken, 'ABC123'); assert.equal(pass.quantity, 2); assert.equal(pass.storeName, 'Panaderia');
  assert.deepEqual(pass.coordinates, [122.5, 10.7]);
  assert.equal(pass.payment.qrUrl, 'q.png', 'an unpaid online pass carries the store QR, as on the first device');
  assert.equal(pass.batch.merchantId.paymentSettings, undefined, 'raw payment settings are not sent');
  assert.equal(pass.batch.itemName, 'Ube ensaymada');
  console.log('ok  a buyer gets their open pass on any device, with the store QR but not raw payment settings');
  queries.length = 0;
  await listMyActiveClaims({ user: { id: userId, role: 'ngo' } }, res);
  assert.equal(queries[1].isNgoClaim, true, 'NGO accounts get their NGO passes');
  console.log('ok  NGO accounts get their NGO passes');
  console.log('mine tests passed');
})().catch((e) => { console.error(e); process.exitCode = 1; });
