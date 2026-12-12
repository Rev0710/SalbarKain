// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
const assert = require('node:assert/strict');
const S = require('path').resolve(__dirname, '..', '..');
const mongoose = require('mongoose');
mongoose.set('bufferCommands', false);
const ok = (m) => console.log('ok ', m);
const oid = () => new mongoose.Types.ObjectId();
const chain = (v) => { const o = { select() { return o; }, populate() { return o; }, limit() { return o; }, sort() { return o; }, lean: async () => v, then: (r, j) => Promise.resolve(v).then(r, j) }; return o; };
const { isStrongPassword, passwordMessage } = require(S + '/utils/passwordPolicy');
const Report = require(S + '/models/Report'); const User = require(S + '/models/User'); const Notification = require(S + '/models/Notification'); const Claim = require(S + '/models/Claim');
(async () => {
  for (const p of ['Salbar#2026', 'Aa1!aaaa', 'Kain-Ilo1lo']) assert.ok(isStrongPassword(p), p);
  for (const p of ['short1!A', 'alllowercase1!', 'ALLUPPER1!', 'NoNumber!!', 'NoSymbol123', ' Lead1!aa', 'Aa1!', '', null, { $gt: '' }]) assert.equal(isStrongPassword(p), p === 'short1!A', String(p));
  assert.match(passwordMessage('weak'), /uppercase/); assert.match(passwordMessage('A1!' + 'a'.repeat(80)), /72/); ok('password rule: 8+ with upper, lower, number, symbol; max 72 bytes');

  const store = oid(); const other = oid(); const admin = oid(); const rid = oid();
  let report = { _id: rid, kind: 'listing', merchantId: store, messages: [{ from: 'team', fromName: 'Maria', body: 'What happened?', sentAt: new Date() }] };
  let pushed = null; const notes = [];
  Report.findOne = (f) => chain(String(f._id) === String(rid) && String(f.merchantId) === String(report.merchantId) ? report : null);
  Report.updateOne = async (f, u) => { pushed = u; report.messages.push(...u.$push.messages.$each); Object.assign(report, u.$set); return {}; };
  User.findById = () => chain({ storeName: 'JD Bakery' });
  User.find = () => chain([{ _id: admin }]);
  Notification.create = async (d) => { notes.push(d); return { ...d, _id: oid() }; };
  Notification.countDocuments = async () => 0;
  const rc = require(S + '/controllers/reportController');
  const call = async (fn, req) => { const res = { code: 200, body: null, status(x) { this.code = x; return this; }, json(b) { this.body = b; return this; }, set() { return this; } }; try { await fn(req, res); return res; } catch (e) { return { code: e.statusCode || 500, body: { code: e.code, msg: e.message } }; } };
  let r = await call(rc.replyToTeam, { user: { id: String(store), role: 'merchant' }, params: { id: String(rid) }, body: { body: 'The last 4 sold at the counter before I updated the app.' } });
  assert.equal(r.code, 201, JSON.stringify(r.body)); assert.equal(report.messages.at(-1).from, 'store'); assert.ok(report.storeRepliedAt); assert.equal(pushed.$push.messages.$slice, -40);
  assert.equal(notes.length, 1); assert.equal(String(notes[0].userId), String(admin)); assert.match(notes[0].title, /JD Bakery replied/); ok('store replies to the team; admins are notified');
  r = await call(rc.replyToTeam, { user: { id: String(other), role: 'merchant' }, params: { id: String(rid) }, body: { body: 'not mine' } }); assert.equal(r.code, 404); ok('another store cannot reply on this report');
  r = await call(rc.replyToTeam, { user: { id: String(store), role: 'merchant' }, params: { id: String(rid) }, body: { body: ' a ' } }); assert.equal(r.code, 400); ok('empty replies are refused');
  report = { _id: rid, kind: 'listing', merchantId: store, messages: [] };
  r = await call(rc.replyToTeam, { user: { id: String(store), role: 'merchant' }, params: { id: String(rid) }, body: { body: 'unprompted' } }); assert.equal(r.code, 404); ok('a store cannot write on a buyer report the team never messaged about');
  report = { _id: rid, kind: 'system', merchantId: store, messages: [] };
  r = await call(rc.replyToTeam, { user: { id: String(store), role: 'merchant' }, params: { id: String(rid) }, body: { body: 'More detail on my app problem.' } }); assert.equal(r.code, 201); ok('a store can add to its own app report');

  Claim.aggregate = async (pipe) => { assert.ok(!JSON.stringify(pipe).includes('buyerName')); return [{ _id: 5, count: 3 }, { _id: 1, count: 1 }]; };
  r = await call(rc.merchantReviews, { params: { merchantId: String(store) } });
  assert.deepEqual(r.body.data, { breakdown: { 5: 3, 4: 0, 3: 0, 2: 0, 1: 1 }, total: 4 }); assert.ok(!JSON.stringify(r.body).match(/buyer|comment|name/i)); ok('admin rating details are totals only: no names, no comments');
  console.log('\nround 6 tests passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
