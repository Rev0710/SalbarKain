// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
// Reports and store standing: strike rules, admin decisions, store reports.
const assert = require('node:assert/strict');
const S = require('path').resolve(__dirname, '..', '..');

const mongoose = require('mongoose');
const User = require(S + '/models/User');
const Batch = require(S + '/models/Batch');
const Claim = require(S + '/models/Claim');
const Report = require(S + '/models/Report');
const Notification = require(S + '/models/Notification');
const AdminAuditLog = require(S + '/models/AdminAuditLog');
const sanctions = require(S + '/utils/partnerSanctions');
const reports = require(S + '/controllers/reportController');
const id = () => new mongoose.Types.ObjectId();
const chain = (v) => { const c = { select: () => c, populate: () => c, sort: () => c, limit: () => c, lean: async () => v, then: (a, b) => Promise.resolve(v).then(a, b) }; return c; };
const call = async (fn, req) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } }; try { await fn({ ip: '1.2.3.4', get: () => 'ua', headers: {}, params: {}, query: {}, body: {}, ...req }, res); return res; } catch (e) { return { code: e.statusCode || 500, body: { code: e.code, message: e.message } }; } };
let notes = []; let audits = []; let userUpdates = []; let batchUpdates = []; let claimUpdates = [];
Notification.create = async (doc) => { notes.push(doc); return { ...doc, _id: id() }; };
AdminAuditLog.create = async (doc) => { audits.push(doc); return doc; };
Batch.updateMany = async (f, u) => { batchUpdates.push([f, u]); return { modifiedCount: 1 }; };
Claim.updateMany = async (f, u) => { claimUpdates.push([f, u]); return { modifiedCount: 0 }; };
Claim.aggregate = async () => [];
User.updateOne = async (f, u) => { userUpdates.push([f, u]); return { modifiedCount: 1 }; };
const reset = () => { notes = []; audits = []; userUpdates = []; batchUpdates = []; claimUpdates = []; };
const DAY = 86400000;

