// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
const assert = require('node:assert/strict');
const path = require('path').resolve(__dirname, '..', '..');
const Batch = require(path + '/models/Batch');
const Claim = require(path + '/models/Claim');
const User = require(path + '/models/User');
const { removeBatch } = require(path + '/controllers/batchController');
const mongoose = require('mongoose');

const owner = new mongoose.Types.ObjectId(); const id = new mongoose.Types.ObjectId();
let store; const calls = [];
function reset(status) { store = { _id: id, merchantId: owner, status }; calls.length = 0; }
Batch.findOneAndUpdate = (filter, update) => {
  const ok = String(filter._id) === String(store._id) && String(filter.merchantId) === String(store.merchantId) && filter.status.$in.includes(store.status);
  if (ok) Object.assign(store, update.$set);
  return { select: async () => ok ? { ...store } : null };
};
Batch.exists = async (f) => String(f._id) === String(store._id) && String(f.merchantId) === String(store.merchantId) ? { _id: id } : null;
Claim.countDocuments = async () => 2;
Claim.aggregate = async () => [{ _id: new mongoose.Types.ObjectId(), count: 1 }];
Claim.updateMany = async (f, u) => { calls.push(['recall', u.$set.status]); };
User.updateOne = async () => { calls.push(['ngoCount']); };

const run = async (userId, batchId = String(id)) => {
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  try { await removeBatch({ params: { id: batchId }, user: { id: String(userId) } }, res); return res; }
  catch (e) { return { code: e.statusCode || e.status, body: { code: e.code } }; }
};
(async () => {
  reset('active'); let r = await run(owner);
  assert.equal(r.code, 200); assert.equal(r.body.data.batch.status, 'withdrawn'); assert.equal(r.body.data.cancelledPasses, 2);
  assert.deepEqual(calls, [['recall', 'recalled'], ['ngoCount']]); assert.equal(store.reservedForNgoId, null); assert.ok(store.withdrawnAt instanceof Date);
  console.log('ok  owner removes active batch, passes recalled');
  reset('sold_out'); r = await run(owner); assert.equal(r.code, 200); console.log('ok  sold-out batch can be removed');
  reset('active'); r = await run(new mongoose.Types.ObjectId()); assert.equal(r.code, 404); assert.equal(store.status, 'active'); console.log('ok  other store gets 404, batch untouched');
  reset('expired'); r = await run(owner); assert.equal(r.code, 409); assert.equal(r.body.code, 'BATCH_NOT_REMOVABLE'); console.log('ok  expired -> 409');
  reset('flagged'); r = await run(owner); assert.equal(r.code, 409); console.log('ok  under review -> 409');
  reset('active'); r = await run(owner, 'not-an-id'); assert.equal(r.code, 404); console.log('ok  bad id -> 404');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
