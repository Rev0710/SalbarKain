// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
// Admin team, admin activation, phone alerts, new-listing alerts, live listing
// edits and store analytics, against the real controllers with the database stubbed.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const S = require('path').resolve(__dirname, '..', '..');

process.env.CLIENT_URL = 'https://salbarkain.example';
const mongoose = require('mongoose');
const webpush = require('web-push');
const User = require(S + '/models/User');
const Batch = require(S + '/models/Batch');
const Notification = require(S + '/models/Notification');
const PushSubscription = require(S + '/models/PushSubscription');
const AdminAuditLog = require(S + '/models/AdminAuditLog');
const AuthLog = require(S + '/models/AuthLog');
const audits = []; AdminAuditLog.create = async (d) => { audits.push(d); return d; };
AuthLog.create = async () => ({});
const team = require(S + '/controllers/adminTeamController');
const auth = require(S + '/controllers/authController');
const push = require(S + '/utils/push');
const pushCtl = require(S + '/controllers/pushController');
const alerts = require(S + '/utils/listingAlerts');
const batches = require(S + '/controllers/batchController');
const analytics = require(S + '/controllers/storeAnalyticsController');
const { notificationLink } = require(S + '/utils/notify');

const id = () => new mongoose.Types.ObjectId();
const call = async (fn, req) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } }; try { await fn({ ip: '1.2.3.4', get: () => 'test-agent', headers: {}, params: {}, query: {}, ...req }, res); return res; } catch (e) { return { code: e.statusCode || 500, body: { code: e.code, msg: e.message } }; } };
const chain = (v) => { const c = { select: () => c, populate: () => c, sort: () => c, limit: () => c, session: () => c, lean: async () => v, then: (a, b) => Promise.resolve(v).then(a, b) }; return c; };
const me = { id: String(id()), role: 'admin', name: 'Maria Admin', assignedMunicipality: 'ALL', verificationStatus: 'verified' };

