// Reports: stores tell the admin team about problems with the app, and the
// admin team reviews every report (listing reports from buyers and NGOs, and
// app problems from stores), answers, and decides what counts against a store.
const mongoose = require('mongoose');
const Report = require('../models/Report');
const User = require('../models/User');
const Claim = require('../models/Claim');
const httpError = require('../utils/httpError');
const { notify } = require('../utils/notify');
const { hashIdentifier } = require('../utils/authAudit');
const { recordAdminAction } = require('../utils/adminAudit');
const { uploadImageBuffer } = require('../utils/uploadImage');
const { STRIKES, applyConfirmedReport, manilaDate } = require('../utils/partnerSanctions');

const { REPORT_REASONS } = Report;
// What the person who sent a report is told straight away.
const RECEIVED_MESSAGE = 'Thank you for reporting. We will review your report as soon as possible. Sorry for the inconvenience.';
const SYSTEM_REASON_LABELS = { bug: 'Something is broken', payments: 'Payments', scanner: 'QR scanner', listings: 'Posting or editing food', notifications: 'Alerts and messages', account: 'Account or sign-in', other: 'Something else' };
const LISTING_REASON_LABELS = { spoilage: 'Unsafe or spoiled food', general: 'Misleading listing or store closed' };

// Where each person finds their reports: stores in their workspace, buyers and NGOs on their own page.
const REPORTS_LINK = { merchant: '/workspace?tab=reports', user: '/my-reports', ngo: '/my-reports' };
// A short reference people can quote when they talk to the team, e.g. RPT-3F9A1C.
const reportRef = (id) => `RPT-${String(id).slice(-6).toUpperCase()}`;
const isUnseen = (report) => Boolean(report.reviewedAt && (!report.reporterSeenAt || new Date(report.reporterSeenAt) < new Date(report.reviewedAt)));
const lastActivity = (report) => [report.reviewedAt, ...(report.messages || []).map((message) => message.sentAt), report.createdAt].filter(Boolean).map((value) => new Date(value)).sort((a, b) => b - a)[0] || null;

const text = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function standingFor(user) {
  const count = Number(user?.confirmedReports) || 0;
  const status = user?.verificationStatus || 'pending';
  return {
    confirmedReports: count,
    status,
    suspendedUntil: user?.suspendedByReports && status === 'suspended' ? user.suspendedUntil || null : null,
    pausedByReports: Boolean(user?.suspendedByReports && status === 'suspended'),
    rules: STRIKES,
  };
}

// The admin view of one report (reporter details stay with the admin team).
function adminView(report, store) {
  return {
    id: String(report._id),
    kind: report.kind,
    reason: report.reason,
    reasonLabel: (report.kind === 'system' ? SYSTEM_REASON_LABELS : LISTING_REASON_LABELS)[report.reason] || report.reason,
    note: report.note,
    photoUrl: report.photoUrl,
    merchantId: String(report.merchantId),
    storeName: store?.storeName || report.storeName || 'Store',
    itemName: report.itemName,
    batchId: report.batchId ? String(report.batchId) : null,
    reporterName: report.reporterName || (report.reporterRole === 'guest' ? 'Guest buyer' : 'Buyer'),
    reporterRole: report.reporterRole,
    verifiedClaimer: report.verifiedClaimer,
    page: report.page,
    status: report.status,
    reviewedByName: report.reviewedByName,
    reviewedAt: report.reviewedAt,
    decisionNote: report.decisionNote,
    reply: report.reply,
    messages: (report.messages || []).map((m) => ({ ...m, from: m.from || 'team' })),
    storeRepliedAt: report.storeRepliedAt || null,
    strikeNumber: report.strikeNumber,
    outcome: report.outcome,
    createdAt: report.createdAt,
    store: store ? { ...standingFor(store), municipality: store.municipality || '' } : null,
  };
}

// ---- Stores ----

