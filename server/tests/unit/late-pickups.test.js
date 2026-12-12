// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
// Late pickups: buyer +15 once, store up to 4×, paid grace once, caps at cutoff/safe/closing, reminders.
const assert = require('node:assert/strict');
const S = require('path').resolve(__dirname, '..', '..');
const mongoose = require('mongoose');
mongoose.set('bufferCommands', false);
const Claim = require(S + '/models/Claim');
const Batch = require(S + '/models/Batch');
const User = require(S + '/models/User');
const Notification = require(S + '/models/Notification');
const oid = () => new mongoose.Types.ObjectId();
const MIN = 60e3;
const now = new Date('2026-12-11T11:00:00Z'); // 7:00 PM Manila
let claim, batch, store, notes = [];
const chain = (v) => { const o = { select() { return o; }, populate() { return o; }, limit() { return o; }, sort() { return o; }, lean: async () => v, then: (r, j) => Promise.resolve(v).then(r, j) }; return o; };
Batch.findById = () => chain(batch);
User.findById = () => chain(store);
const matches = (row, f) => Object.entries(f).every(([k, v]) => {
  if (k === '$or') return v.some((g) => matches(row, g));
  if (k === '_id') return String(row._id) === String(v);
  if (v === null) return row[k] == null;
  if (v instanceof Date) return row[k] && new Date(row[k]).getTime() === v.getTime();
  if (v && typeof v === 'object' && '$lt' in v) return row[k] != null && row[k] < v.$lt;
  return row[k] === v;
});
Claim.findOneAndUpdate = (f, u) => chain(matches(claim, f) ? (Object.assign(claim, u.$set), Object.entries(u.$inc || {}).forEach(([k, n]) => { claim[k] = (claim[k] || 0) + n; }), { ...claim }) : null);
Claim.updateOne = async (f, u) => { if (!matches(claim, f)) return { modifiedCount: 0 }; Object.assign(claim, u.$set); return { modifiedCount: 1 }; };
Claim.find = () => chain([claim]);
Notification.create = async (doc) => { const row = { _id: oid(), ...doc }; notes.push(row); return row; };
Notification.countDocuments = async () => 0;
const { extendPickup, extensionInfo, plannedDeadline } = require(S + '/utils/pickupExtension');
const { sendPickupReminders } = require(S + '/utils/pickupReminders');
const ok = (m) => console.log('ok ', m);
function reset(deadlineMin = 10) {
  claim = { _id: oid(), status: 'pending', pickupDeadline: new Date(now.getTime() + deadlineMin * MIN), batchId: { _id: oid(), itemName: 'pandesal' }, merchantId: { _id: oid(), storeName: 'JD' }, claimantUserId: oid(), paymentStatus: 'not_required', buyerExtendedAt: null, autoExtendedAt: null, storeExtensions: 0, reminder15At: null, reminder5At: null, createdAt: new Date(now.getTime() - 60 * MIN) };
  batch = { expiresAt: new Date(now.getTime() + 120 * MIN), safeUntil: new Date(now.getTime() + 180 * MIN) };
  store = { defaultOpeningTime: '06:00', defaultClosingTime: '22:00' };
  notes = [];
}
(async () => {
  reset();
  let r = await extendPickup(claim, 'buyer', now);
  assert.ok(r.ok); assert.equal(new Date(claim.pickupDeadline).getTime(), now.getTime() + 25 * MIN); ok('buyer gets 15 more minutes');
  r = await extendPickup({ ...claim }, 'buyer', now); assert.equal(r.ok, false); ok('buyer can extend only once');
  assert.equal(extensionInfo(claim, now).canExtend, false); ok('the pass stops offering "Need more time" after one use');

  reset(); batch.expiresAt = new Date(now.getTime() + 18 * MIN);
  r = await extendPickup(claim, 'buyer', now); assert.ok(r.ok); assert.ok(r.capped); assert.equal(new Date(claim.pickupDeadline).getTime(), now.getTime() + 18 * MIN); ok('never past the listing’s pickup cutoff');
  reset(); batch.safeUntil = new Date(now.getTime() + 12 * MIN);
  r = await extendPickup(claim, 'buyer', now); assert.equal(new Date(claim.pickupDeadline).getTime(), now.getTime() + 12 * MIN); ok('never past the safe-to-eat time');
  reset(); store.defaultClosingTime = '19:15';
  r = await extendPickup(claim, 'buyer', now); assert.equal(new Date(claim.pickupDeadline).getTime(), now.getTime() + 15 * MIN); assert.match(r.limit.reason, /closing/); ok('never past the store’s closing time');
  reset(); batch.expiresAt = new Date(now.getTime() + 10 * MIN + 20e3);
  r = await extendPickup(claim, 'buyer', now); assert.equal(r.ok, false); assert.equal(r.reason, 'no_time'); ok('less than a minute to give: refused, deadline unchanged');

  reset(); for (let i = 0; i < 4; i += 1) { r = await extendPickup({ ...claim }, 'store', now); assert.ok(r.ok, `store #${i + 1}`); }
  r = await extendPickup({ ...claim }, 'store', now); assert.equal(r.ok, false); assert.equal(claim.storeExtensions, 4); ok('store can give 15 minutes up to 4 times (one hour)');
  reset(); delete claim.storeExtensions; r = await extendPickup(claim, 'store', now); assert.ok(r.ok); ok('older orders without a count can still get store time');

  reset(0); claim.paymentStatus = 'payment_confirmed';
  r = await extendPickup(claim, 'auto', now); assert.ok(r.ok); r = await extendPickup({ ...claim }, 'auto', now); assert.equal(r.ok, false); ok('paid orders get one automatic grace period');
  reset(); claim.paymentStatus = 'awaiting_proof'; assert.equal(extensionInfo(claim, now).canExtend, false); ok('no extension before the buyer pays');

  reset(12); claim.reminder15At = null;
  let sent = await sendPickupReminders(now); assert.equal(sent, 1); assert.equal(notes[0].type, 'pickup_reminder'); assert.match(notes[0].title, /12 min/); ok('15-minute reminder sent with actions');
  sent = await sendPickupReminders(now); assert.equal(sent, 0); ok('the same reminder is never sent twice');
  reset(4); sent = await sendPickupReminders(now); assert.equal(sent, 1); assert.match(notes[0].title, /4 min/); assert.ok(claim.reminder15At); ok('5-minute reminder; the 15-minute one is skipped');
  reset(12); claim.createdAt = new Date(now.getTime() - 2 * MIN); sent = await sendPickupReminders(now); assert.equal(sent, 0); ok('no 15-minute reminder for a reservation made moments ago');
  console.log('\nlate pickup tests passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
