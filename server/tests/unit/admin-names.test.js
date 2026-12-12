// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
// Admin names: renaming yourself, and the activity log showing current names.
const assert = require('node:assert/strict');
const S = require('path').resolve(__dirname, '..', '..');

const mongoose = require('mongoose');
const User = require(S + '/models/User');
const AdminAuditLog = require(S + '/models/AdminAuditLog');
const team = require(S + '/controllers/adminTeamController');
const admin = require(S + '/controllers/adminController');
const id = () => new mongoose.Types.ObjectId();
const call = async (fn, req) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } }; try { await fn({ ip: '1.2.3.4', get: () => 'ua', headers: {}, params: {}, query: {}, ...req }, res); return res; } catch (e) { return { code: e.statusCode || 500, body: { code: e.code } }; } };
const chain = (v) => { const c = { select: () => c, populate: () => c, sort: () => c, limit: () => c, lean: async () => v, then: (a, b) => Promise.resolve(v).then(a, b) }; return c; };
(async () => {
  const me = { id: String(id()), role: 'admin', name: 'Iloilo Provincial Super-Admin', assignedMunicipality: 'ALL' };
  let update = null;
  User.findOneAndUpdate = (filter, change) => { update = { filter, change }; return chain({ name: change.$set.name }); };
  for (const name of ['', 'A', 'x'.repeat(101), 42]) assert.equal((await call(team.renameSelf, { user: me, body: { name } })).code, 400);
  console.log('ok  names must be 2 to 100 characters');
  let r = await call(team.renameSelf, { user: me, body: { name: '  Admin  ' } });
  assert.equal(r.code, 200); assert.equal(r.body.data.name, 'Admin');
  assert.deepEqual(update.filter, { _id: me.id, role: 'admin' }); assert.deepEqual(update.change, { $set: { name: 'Admin' } });
  console.log('ok  an admin renames only their own admin account, trimmed');
  User.findOneAndUpdate = () => chain(null);
  assert.equal((await call(team.renameSelf, { user: me, body: { name: 'Admin' } })).code, 404);
  console.log('ok  a missing account is a 404');

  const a1 = id(); const a2 = id(); const gone = id();
  AdminAuditLog.find = () => chain([
    { _id: id(), createdAt: new Date(), action: 'partner_approved', actorId: a1, actorName: 'Iloilo Provincial Super-Admin', actorJurisdiction: 'ALL', targetType: 'user', targetId: id(), targetLabel: 'JD Bakery' },
    { _id: id(), createdAt: new Date(), action: 'partner_suspended', actorId: a2, actorName: 'Jose', actorJurisdiction: 'ALL', targetType: 'user', targetId: id(), targetLabel: 'X' },
    { _id: id(), createdAt: new Date(), action: 'batch_recalled', actorId: gone, actorName: 'Former admin', actorJurisdiction: 'ALL', targetType: 'batch', targetId: id(), targetLabel: 'Y' },
  ]);
  let asked = null;
  User.find = (q) => { asked = q; return chain([{ _id: a1, name: 'Admin' }, { _id: a2, name: 'Jose Reyes' }]); };
  r = await call(admin.listAdminAuditLog, { user: me, query: {} });
  assert.deepEqual(r.body.data.entries.map((e) => e.actorName), ['Admin', 'Jose Reyes', 'Former admin']);
  assert.equal(asked._id.$in.length, 3);
  console.log('ok  the activity log shows each admin under their current name, with the saved name as fallback');
  AdminAuditLog.find = () => chain([]); let lookedUp = false; User.find = () => { lookedUp = true; return chain([]); };
  r = await call(admin.listAdminAuditLog, { user: me, query: {} });
  assert.deepEqual(r.body.data.entries, []); assert.equal(lookedUp, false);
  console.log('ok  an empty log does not look up any names');
  console.log('names tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