// POST /api/reports/system — a store reports a problem with the app.
async function createSystemReport(req, res) {
  const reason = req.body?.reason;
  if (!REPORT_REASONS.system.includes(reason)) throw httpError(400, 'INVALID_REPORT_REASON', 'Choose what the problem is about.');
  const note = text(req.body?.note, 600);
  if (note.length < 10) throw httpError(400, 'REPORT_DETAILS_REQUIRED', 'Describe what happened in at least 10 characters.');
  const store = await User.findById(req.user.id).select('storeName name').lean();
  let photoUrl = '';
  if (req.file) {
    try { photoUrl = await uploadImageBuffer(req.file, { folder: 'salbarkain/system-reports' }); }
    catch { throw httpError(503, 'REPORT_PHOTO_UPLOAD_FAILED', 'The screenshot could not be uploaded. Try again without it.'); }
  }
  const report = await Report.create({
    kind: 'system', reason, note, photoUrl, page: text(req.body?.page, 80),
    merchantId: req.user.id, storeName: store?.storeName || store?.name || '',
    reporterId: req.user.id, reporterRole: 'merchant', reporterName: store?.storeName || store?.name || '',
  });
  await notify(req.user.id, { type: 'report_update', title: `We received your report ${reportRef(report._id)}`, body: `${SYSTEM_REASON_LABELS[reason]}: we will review it as soon as possible. You can follow it in My reports.`, link: REPORTS_LINK.merchant });
  res.status(201).json({ success: true, message: RECEIVED_MESSAGE, data: { report: { id: String(report._id), ref: reportRef(report._id), status: report.status } } });
}

// GET /api/reports/mine — everything the signed-in person reported, with where
// each report stands. Stores also get their standing and the team's messages
// about reports on their listings (never who reported them).
async function listMyReports(req, res) {
  const role = req.user.role;
  if (role === 'merchant') {
    const [store, reports] = await Promise.all([
      User.findById(req.user.id).select('verificationStatus confirmedReports suspendedUntil suspendedByReports').lean(),
      Report.find({ merchantId: req.user.id }).sort({ createdAt: -1 }).limit(60).lean(),
    ]);
    const mine = reports.filter((report) => report.kind === 'system').map((report) => ({
      id: String(report._id), ref: reportRef(report._id), kind: 'system', reason: report.reason, reasonLabel: SYSTEM_REASON_LABELS[report.reason], note: report.note,
      page: report.page || '', hasScreenshot: Boolean(report.photoUrl),
      status: report.status, reply: report.reply, messages: (report.messages || []).map((m) => ({ ...m, from: m.from || 'team' })), canReply: true, createdAt: report.createdAt, reviewedAt: report.reviewedAt,
      updatedAt: lastActivity(report), unseen: isUnseen(report),
    }));
    const aboutMe = reports.filter((report) => report.kind === 'listing' && (report.status === 'confirmed' || report.messages?.length)).map((report) => ({
      id: String(report._id), ref: reportRef(report._id), itemName: report.itemName, reasonLabel: LISTING_REASON_LABELS[report.reason], status: report.status,
      strikeNumber: report.strikeNumber, outcome: report.outcome, messages: (report.messages || []).map((m) => ({ ...m, from: m.from || 'team' })), canReply: (report.messages || []).some((m) => (m.from || 'team') === 'team'), reviewedAt: report.reviewedAt, createdAt: report.createdAt,
    }));
    const counts = { total: mine.length, open: mine.filter((report) => report.status === 'open').length, answered: mine.filter((report) => report.status !== 'open').length, unseen: mine.filter((report) => report.unseen).length };
    return res.set('Cache-Control', 'no-store').json({ success: true, data: { standing: standingFor(store), reports: mine, aboutMyListings: aboutMe, counts } });
  }
  // Buyers and NGOs: the listings they reported. The team's private note and the
  // store's strike count stay with the admin team.
  const deviceToken = typeof req.query?.deviceToken === 'string' && /^[a-zA-Z0-9-]{16,100}$/.test(req.query.deviceToken) ? req.query.deviceToken : '';
  if (deviceToken) await linkDeviceReports(req.user, hashIdentifier(deviceToken));
  const reports = await Report.find({ reporterId: req.user.id, kind: 'listing' }).sort({ createdAt: -1 }).limit(60).lean();
  const mine = reports.map((report) => ({
    id: String(report._id), ref: reportRef(report._id), kind: 'listing', reason: report.reason, reasonLabel: LISTING_REASON_LABELS[report.reason], note: report.note,
    itemName: report.itemName, storeName: report.storeName, hasPhoto: Boolean(report.photoUrl),
    status: report.status, createdAt: report.createdAt, reviewedAt: report.reviewedAt, updatedAt: lastActivity(report), unseen: isUnseen(report),
  }));
  const counts = { total: mine.length, open: mine.filter((report) => report.status === 'open').length, answered: mine.filter((report) => report.status !== 'open').length, unseen: mine.filter((report) => report.unseen).length };
  res.set('Cache-Control', 'no-store').json({ success: true, data: { reports: mine, counts } });
}

