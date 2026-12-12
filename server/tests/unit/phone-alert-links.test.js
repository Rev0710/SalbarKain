// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
// My reports linking, older-report catch-up, and self-made phone-alert keys.
const assert = require('node:assert/strict');
const S = require('path').resolve(__dirname, '..', '..');

delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
const mongoose = require('mongoose');
const User = require(S + '/models/User');
const Batch = require(S + '/models/Batch');
const Report = require(S + '/models/Report');
const Notification = require(S + '/models/Notification');
const AppSetting = require(S + '/models/AppSetting');
const reports = require(S + '/controllers/reportController');
const { backfillListingReports } = require(S + '/utils/reportBackfill');
const push = require(S + '/utils/push');
const { hashIdentifier } = require(S + '/utils/authAudit');
const id = () => new mongoose.Types.ObjectId();
const chain = (v) => { const c = { select: () => c, populate: () => c, sort: () => c, limit: () => c, lean: async () => v, then: (a, b) => Promise.resolve(v).then(a, b) }; return c; };
Notification.create = async (doc) => ({ ...doc, _id: id() });
const call = async (fn, req) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } }; try { await fn({ params: {}, query: {}, body: {}, ...req }, res); return res; } catch (e) { return { code: e.statusCode || 500, body: { code: e.code } }; } };

(async () => {
  // 1. Opening My reports with this device's token links its unowned reports to the account.
  const buyerId = id(); const device = 'device-token-abcdef123456';
  User.findById = () => chain({ _id: buyerId, name: 'Ana', role: 'user' });
  let linkCall = null; Report.updateMany = async (f, u) => { linkCall = [f, u]; return { modifiedCount: 2 }; };
  Report.find = () => chain([]);
  await call(reports.listMyReports, { user: { id: String(buyerId), role: 'user' }, query: { deviceToken: device } });
  assert.equal(linkCall[0].reporterDeviceHash, hashIdentifier(device)); assert.equal(linkCall[0].reporterId, null);
  assert.equal(String(linkCall[1].$set.reporterId), String(buyerId)); assert.equal(linkCall[1].$set.reporterRole, 'user');
  console.log('ok  My reports picks up reports sent from this device before signing in');
  linkCall = null;
  await call(reports.listMyReports, { user: { id: String(buyerId), role: 'user' }, query: { deviceToken: 'bad token!' } });
  assert.equal(linkCall, null, 'a malformed device token is ignored');
  assert.equal(await reports.linkDeviceReports({ id: String(id()), role: 'merchant' }, 'hash'), 0, 'stores never take over device reports');
  console.log('ok  bad tokens and store accounts are ignored');

  // 2. Older reports saved only on the listing join the queue; first-version ones get their device.
  const store = id(); const b1 = id(); const t = new Date('2026-12-10T10:00:00Z');
  Batch.find = () => chain([{ _id: b1, merchantId: store, itemName: 'Banana Cake', reportLogs: [
    { deviceToken: 'h-new', reasonType: 'general', note: 'Closed', reportedAt: t, isVerifiedClaimer: false, dismissed: false },
    { deviceToken: 'h-old', reasonType: 'spoilage', note: '', reportedAt: t, dismissed: true },
    { deviceToken: 'h-done', reasonType: 'general', reportedAt: t },
  ] }]);
  User.find = () => chain([{ _id: store, storeName: 'Kaye Bakeshop' }]);
  const known = new Set(['h-done']);
  Report.exists = async (f) => known.has(f.reporterDeviceHash);
  Report.findOne = (f) => chain(f.reason === 'spoilage' ? { _id: 'r-first-version' } : null);
  const created = []; Report.create = async (doc) => { created.push(doc); known.add(doc.reporterDeviceHash); return doc; };
  const updated = []; Report.updateOne = async (f, u) => { updated.push([f, u]); known.add(u.$set.reporterDeviceHash); return {}; };
  const out = await backfillListingReports({ now: new Date('2026-12-10T15:00:00Z') });
  assert.deepEqual(out, { created: 1, linked: 1 });
  assert.equal(created[0].storeName, 'Kaye Bakeshop'); assert.equal(created[0].status, 'open'); assert.equal(created[0].reporterDeviceHash, 'h-new'); assert.equal(created[0].createdAt, t);
  assert.equal(updated[0][0]._id, 'r-first-version'); assert.equal(updated[0][1].$set.reporterDeviceHash, 'h-old');
  const again = await backfillListingReports({ now: new Date('2026-12-10T15:00:00Z') });
  assert.deepEqual(again, { created: 0, linked: 0 }, 'running again adds nothing');
  console.log('ok  older listing reports join the queue once; running again adds nothing');

  // 3. Phone alerts: without env keys, the server makes a pair once and keeps it.
  let saved = null; let creates = 0;
  AppSetting.findOne = () => chain(saved);
  AppSetting.findOneAndUpdate = (f, u) => { creates += 1; saved = saved || { key: 'vapid', value: u.$setOnInsert.value }; return chain(saved); };
  assert.equal(push.publicKey(), null);
  const [a, bkeys] = await Promise.all([push.loadPushKeys(), push.loadPushKeys()]);
  assert.ok(a && a.publicKey && a.privateKey); assert.equal(a.publicKey, bkeys.publicKey); assert.equal(creates, 1, 'one pair even when asked twice at once');
  assert.equal(push.publicKey(), a.publicKey); assert.equal(push.pushConfigured(), true);
  console.log('ok  without env keys the server makes and keeps one key pair; alerts switch on');
  process.env.VAPID_PUBLIC_KEY = a.publicKey; process.env.VAPID_PRIVATE_KEY = a.privateKey;
  assert.equal((await push.loadPushKeys()).source, 'env');
  console.log('ok  keys in the environment still win');
  console.log('link tests passed');
})().catch((e) => { console.error(e); process.exitCode = 1; });