(async () => {
  // ---------- admin team ----------
  let saved = null;
  User.prototype.save = async function () { saved = this; return this; };
  User.findOne = () => chain(null);
  let r = await call(team.inviteAdmin, { user: me, body: { name: '  Jose   Reyes ', email: 'Jose@Team.test ' } });
  assert.equal(r.code, 201, JSON.stringify(r.body));
  assert.match(r.body.data.inviteUrl, /^https:\/\/salbarkain\.example\/admin\/activate\?token=[a-f0-9]{64}$/);
  assert.equal(saved.role, 'admin'); assert.equal(saved.verificationStatus, 'pending'); assert.equal(saved.email, 'jose@team.test'); assert.equal(saved.name, 'Jose Reyes'); assert.equal(String(saved.invitedBy), me.id);
  const token = r.body.data.inviteUrl.split('token=')[1];
  assert.equal(saved.inviteTokenHash, crypto.createHash('sha256').update(token).digest('hex')); assert.ok(saved.inviteExpires > new Date(Date.now() + 47 * 3600e3));
  assert.equal(audits.at(-1).action, 'admin_invited');
  console.log('ok  an admin adds a teammate: pending account, 48-hour single-use link, audit entry');
  User.findOne = () => chain({ role: 'merchant', verificationStatus: 'verified' });
  r = await call(team.inviteAdmin, { user: me, body: { name: 'Shop Owner', email: 'shop@team.test' } });
  assert.equal(r.code, 409); assert.equal(r.body.code, 'EMAIL_ALREADY_REGISTERED'); console.log('ok  an email that already has an account cannot be made an admin');
  for (const body of [{ name: 'J', email: 'a@b.co' }, { name: 'Jose Reyes', email: 'not-an-email' }]) assert.equal((await call(team.inviteAdmin, { user: me, body })).code, 400);
  console.log('ok  name and email are checked');

  const other = { _id: id(), role: 'admin', name: 'Ana', email: 'ana@team.test', verificationStatus: 'verified', invitedBy: me.id, lastSignInAt: new Date(), save: async function () { return this; }, toObject() { return { ...this }; } };
  User.findOne = () => chain(other);
  r = await call(team.setAdminAccess, { user: me, params: { userId: me.id }, body: { status: 'suspended' } });
  assert.equal(r.body.code, 'CANNOT_CHANGE_SELF'); console.log('ok  no one can remove their own access');
  User.countDocuments = async () => 0;
  r = await call(team.setAdminAccess, { user: me, params: { userId: String(other._id) }, body: { status: 'suspended' } });
  assert.equal(r.body.code, 'LAST_ADMIN'); console.log('ok  the last active admin cannot be removed');
  User.countDocuments = async () => 1;
  r = await call(team.setAdminAccess, { user: me, params: { userId: String(other._id) }, body: { status: 'suspended', reason: 'Left the team' } });
  assert.equal(r.code, 200); assert.equal(other.verificationStatus, 'suspended'); assert.ok(other.passwordChangedAt instanceof Date);
  assert.equal(audits.at(-1).action, 'admin_access_changed'); assert.equal(audits.at(-1).reason, 'Left the team');
  console.log('ok  removing access ends their open sign-ins and is logged with the reason');
  r = await call(team.setAdminAccess, { user: me, params: { userId: String(other._id) }, body: { status: 'verified' } });
  assert.equal(other.verificationStatus, 'verified'); assert.equal(r.body.data.inviteUrl, null); console.log('ok  restoring someone who had signed in gives access back');
  const neverActive = { ...other, _id: id(), verificationStatus: 'suspended', lastSignInAt: null, save: async function () { return this; }, toObject() { return { ...this }; } };
  User.findOne = () => chain(neverActive);
  r = await call(team.setAdminAccess, { user: me, params: { userId: String(neverActive._id) }, body: { status: 'verified' } });
  assert.equal(neverActive.verificationStatus, 'pending'); assert.match(r.body.data.inviteUrl, /admin\/activate\?token=/); console.log('ok  restoring someone who never set a password sends a fresh invite instead');
  assert.equal((await call(team.setAdminAccess, { user: me, params: { userId: 'nope' }, body: { status: 'suspended' } })).code, 404); console.log('ok  bad ids are a 404');

  // ---------- admin activation ----------
  let update = null;
  User.findOneAndUpdate = async (filter, upd) => { update = { filter, upd }; return { _id: id(), role: 'admin', name: 'Jose Reyes', email: 'jose@team.test', verificationStatus: 'verified' }; };
  r = await call(auth.activateAdmin, { body: { token, password: 'Strong-Pass-123', adminCode: 'WRONG' } });
  assert.equal(r.code, 401); assert.equal(r.body.code, 'INVALID_ADMIN_CODE'); assert.equal(update, null);
  r = await call(auth.activateAdmin, { body: { token, password: 'short', adminCode: 'SALBARKAIN_2026' } });
  assert.equal(r.code, 400);
  r = await call(auth.activateAdmin, { body: { token: 'abc', password: 'Strong-Pass-123', adminCode: 'SALBARKAIN_2026' } });
  assert.equal(r.code, 400); console.log('ok  activation needs a valid link, a 10+ character password and the admin code');
  r = await call(auth.activateAdmin, { body: { token, password: 'Strong-Pass-123', adminCode: 'SALBARKAIN_2026' } });
  assert.equal(r.code, 200); assert.ok(r.body.data.token);
  assert.equal(update.filter.inviteTokenHash, crypto.createHash('sha256').update(token).digest('hex')); assert.equal(update.filter.verificationStatus, 'pending');
  assert.ok(update.upd.$unset.inviteTokenHash); assert.equal(update.upd.$set.verificationStatus, 'verified');
  console.log('ok  activation sets their own password, uses the link up and signs them in');
  User.findOneAndUpdate = async () => null;
  r = await call(auth.activateAdmin, { body: { token, password: 'Strong-Pass-123', adminCode: 'SALBARKAIN_2026' } });
  assert.equal(r.code, 410); console.log('ok  a used or expired link is refused');

  // ---------- phone alerts ----------
  assert.equal(push.validSubscription({ endpoint: 'http://push.example/x', keys: { p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) } }), null);
  assert.equal(push.validSubscription({ endpoint: 'https://push.example/x', keys: { p256dh: 'bad key!', auth: 'b'.repeat(22) } }), null);
  assert.ok(push.validSubscription({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) } }));
  console.log('ok  only https browser subscriptions with valid keys are accepted');
  const buyer = { id: String(id()), role: 'user' };
  r = await call(pushCtl.subscribe, { user: buyer, body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) } } } });
  assert.equal(r.code, 503); console.log('ok  without VAPID keys the server says phone alerts are not set up');
  const keys = webpush.generateVAPIDKeys(); process.env.VAPID_PUBLIC_KEY = keys.publicKey; process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  let upsert = null; PushSubscription.countDocuments = async () => 0; PushSubscription.findOneAndUpdate = async (f, u) => { upsert = { f, u }; return {}; };
  r = await call(pushCtl.subscribe, { user: buyer, body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) } } } });
  assert.equal(r.code, 201); assert.equal(upsert.f.endpoint, 'https://fcm.googleapis.com/fcm/send/abc'); assert.equal(upsert.u.$set.userId, buyer.id);
  console.log('ok  with keys, this device is saved to the account');
  const sentPayloads = []; let deleted = 0;
  PushSubscription.find = () => chain([{ _id: id(), userId: buyer.id, endpoint: 'https://a.example/1', keys: {} }, { _id: id(), userId: buyer.id, endpoint: 'https://a.example/gone', keys: {} }]);
  PushSubscription.updateOne = async () => ({}); PushSubscription.deleteOne = async () => { deleted++; }; PushSubscription.deleteMany = async () => ({});
  webpush.sendNotification = async (sub, payload) => { if (sub.endpoint.endsWith('gone')) { const e = new Error('gone'); e.statusCode = 410; throw e; } sentPayloads.push(JSON.parse(payload)); };
  const result = await push.sendPush([buyer.id], { title: 'Hi', body: 'There', url: '/x', tag: 'order-1', badge: async () => 4 });
  assert.equal(result.sent, 1); assert.equal(deleted, 1); assert.deepEqual(sentPayloads[0], { title: 'Hi', body: 'There', url: '/x', tag: 'order-1', badge: 4 });
  console.log('ok  alerts carry the app-icon number; uninstalled devices are dropped');
  assert.equal(notificationLink({ type: 'order_new', claimId: 'c1' }), '/messages?order=c1');
  assert.equal(notificationLink({ type: 'new_listing', batchId: 'b1' }), '/?batch=b1');
  console.log('ok  notifications open the order chat or the new listing');

  // ---------- new-listing alerts ----------
  const merchantId = id();
  assert.deepEqual(alerts.audienceFilter({ isDonationOnly: false }).role, { $in: ['user', 'ngo'] });
  assert.equal(alerts.audienceFilter({ isDonationOnly: true }).role, 'ngo');
  assert.equal(alerts.audienceFilter({ isDonationOnly: false, ngoPriorityUntil: new Date(Date.now() + 600e3) }).role, 'ngo');
  assert.equal(alerts.audienceFilter({ isDonationOnly: false, ngoPriorityUntil: new Date(Date.now() + 600e3) }, 'buyers').role, 'user');
  const ngoId = id(); assert.equal(alerts.audienceFilter({ isDonationOnly: true, reservedForNgoId: ngoId })._id, ngoId);
  console.log('ok  sales go to buyers and NGOs; donations and NGO-priority posts to NGOs first; buyers when the window ends; direct donations to that NGO only');
  const u1 = id(), u2 = id(); let ops = null; let pushed = null;
  User.find = () => chain([{ _id: u1 }, { _id: u2 }]);
  Notification.find = () => chain([{ _id: id(), userId: u1, count: 2 }]);
  Notification.bulkWrite = async (o) => { ops = o; return {}; };
  const realSend = push.sendPush;
  require(S + '/utils/push').sendPush = async (ids, p) => { pushed = { ids, p }; return { sent: 0 }; };
  // listingAlerts imported sendPush by destructuring, so patch through the module cache:
  const mod = require.cache[require.resolve(S + '/utils/listingAlerts')];
  delete require.cache[require.resolve(S + '/utils/listingAlerts')];
  const alerts2 = require(S + '/utils/listingAlerts');
  const batch = { _id: id(), merchantId, itemName: 'Pandesal', remainingQty: 12, price: 10, isDonationOnly: false, expiresAt: new Date('2026-12-09T12:30:00Z') };
  const out = await alerts2.announceNewListing(batch, { storeName: 'JD Bakery' });
  assert.equal(out.notified, 2);
  const upd = ops.find(o => o.updateOne); const ins = ops.find(o => o.insertOne);
  assert.equal(upd.updateOne.update.$set.title, 'JD Bakery posted 3 new listings'); assert.equal(upd.updateOne.update.$inc.count, 1);
  assert.equal(ins.insertOne.document.title, 'New at JD Bakery: Pandesal'); assert.match(ins.insertOne.document.body, /12 packs · ₱10 · pick up by 8:30 PM/);
  await new Promise(r2 => setTimeout(r2, 10));
  assert.equal(pushed.ids.length, 2); assert.equal(pushed.p.tag, `listing-${merchantId}`); assert.equal(pushed.p.url, `/?batch=${batch._id}`);
  console.log('ok  new post: one alert per person per store; repeat posts update it ("posted 3 new listings"); phone alert sent');
  require(S + '/utils/push').sendPush = realSend; require.cache[require.resolve(S + '/utils/listingAlerts')] = mod;

  // ---------- live listing edits ----------
  const merchant = { id: String(merchantId), role: 'merchant' };
  const live = { _id: id(), merchantId, status: 'active', quantity: 20, remainingQty: 14, maxPerBuyer: 5, price: 15, originalPrice: 30, isDonationOnly: false, expiresAt: new Date(Date.now() + 3 * 3600e3), safeUntil: new Date(Date.now() + 5 * 3600e3), createdAt: new Date(Date.now() - 3600e3) };
  let saveFilter = null; let saveSet = null;
  Batch.findOne = () => chain(live);
  Batch.findOneAndUpdate = (f, u) => { saveFilter = f; saveSet = u.$set; return chain({ ...live, ...u.$set }); };
  User.findById = () => chain({ defaultClosingTime: '' });
  const edit = (body) => call(batches.updateBatch, { user: merchant, params: { id: String(live._id) }, body });
  r = await edit({ quantity: 5 }); assert.equal(r.code, 409); assert.match(r.body.msg, /6 packs are already reserved/);
  r = await edit({ quantity: 30, maxPerBuyer: 15, price: '12.50', itemName: ' Pandesal (big) ' });
  assert.equal(r.code, 200, JSON.stringify(r.body)); assert.equal(saveSet.remainingQty, 24); assert.equal(saveSet.status, 'active'); assert.equal(saveSet.price, 12.5); assert.equal(saveSet.itemName, 'Pandesal (big)');
  assert.equal(saveFilter.remainingQty, 14); assert.equal(saveFilter.quantity, 20);
  console.log('ok  more packs, new price, limit 15: remaining becomes 24, the 6 already reserved stay counted');
  r = await edit({ quantity: 6 }); assert.equal(saveSet.remainingQty, 0); assert.equal(saveSet.status, 'sold_out'); assert.equal(saveSet.maxPerBuyer, 5); console.log('ok  cutting to exactly what is reserved marks it sold out');
  r = await edit({ maxPerBuyer: 25 }); assert.equal(r.body.code, 'INVALID_MAX_PER_BUYER');
  r = await edit({ price: 31 }); assert.match(r.body.msg, /original price/);
  r = await edit({ photoUrl: 'x' }); assert.equal(r.body.code, 'FIELD_NOT_EDITABLE');
  r = await edit({ expiresAt: new Date(Date.now() + 6 * 3600e3).toISOString() }); assert.equal(r.body.code, 'CUTOFF_AFTER_SAFE_TIME');
  r = await edit({}); assert.equal(r.body.code, 'NOTHING_TO_UPDATE');
  console.log('ok  limit above quantity, price above original, other fields, cutoff after safe time and empty edits are refused');
  Batch.findOne = () => chain({ ...live, isDonationOnly: true, price: 0 });
  r = await edit({ price: 5 }); assert.match(r.body.msg, /Donations stay free/); console.log('ok  donations stay free');
  Batch.findOne = () => chain({ ...live, status: 'expired' });
  r = await edit({ price: 5 }); assert.equal(r.body.code, 'BATCH_NOT_EDITABLE'); console.log('ok  closed listings cannot be edited');
  Batch.findOne = () => chain(live); Batch.findOneAndUpdate = () => chain(null);
  r = await edit({ price: 9 }); assert.equal(r.code, 409); assert.equal(r.body.code, 'BATCH_CHANGED'); console.log('ok  if someone reserved meanwhile, the store is asked to check and save again');

  // ---------- store analytics ----------
  assert.equal(analytics.weekStart(new Date('2026-12-09T05:00:00Z')).toISOString(), '2026-12-06T16:00:00.000Z');
  assert.equal(analytics.weekStart(new Date('2026-12-06T17:00:00Z')).toISOString(), '2026-12-06T16:00:00.000Z');
  assert.equal(analytics.weekStart(new Date('2026-12-06T15:59:00Z')).toISOString(), '2026-11-29T16:00:00.000Z');
  console.log('ok  weeks start Monday 12:00 AM Philippine time');
  const now = new Date('2026-12-09T05:00:00Z');
  const summary = analytics.summarize({ now, weeks: 4,
    batches: [{ createdAt: new Date('2026-12-08T02:00:00Z'), quantity: 20, remainingQty: 4, status: 'expired' }, { createdAt: new Date('2026-12-01T02:00:00Z'), quantity: 10, remainingQty: 0, status: 'sold_out' }, { createdAt: new Date('2026-10-01T02:00:00Z'), quantity: 99, remainingQty: 0, status: 'expired' }],
    claims: [{ createdAt: new Date('2026-12-08T03:00:00Z'), completedAt: new Date('2026-12-08T09:00:00Z'), qty: 10, status: 'completed', totalPrice: 150 }, { createdAt: new Date('2026-12-08T03:00:00Z'), qty: 6, status: 'expired', totalPrice: 90 }],
    impact: [{ completedAt: new Date('2026-12-08T09:00:00Z'), quantity: 10, foodKg: 2.5, itemName: 'Pandesal' }, { completedAt: new Date('2026-12-02T09:00:00Z'), quantity: 10, foodKg: 3, itemName: 'Ensaymada' }],
  });
  assert.equal(summary.weeks.length, 4);
  const thisWeek = summary.weeks[3], lastWeek = summary.weeks[2];
  assert.deepEqual([thisWeek.posted, thisWeek.reserved, thisWeek.pickedUp, thisWeek.unclaimed, thisWeek.sellThrough, thisWeek.foodKg, thisWeek.earnings], [20, 16, 10, 4, 50, 2.5, 150]);
  assert.deepEqual([lastWeek.posted, lastWeek.pickedUp, lastWeek.sellThrough], [10, 10, 100]);
  assert.equal(summary.weeks[0].sellThrough, null);
  assert.deepEqual(summary.totals, { posted: 30, reserved: 16, pickedUp: 20, unclaimed: 4, foodKg: 5.5, earnings: 150, sellThrough: 67 });
  assert.deepEqual(summary.topItems.map(i => i.name), ['Pandesal', 'Ensaymada']);
  console.log('ok  weekly posted / reserved / picked up / unclaimed, sell-through, kg, earnings, top items');
  console.log('ALL FEATURE CHECKS PASSED');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