// POST /api/reports/mine/seen — the person opened their reports, so answers are no longer new.
async function markMyReportsSeen(req, res) {
  const filter = req.user.role === 'merchant' ? { merchantId: req.user.id, kind: 'system' } : { reporterId: req.user.id };
  const result = await Report.updateMany({ ...filter, reviewedAt: { $ne: null } }, { $set: { reporterSeenAt: new Date() } });
  res.json({ success: true, data: { updated: result.modifiedCount || 0 } });
}

// Reports sent from this device without an account (before signing in, or
// before reports were tied to accounts) become this buyer's or NGO's, so they
// show in My reports. Only reports from the last 60 days that nobody owns yet.
async function linkDeviceReports(user, deviceHash, { batchId = null } = {}) {
  if (!deviceHash || !user?.id || !['user', 'ngo'].includes(user.role)) return 0;
  try {
    const account = await User.findById(user.id).select('name organizationName role').lean();
    if (!account) return 0;
    const since = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
    const result = await Report.updateMany(
      { kind: 'listing', reporterDeviceHash: deviceHash, reporterId: null, createdAt: { $gte: since }, ...(batchId ? { batchId } : {}) },
      { $set: { reporterId: account._id, reporterRole: account.role === 'ngo' ? 'ngo' : 'user', reporterName: account.organizationName || account.name || '' } },
    );
    return result.modifiedCount || 0;
  } catch (error) {
    console.error('Linking device reports failed:', error.message);
    return 0;
  }
}

// Called after a buyer or NGO reports a listing (batchController.reportBatch).
// Best-effort: the listing report itself is already saved.
async function recordListingReport({ batch, reason, note, photoUrl, verifiedClaimer, user, deviceHash = '' }) {
  try {
    const store = await User.findById(batch.merchantId).select('storeName name').lean();
    const reporter = user ? await User.findById(user.id).select('name organizationName role').lean() : null;
    const created = await Report.create({
      kind: 'listing', reason, note: text(note, 600), photoUrl: photoUrl || '',
      merchantId: batch.merchantId, storeName: store?.storeName || store?.name || '',
      batchId: batch._id, itemName: batch.itemName || '',
      reporterId: reporter?._id || null, reporterRole: reporter ? (reporter.role === 'ngo' ? 'ngo' : 'user') : 'guest',
      reporterName: reporter ? (reporter.organizationName || reporter.name || '') : '',
      verifiedClaimer: Boolean(verifiedClaimer), reporterDeviceHash: deviceHash || '',
    });
    if (reporter) {
      await notify(reporter._id, { type: 'report_update', title: `We received your report ${reportRef(created._id)}`, body: `About “${batch.itemName || 'a listing'}” from ${store?.storeName || store?.name || 'a store'}. We will review it as soon as possible. Sorry for the inconvenience.`, link: REPORTS_LINK[reporter.role] || '/my-reports' });
    }
  } catch (error) {
    console.error('Report record failed:', error.message);
  }
}

// ---- Admin team ----

// GET /api/admin/reports?status=open|confirmed|dismissed|resolved|all&kind=listing|system|all
async function listReports(req, res) {
  const status = ['open', 'replied', 'confirmed', 'dismissed', 'resolved', 'all'].includes(req.query.status) ? req.query.status : 'open';
  const kind = ['listing', 'system', 'all'].includes(req.query.kind) ? req.query.kind : 'all';
  // "replied": the store answered a team message and is waiting for the team.
  const filter = { ...(status === 'all' ? {} : status === 'replied' ? { storeRepliedAt: { $ne: null } } : { status }), ...(kind === 'all' ? {} : { kind }) };
  const [reports, counts, replied] = await Promise.all([
    Report.find(filter).sort(status === 'replied' ? { storeRepliedAt: -1 } : { createdAt: status === 'open' ? 1 : -1 }).limit(200).lean(),
    Report.aggregate([{ $group: { _id: { status: '$status', kind: '$kind' }, count: { $sum: 1 } } }]),
    Report.countDocuments({ storeRepliedAt: { $ne: null } }),
  ]);
  const storeIds = [...new Set(reports.map((report) => String(report.merchantId)))];
  const stores = storeIds.length ? await User.find({ _id: { $in: storeIds } }).select('storeName name municipality verificationStatus confirmedReports suspendedUntil suspendedByReports').lean() : [];
  const byId = new Map(stores.map((store) => [String(store._id), store]));
  const summary = { open: 0, openListing: 0, openSystem: 0, confirmed: 0, dismissed: 0, resolved: 0, replied };
  for (const row of counts) {
    summary[row._id.status] = (summary[row._id.status] || 0) + row.count;
    if (row._id.status === 'open') summary[row._id.kind === 'system' ? 'openSystem' : 'openListing'] += row.count;
  }
  res.set('Cache-Control', 'no-store').json({ success: true, data: { reports: reports.map((report) => adminView(report, byId.get(String(report.merchantId)))), counts: summary, rules: STRIKES } });
}