(async () => {
  assert.deepEqual([1, 2, 3, 4, 8, 9, 12].map(sanctions.outcomeFor), ['warning', 'warning', 'suspended', 'suspended', 'suspended', 'closed', 'closed']);
  console.log('ok  1-2 warn, 3-8 pause, 9 closes');

  const storeId = id(); const now = new Date('2026-12-10T05:00:00Z');
  const storeAt = (count, extra = {}) => { User.findOneAndUpdate = () => chain({ _id: storeId, storeName: 'JD Bakery', verificationStatus: 'verified', confirmedReports: count, suspendedUntil: null, suspendedByReports: false, ...extra }); };

  reset(); storeAt(2);
  let r = await sanctions.applyConfirmedReport(storeId, { itemName: 'Pandesal', now });
  assert.equal(r.outcome, 'warning'); assert.equal(userUpdates.length, 0); assert.equal(batchUpdates.length, 0);
  assert.match(notes[0].title, /Warning/); assert.match(notes[0].body, /2 of 9/);
  console.log('ok  a 2nd confirmed report warns the store and changes nothing else');

  reset(); storeAt(3);
  r = await sanctions.applyConfirmedReport(storeId, { itemName: 'Pandesal', now });
  assert.equal(r.outcome, 'suspended'); assert.equal(r.suspendedUntil.getTime(), now.getTime() + 7 * DAY);
  const set = userUpdates[0][1].$set;
  assert.equal(set.verificationStatus, 'suspended'); assert.equal(set.verified, false); assert.equal(set.suspendedByReports, true);
  assert.match(set.rejectionReason, /7 days after 3 confirmed reports/);
  assert.deepEqual(batchUpdates[0][1], { $set: { status: 'withdrawn' } }); assert.deepEqual(claimUpdates[0][1], { $set: { status: 'recalled' } });
  assert.match(notes[0].title, /paused until/);
  console.log('ok  the 3rd pauses the store for 7 days, takes its food down and cancels open pickups');

  reset(); const ends = new Date(now.getTime() + 3 * DAY); storeAt(4, { verificationStatus: 'suspended', suspendedByReports: true, suspendedUntil: ends });
  r = await sanctions.applyConfirmedReport(storeId, { now });
  assert.equal(r.suspendedUntil.getTime(), ends.getTime() + 7 * DAY);
  console.log('ok  another confirmed report during a pause adds 7 days after the current one ends');

  reset(); storeAt(5, { verificationStatus: 'suspended', suspendedByReports: false });
  r = await sanctions.applyConfirmedReport(storeId, { now });
  assert.equal(userUpdates.length, 0); assert.equal(r.suspendedUntil, null);
  console.log('ok  a suspension an admin set by hand is left as it is (the report still counts)');

  reset(); storeAt(9, { verificationStatus: 'suspended', suspendedByReports: true, suspendedUntil: ends });
  let saved = null;
  User.findById = () => ({ select: async () => ({ _id: storeId, role: 'merchant', storeName: 'JD Bakery', name: 'Jo', municipality: 'Pavia', save: async function () { saved = this; } }) });
  r = await sanctions.applyConfirmedReport(storeId, { now });
  assert.equal(r.outcome, 'closed'); assert.equal(saved.verificationStatus, 'deleted'); assert.equal(saved.storeName, 'Deleted store');
  assert.match(saved.email, /@deleted\.salbarkain\.invalid$/); assert.match(saved.rejectionReason, /9 confirmed reports/);
  console.log('ok  the 9th closes the account and erases its details (rescues stay as "Deleted store")');

  reset(); User.findOneAndUpdate = () => chain(null);
  assert.equal(await sanctions.applyConfirmedReport(storeId, { now }), null);
  console.log('ok  a store that is already gone is skipped');

  // Worker: pauses that ended are lifted, with a notice.
  reset(); const due = id();
  User.find = () => chain([{ _id: due }]); User.findOneAndUpdate = (f, u) => { userUpdates.push([f, u]); return chain({ confirmedReports: 4 }); };
  assert.equal(await sanctions.liftExpiredSuspensions(now), 1);
  assert.equal(userUpdates[0][1].$set.verificationStatus, 'verified'); assert.equal(userUpdates[0][0].suspendedByReports, true);
  assert.match(notes[0].title, /active again/);
  console.log('ok  the worker brings a store back when its pause ends (manual suspensions are not touched)');

  // Store reports an app problem.
  const merchant = { id: String(id()), role: 'merchant', name: 'Jo' };
  User.findById = () => chain({ storeName: 'JD Bakery' });
  let created = null; Report.create = async (doc) => { created = doc; return { _id: id(), status: 'open', ...doc }; };
  assert.equal((await call(reports.createSystemReport, { user: merchant, body: { reason: 'nope', note: 'The scanner froze twice' } })).code, 400);
  assert.equal((await call(reports.createSystemReport, { user: merchant, body: { reason: 'scanner', note: 'broken' } })).code, 400);
  r = await call(reports.createSystemReport, { user: merchant, body: { reason: 'scanner', note: '  The scanner froze   twice tonight ', page: 'counter' } });
  assert.equal(r.code, 201); assert.equal(r.body.message, 'Thank you for reporting. We will review your report as soon as possible. Sorry for the inconvenience.');
  assert.equal(created.kind, 'system'); assert.equal(created.note, 'The scanner froze twice tonight'); assert.equal(created.storeName, 'JD Bakery');
  assert.ok(notes.some((n) => n.type === 'report_update' && /We received your report RPT-/.test(n.title) && n.link === '/workspace?tab=reports'), 'store gets a receipt in its bell');
  assert.match(r.body.data.report.ref, /^RPT-[0-9A-F]{6}$/);
  console.log('ok  stores report app problems (reason and details checked), are told it will be reviewed, and get a receipt in the bell');

  // Admin decisions.
  const admin = { id: String(id()), role: 'admin', name: 'Admin', assignedMunicipality: 'ALL' };
  const reporter = id(); const listingReport = { _id: id(), kind: 'listing', reason: 'spoilage', status: 'open', merchantId: storeId, storeName: 'JD Bakery', itemName: 'Pandesal', reporterId: reporter };
  Report.findById = () => chain(listingReport);
  User.findById = () => chain({ storeName: 'JD Bakery', verificationStatus: 'verified', confirmedReports: 1 });
  assert.equal((await call(reports.decideReport, { user: admin, params: { id: String(listingReport._id) }, body: { decision: 'resolve', reply: 'ok' } })).code, 400);
  reset(); let saves = 0;
  Report.findOneAndUpdate = (f) => { assert.equal(f.status, 'open'); return Promise.resolve({ ...listingReport, status: 'confirmed', save: async () => { saves++; }, toObject() { return { ...this }; } }); };
  User.findOneAndUpdate = () => chain({ _id: storeId, storeName: 'JD Bakery', verificationStatus: 'verified', confirmedReports: 1 });
  r = await call(reports.decideReport, { user: admin, params: { id: String(listingReport._id) }, body: { decision: 'confirm', note: 'Photo shows mould' } });
  assert.equal(r.code, 200); assert.equal(r.body.data.standing.count, 1); assert.equal(saves, 1);
  assert.ok(notes.some((n) => String(n.userId) === String(reporter) && /acted on your report/.test(n.title)), 'reporter thanked');
  assert.ok(notes.some((n) => String(n.userId) === String(storeId) && /Warning/.test(n.title)), 'store warned');
  assert.deepEqual(audits.map((a) => a.action), ['report_confirmed']);
  console.log('ok  confirming counts the report, warns the store, thanks the reporter and is logged');

  reset(); Report.findOneAndUpdate = () => Promise.resolve(null);
  assert.equal((await call(reports.decideReport, { user: admin, params: { id: String(listingReport._id) }, body: { decision: 'confirm' } })).code, 409);
  console.log('ok  a report can only be decided once (two admins can’t count it twice)');

  reset(); Report.findOneAndUpdate = () => Promise.resolve({ ...listingReport, status: 'dismissed', toObject() { return { ...this }; } });
  r = await call(reports.decideReport, { user: admin, params: { id: String(listingReport._id) }, body: { decision: 'dismiss' } });
  assert.equal(r.code, 200); assert.equal(r.body.data.standing, null); assert.match(notes[0].title, /reviewed your report/);
  console.log('ok  "not valid" changes nothing for the store and tells the reporter');

  const systemReport = { _id: id(), kind: 'system', reason: 'scanner', status: 'open', merchantId: storeId, storeName: 'JD Bakery' };
  Report.findById = () => chain(systemReport);
  assert.equal((await call(reports.decideReport, { user: admin, params: { id: String(systemReport._id) }, body: { decision: 'confirm' } })).code, 400);
  assert.equal((await call(reports.decideReport, { user: admin, params: { id: String(systemReport._id) }, body: { decision: 'resolve', reply: '' } })).code, 400);
  reset(); Report.findOneAndUpdate = (f, u) => Promise.resolve({ ...systemReport, ...u.$set, toObject() { return { ...this }; } });
  r = await call(reports.decideReport, { user: admin, params: { id: String(systemReport._id) }, body: { decision: 'resolve', reply: 'Fixed in today’s update. Please reload the app.' } });
  assert.equal(r.code, 200); assert.equal(r.body.data.report.reply, 'Fixed in today’s update. Please reload the app.');
  assert.equal(notes[0].type, 'report_update'); assert.equal(notes[0].link, '/workspace?tab=reports'); assert.match(notes[0].title, /RPT-[0-9A-F]{6} is resolved/); assert.deepEqual(audits.map((a) => a.action), ['report_resolved']);
  console.log('ok  app problems are resolved with an answer the store receives');

  reset(); Report.findById = () => chain(listingReport);
  User.findOne = () => chain({ storeName: 'JD Bakery', verificationStatus: 'verified' });
  Report.findByIdAndUpdate = (_i, u) => chain({ ...listingReport, messages: [u.$push.messages] });
  assert.equal((await call(reports.messageMerchant, { user: admin, params: { id: String(listingReport._id) }, body: { body: 'a' } })).code, 400);
  r = await call(reports.messageMerchant, { user: admin, params: { id: String(listingReport._id) }, body: { body: 'Please check your cooler temperature tonight.' } });
  assert.equal(r.code, 200); assert.equal(r.body.data.report.messages[0].fromName, 'SalbarKain team');
  assert.equal(notes[0].type, 'admin_message'); assert.equal(notes[0].link, '/workspace?tab=store', 'listing messages open the Store tab'); assert.equal(audits[0].action, 'merchant_messaged');
  User.findOne = () => chain(null);
  assert.equal((await call(reports.messageMerchant, { user: admin, params: { id: String(listingReport._id) }, body: { body: 'Hello there' } })).code, 409);
  console.log('ok  admins message the store (saved on the report, sent to its bell, logged); closed stores can’t be messaged');

  // My reports log: stores see their app problems; buyers see listings they reported.
  const t0 = new Date('2026-12-10T01:00:00Z'); const t1 = new Date('2026-12-10T03:00:00Z');
  const sysOpen = { _id: id(), kind: 'system', reason: 'scanner', status: 'open', note: 'Froze', merchantId: storeId, createdAt: t0, messages: [] };
  const sysDone = { _id: id(), kind: 'system', reason: 'payments', status: 'resolved', note: 'QR', reply: 'Fixed', merchantId: storeId, createdAt: t0, reviewedAt: t1, reporterSeenAt: null, photoUrl: 'x', messages: [] };
  const aboutListing = { _id: id(), kind: 'listing', reason: 'spoilage', status: 'confirmed', itemName: 'Pandesal', merchantId: storeId, createdAt: t0, reviewedAt: t1, strikeNumber: 1, outcome: 'warning', reporterId: id(), decisionNote: 'secret', messages: [] };
  Report.find = () => chain([sysOpen, sysDone, aboutListing]);
  User.findById = () => chain({ verificationStatus: 'verified', confirmedReports: 1 });
  r = await call(reports.listMyReports, { user: { id: String(storeId), role: 'merchant' } });
  assert.equal(r.code, 200);
  assert.deepEqual(r.body.data.counts, { total: 2, open: 1, answered: 1, unseen: 1 });
  const done = r.body.data.reports.find((x) => x.status === 'resolved');
  assert.equal(done.unseen, true); assert.equal(done.reply, 'Fixed'); assert.equal(done.hasScreenshot, true); assert.match(done.ref, /^RPT-/);
  assert.equal(r.body.data.aboutMyListings.length, 1); assert.equal(JSON.stringify(r.body).includes('secret'), false, 'private admin notes never reach the store');
  assert.equal(JSON.stringify(r.body.data.aboutMyListings).includes('reporterId'), false, 'the store never learns who reported');
  console.log('ok  stores get a log of their reports with counts, answers and what is new');

  const buyerId = id();
  const mineListing = { _id: id(), kind: 'listing', reason: 'general', status: 'dismissed', itemName: 'Banana Cake', storeName: 'Kaye Bakeshop', merchantId: storeId, reporterId: buyerId, createdAt: t0, reviewedAt: t1, reporterSeenAt: new Date('2026-12-10T04:00:00Z'), decisionNote: 'secret', strikeNumber: 0, messages: [] };
  let findFilter = null; Report.find = (f) => { findFilter = f; return chain([mineListing]); };
  r = await call(reports.listMyReports, { user: { id: String(buyerId), role: 'user' } });
  assert.equal(String(findFilter.reporterId), String(buyerId)); assert.equal(findFilter.kind, 'listing');
  assert.equal(r.body.data.reports[0].unseen, false, 'already seen'); assert.equal(r.body.data.reports[0].storeName, 'Kaye Bakeshop');
  assert.equal(JSON.stringify(r.body).includes('secret'), false); assert.equal(r.body.data.standing, undefined);
  console.log('ok  buyers and NGOs get the listings they reported, without the team’s private notes');

  let seenArgs = null; Report.updateMany = async (f, u) => { seenArgs = [f, u]; return { modifiedCount: 1 }; };
  r = await call(reports.markMyReportsSeen, { user: { id: String(storeId), role: 'merchant' } });
  assert.equal(seenArgs[0].kind, 'system'); assert.ok(seenArgs[1].$set.reporterSeenAt instanceof Date);
  await call(reports.markMyReportsSeen, { user: { id: String(buyerId), role: 'ngo' } });
  assert.equal(String(seenArgs[0].reporterId), String(buyerId));
  console.log('ok  opening My reports marks answers as seen');

  // A signed-in buyer who reports a listing gets a receipt that opens My reports.
  reset(); Report.create = async (doc) => ({ ...doc, _id: id() });
  User.findById = (uid) => chain(String(uid) === String(buyerId) ? { _id: buyerId, name: 'Ana', role: 'user' } : { storeName: 'Kaye Bakeshop' });
  await reports.recordListingReport({ batch: { _id: id(), merchantId: storeId, itemName: 'Banana Cake' }, reason: 'general', note: '', photoUrl: '', verifiedClaimer: false, user: { id: String(buyerId) } });
  assert.equal(notes.length, 1); assert.equal(notes[0].link, '/my-reports'); assert.match(notes[0].title, /We received your report RPT-/); assert.match(notes[0].body, /Banana Cake/);
  console.log('ok  buyers get a receipt in the bell that opens My reports');
  console.log('reports tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