async function openReport(id) {
  if (!mongoose.isValidObjectId(id)) throw httpError(404, 'REPORT_NOT_FOUND', 'This report was not found.');
  const report = await Report.findById(id).lean();
  if (!report) throw httpError(404, 'REPORT_NOT_FOUND', 'This report was not found.');
  return report;
}

// POST /api/admin/reports/:id/decision { decision: confirm|dismiss|resolve, note?, reply? }
//  confirm  (listing) — the report counts against the store; the standing rules apply.
//  dismiss  (listing) — not enough to act on; nothing counts.
//  resolve  (system)  — the problem was handled; `reply` is sent to the store.
async function decideReport(req, res) {
  const decision = req.body?.decision;
  const report = await openReport(req.params.id);
  const allowed = report.kind === 'system' ? ['resolve'] : ['confirm', 'dismiss'];
  if (!allowed.includes(decision)) throw httpError(400, 'INVALID_DECISION', report.kind === 'system' ? 'App problems are marked resolved.' : 'Choose confirm or not valid.');
  const note = text(req.body?.note, 300);
  const reply = text(req.body?.reply, 500);
  if (decision === 'resolve' && reply.length < 3) throw httpError(400, 'REPLY_REQUIRED', 'Write a short answer for the store (at least 3 characters).');
  const now = new Date();
  const status = { confirm: 'confirmed', dismiss: 'dismissed', resolve: 'resolved' }[decision];
  // Only an open report can be decided, once: two admins can't count the same report twice.
  const decided = await Report.findOneAndUpdate(
    { _id: report._id, status: 'open' },
    { $set: { status, reviewedBy: req.user.id, reviewedByName: req.user.name || 'Admin', reviewedAt: now, decisionNote: note, storeRepliedAt: null, ...(decision === 'resolve' ? { reply } : {}) } },
    { new: true },
  );
  if (!decided) throw httpError(409, 'REPORT_ALREADY_REVIEWED', 'Another admin already reviewed this report. Refresh to see the outcome.');

  let standing = null;
  if (decision === 'confirm') {
    standing = await applyConfirmedReport(report.merchantId, { itemName: report.itemName, now });
    if (standing) {
      decided.strikeNumber = standing.count; decided.outcome = standing.outcome;
      await decided.save();
    }
  }

  const label = report.kind === 'system' ? `${report.storeName || 'Store'} · app problem` : `${report.storeName || 'Store'} · ${report.itemName || 'listing'}`;
  await recordAdminAction(req, {
    action: { confirm: 'report_confirmed', dismiss: 'report_dismissed', resolve: 'report_resolved' }[decision],
    targetType: 'report', target: report._id, targetLabel: label, reason: note || reply,
    details: { kind: report.kind, reason: report.reason, merchantId: String(report.merchantId), ...(standing ? { confirmedReports: standing.count, outcome: standing.outcome } : {}) },
  });
  if (standing && standing.outcome !== 'warning') {
    await recordAdminAction(req, {
      action: standing.outcome === 'closed' ? 'partner_auto_closed' : 'partner_auto_suspended',
      targetType: 'user', target: report.merchantId, targetLabel: standing.label,
      reason: standing.outcome === 'closed'
        ? `Closed automatically after ${standing.count} confirmed reports.`
        : `Paused automatically for ${STRIKES.pauseDays} days after ${standing.count} confirmed reports, until ${manilaDate(standing.suspendedUntil)}.`,
      details: { confirmedReports: standing.count },
    });
  }

  // Close the loop with the people involved.
  if (decision === 'resolve') {
    await notify(report.merchantId, { type: 'report_update', title: `Your report ${reportRef(report._id)} is resolved`, body: reply, link: REPORTS_LINK.merchant });
  } else if (report.reporterId) {
    const what = report.itemName ? `“${report.itemName}” from ${report.storeName || 'the store'}` : `${report.storeName || 'a store'}`;
    const link = REPORTS_LINK[report.reporterRole] || '/my-reports';
    await notify(report.reporterId, decision === 'confirm'
      ? { type: 'report_update', title: `Thank you, we acted on your report ${reportRef(report._id)}`, body: `We confirmed your report about ${what} and took action with the store.`, link }
      : { type: 'report_update', title: `We reviewed your report ${reportRef(report._id)}`, body: `We looked into your report about ${what} and didn’t find enough to act on this time. Thank you for helping keep food safe.`, link });
  }

  const store = await User.findById(report.merchantId).select('storeName name municipality verificationStatus confirmedReports suspendedUntil suspendedByReports').lean();
  res.json({ success: true, data: { report: adminView(decided.toObject(), store), standing } });
}

// POST /api/admin/reports/:id/message { body } — a note from the admin team to
// the store, saved on the report and sent to the store's bell and phone.
async function messageMerchant(req, res) {
  const body = text(req.body?.body, 500);
  if (body.length < 3) throw httpError(400, 'MESSAGE_REQUIRED', 'Write a message of at least 3 characters.');
  const report = await openReport(req.params.id);
  const store = await User.findOne({ _id: report.merchantId, role: 'merchant', verificationStatus: { $ne: 'deleted' } }).select('storeName name municipality verificationStatus confirmedReports suspendedUntil suspendedByReports').lean();
  if (!store) throw httpError(409, 'STORE_CLOSED', 'This store’s account is closed, so it can’t receive messages.');
  const message = { from: 'team', fromName: 'SalbarKain team', body, sentAt: new Date() };
  const updated = await Report.findByIdAndUpdate(report._id, { $push: { messages: message }, $set: { storeRepliedAt: null } }, { new: true }).lean();
  const about = report.kind === 'system' ? 'your report' : report.itemName ? `“${report.itemName}”` : 'one of your listings';
  await notify(report.merchantId, { type: 'admin_message', title: `Message from the SalbarKain team about ${about}`, body, link: report.kind === 'system' ? REPORTS_LINK.merchant : '/workspace?tab=store' });
  await recordAdminAction(req, {
    action: 'merchant_messaged', targetType: 'user', target: report.merchantId, targetLabel: store.storeName || store.name,
    reason: body.slice(0, 300), details: { reportId: String(report._id) },
  });
  res.json({ success: true, data: { report: adminView(updated, store) } });
}

// GET /api/admin/merchant-ratings — every store with its buyer ratings and standing.
async function merchantRatings(_req, res) {
  const [stores, ratings] = await Promise.all([
    User.find({ role: 'merchant', verificationStatus: { $ne: 'deleted' } }).select('storeName name barangay municipality verificationStatus verified confirmedReports suspendedUntil suspendedByReports storefrontPhotoUrl').lean(),
    Claim.aggregate([
      { $match: { status: 'completed', rating: { $gte: 1, $lte: 5 } } },
      { $group: { _id: '$merchantId', average: { $avg: '$rating' }, total: { $sum: 1 }, low: { $sum: { $cond: [{ $lte: ['$rating', 2] }, 1, 0] } }, latest: { $max: '$reviewedAt' },
        s5: { $sum: { $cond: [{ $eq: ['$rating', 5] }, 1, 0] } }, s4: { $sum: { $cond: [{ $eq: ['$rating', 4] }, 1, 0] } }, s3: { $sum: { $cond: [{ $eq: ['$rating', 3] }, 1, 0] } },
        s2: { $sum: { $cond: [{ $eq: ['$rating', 2] }, 1, 0] } }, s1: { $sum: { $cond: [{ $eq: ['$rating', 1] }, 1, 0] } }, comments: { $sum: { $cond: [{ $gt: [{ $strLenCP: { $ifNull: ['$reviewComment', ''] } }, 0] }, 1, 0] } } } },
    ]),
  ]);
  const byStore = new Map(ratings.map((row) => [String(row._id), row]));
  const rows = stores.map((store) => {
    const rating = byStore.get(String(store._id));
    const status = ['suspended', 'rejected', 'pending'].includes(store.verificationStatus) ? store.verificationStatus : store.verified || store.verificationStatus === 'verified' ? 'verified' : 'pending';
    return {
      id: String(store._id), storeName: store.storeName || store.name, barangay: store.barangay || '', municipality: store.municipality || '',
      photoUrl: store.storefrontPhotoUrl || '', status,
      averageRating: rating ? Math.round(rating.average * 10) / 10 : 0, totalReviews: rating?.total || 0, lowRatings: rating?.low || 0, latestReviewAt: rating?.latest || null,
      // Totals only: admins see how a store is rated, never who rated it or what they wrote.
      breakdown: { 5: rating?.s5 || 0, 4: rating?.s4 || 0, 3: rating?.s3 || 0, 2: rating?.s2 || 0, 1: rating?.s1 || 0 }, withComments: rating?.comments || 0,
      confirmedReports: Number(store.confirmedReports) || 0, suspendedUntil: store.suspendedByReports ? store.suspendedUntil : null,
    };
  });
  res.set('Cache-Control', 'no-store').json({ success: true, data: { stores: rows, rules: STRIKES } });
}

// GET /api/admin/merchant-ratings/:merchantId/reviews — a store's rating totals by star.
// Admins never see who rated a store or the text of a review.
async function merchantReviews(req, res) {
  if (!mongoose.isValidObjectId(req.params.merchantId)) throw httpError(404, 'STORE_NOT_FOUND', 'This store was not found.');
  const breakdown = await Claim.aggregate([
    { $match: { merchantId: new mongoose.Types.ObjectId(req.params.merchantId), status: 'completed', rating: { $gte: 1, $lte: 5 } } },
    { $group: { _id: '$rating', count: { $sum: 1 } } },
  ]);
  const stars = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  breakdown.forEach((row) => { stars[row._id] = row.count; });
  res.set('Cache-Control', 'no-store').json({ success: true, data: { breakdown: stars, total: Object.values(stars).reduce((a, b) => a + b, 0) } });
}

// POST /api/reports/mine/:id/reply { body } — the store answers the team (for example
// to explain what happened). Admins are told, and the report shows "Store replied".
async function replyToTeam(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, 'REPORT_NOT_FOUND', 'This report was not found.');
  const body = text(req.body?.body, 500);
  if (body.length < 3) throw httpError(400, 'MESSAGE_REQUIRED', 'Write a reply of at least 3 characters.');
  const store = await User.findById(req.user.id).select('storeName name').lean();
  const report = await Report.findOne({ _id: req.params.id, merchantId: req.user.id }).lean();
  // Stores can answer messages about their listings, and anything about their own app reports.
  if (!report || (report.kind === 'listing' && !(report.messages || []).some((m) => (m.from || 'team') === 'team'))) throw httpError(404, 'REPORT_NOT_FOUND', 'This report was not found.');
  const now = new Date();
  const message = { from: 'store', fromName: store?.storeName || store?.name || 'Store', body, sentAt: now };
  await Report.updateOne({ _id: report._id }, { $push: { messages: { $each: [message], $slice: -40 } }, $set: { storeRepliedAt: now } });
  const admins = await User.find({ role: 'admin', verificationStatus: 'verified' }).select('_id').limit(50).lean();
  await Promise.all(admins.map((admin) => notify(admin._id, { type: 'report_update', title: `${message.fromName} replied about ${reportRef(report._id)}`, body: body.slice(0, 200), link: '/admin?tab=reports' })));
  res.status(201).json({ success: true, message: 'Reply sent to the SalbarKain team.', data: { message } });
}

// POST /api/admin/reports/:id/reply-read — the team read the store's reply (no answer needed).
async function markReplyRead(req, res) {
  const report = await openReport(req.params.id);
  await Report.updateOne({ _id: report._id }, { $set: { storeRepliedAt: null } });
  res.json({ success: true, data: { id: String(report._id) } });
}

module.exports = { RECEIVED_MESSAGE, reportRef, replyToTeam, markReplyRead, linkDeviceReports, createSystemReport, listMyReports, markMyReportsSeen, recordListingReport, listReports, decideReport, messageMerchant, merchantRatings, merchantReviews, standingFor };
