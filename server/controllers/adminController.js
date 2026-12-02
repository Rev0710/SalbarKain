const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const mongoose = require('mongoose');
const nodemailer = require('nodemailer');
const cloudinary = require('../config/cloudinary');
const User = require('../models/User');
const Batch = require('../models/Batch');
const Claim = require('../models/Claim');
const ReportReporter = require('../models/ReportReporter');
const ImpactEntry = require('../models/ImpactEntry');
const httpError = require('../utils/httpError');
const { invalidateBatchCache } = require('../utils/cache');
const AdminAuditLog = require('../models/AdminAuditLog');
const { recordAdminAction } = require('../utils/adminAudit');
const { isIloiloLocality, isWithinIloiloBounds } = require('../utils/iloiloPlaces');

const ILOILO_CENTER = [10.7450, 122.5500];
const MUNICIPALITIES = [...require('../utils/iloiloPlaces').ILOILO_LOCALITIES, ...require('../utils/iloiloPlaces').LEGACY_LOCALITIES];
const adminScope = (req) => req.user.assignedMunicipality === 'ALL' || !req.user.assignedMunicipality ? {} : { municipality: req.user.assignedMunicipality };
const jurisdictionName = (req) => req.user.assignedMunicipality === 'ALL' || !req.user.assignedMunicipality
  ? 'All partner areas' : `Municipality of ${req.user.assignedMunicipality}`;
const safeMongoLocation = (path, fallback) => {
  const trimmed = { $trim: { input: { $ifNull: [path, ''] } } };
  return { $cond: [
    { $and: [{ $ne: [trimmed, ''] }, { $ne: [{ $toLower: trimmed }, 'unspecified'] }, { $ne: [{ $toLower: trimmed }, 'iloilo province'] }] },
    trimmed,
    fallback,
  ] };
};
// Completed pickups with no risk flags; only these count toward recognition.
const COUNTS_FOR_RECOGNITION = { 'riskFlags.0': { $exists: false } };
const isPlaceholderBarangay = (path) => ({ $in: [{ $toLower: { $trim: { input: { $ifNull: [path, ''] } } } }, ['', 'unspecified', 'general area']] });
const safeLocationValue = (value, fallback) => typeof value === 'string' && value.trim() && !/^unspecified$/i.test(value.trim()) && !/^iloilo province$/i.test(value.trim()) ? value.trim() : fallback;

async function scopedMerchantIds(req) {
  const scope = adminScope(req);
  if (!Object.keys(scope).length) return null;
  return User.distinct('_id', { role: 'merchant', ...scope });
}

async function backfillScopedImpactEntries(req) {
  const merchantIds = await scopedMerchantIds(req);
  if (merchantIds && merchantIds.length === 0) return;
  const match = { status: 'completed', ...(merchantIds ? { merchantId: { $in: merchantIds } } : {}) };
  const missing = await Claim.aggregate([
    { $match: match },
    { $lookup: { from: ImpactEntry.collection.name, localField: '_id', foreignField: 'claimId', as: 'existingEntry' } },
    { $match: { existingEntry: { $size: 0 } } },
    { $lookup: { from: Batch.collection.name, localField: 'batchId', foreignField: '_id', as: 'batch' } },
    { $unwind: '$batch' },
    { $lookup: { from: User.collection.name, localField: 'merchantId', foreignField: '_id', as: 'merchant' } },
    { $unwind: '$merchant' },
    { $match: adminScope(req).municipality ? { 'merchant.municipality': adminScope(req).municipality } : {} },
    { $project: {
      claimId: '$_id', batchId: 1, merchantId: 1, itemName: '$batch.itemName', storeName: '$merchant.storeName',
      barangay: safeMongoLocation('$merchant.barangay', 'General Area'), municipality: safeMongoLocation('$merchant.municipality', 'Iloilo City'),
      quantity: '$qty', foodKg: { $multiply: ['$qty', 0.5] }, co2eKg: { $multiply: ['$qty', 1.25] }, completedAt: '$updatedAt',
    } },
  ]);
  if (!missing.length) return;
  try { await ImpactEntry.insertMany(missing, { ordered: false }); }
  catch (error) {
    const duplicatesOnly = error.code === 11000 || (error.writeErrors?.length && error.writeErrors.every((item) => item.code === 11000));
    if (!duplicatesOnly) throw error;
  }
}

function adminSafeUser(user) {
  const verificationStatus = ['suspended', 'rejected'].includes(user.verificationStatus)
    ? user.verificationStatus
    : user.verified ? 'verified' : (user.verificationStatus || 'pending');
  return {
    id: user._id.toString(), role: user.role, name: user.name, email: user.email,
    phone: user.phone, storeName: user.storeName, organizationName: user.organizationName,
    category: user.category, address: user.address, location: user.location,
    barangay: safeLocationValue(user.barangay, 'General Area'), municipality: safeLocationValue(user.municipality, 'Iloilo City'),
    storefrontPhotoUrl: user.storefrontPhotoUrl, verificationStatus,
    verifiedAt: user.verifiedAt || user.verificationReviewedAt || null,
    rejectionReason: user.rejectionReason, createdAt: user.createdAt,
    zeroWasteCertified: user.zeroWasteCertified === true,
    hasVerificationDocument: Boolean(user.verificationDocPublicId || user.verificationDocDataUrl),
  };
}

async function aggregateLedger(req, municipality = 'all') {
  const pipeline = [
    { $lookup: { from: User.collection.name, localField: 'merchantId', foreignField: '_id', as: 'merchant' } },
    { $unwind: { path: '$merchant', preserveNullAndEmptyArrays: true } },
    // Each rescue is counted where it happened: the municipality and barangay
    // recorded on the impact entry at pickup time. The store's current profile is
    // used only for old entries saved with a placeholder location.
    { $addFields: {
      resolvedMunicipality: safeMongoLocation('$municipality', safeMongoLocation('$merchant.municipality', 'Iloilo City')),
      resolvedBarangay: { $cond: [isPlaceholderBarangay('$barangay'), safeMongoLocation('$merchant.barangay', 'General Area'), { $trim: { input: '$barangay' } }] },
    } },
  ];
  if (req.user.assignedMunicipality && req.user.assignedMunicipality !== 'ALL') {
    pipeline.push({ $match: { resolvedMunicipality: req.user.assignedMunicipality } });
  }
  if (municipality && municipality !== 'all') pipeline.push({ $match: { resolvedMunicipality: municipality } });
  pipeline.push(
    { $group: {
      _id: { municipality: '$resolvedMunicipality', barangay: '$resolvedBarangay' },
      mealsSaved: { $sum: '$quantity' },
      foodDivertedKg: { $sum: '$foodKg' },
      co2PreventedKg: { $sum: '$co2eKg' },
    } },
    { $project: { _id: 0, municipality: '$_id.municipality', barangay: '$_id.barangay', mealsSaved: 1, foodDivertedKg: 1, co2PreventedKg: 1 } },
    { $sort: { municipality: 1, barangay: 1 } },
  );
  return ImpactEntry.aggregate(pipeline);
}

async function overview(req, res) {
  await backfillScopedImpactEntries(req);
  const scope = adminScope(req);
  const merchantQuery = { role: 'merchant', ...scope };
  const pendingQuery = { role: { $in: ['merchant', 'ngo'] }, verificationStatus: 'pending', ...scope };
  const merchantIds = await scopedMerchantIds(req);
  const flaggedQuery = { status: 'flagged', ...(merchantIds ? { merchantId: { $in: merchantIds } } : {}) };
  const [verifiedMerchantsCount, pendingReviewsCount, flaggedCount, ledger, merchants] = await Promise.all([
    User.countDocuments({ ...merchantQuery, $or: [{ verificationStatus: 'verified' }, { verified: true }] }),
    User.countDocuments(pendingQuery),
    Batch.countDocuments(flaggedQuery),
    aggregateLedger(req),
    User.find({ ...merchantQuery, $or: [{ verificationStatus: 'verified' }, { verified: true }] }).select('storeName municipality barangay location').lean(),
  ]);
  const totals = ledger.reduce((total, row) => ({
    mealsSaved: total.mealsSaved + (Number(row.mealsSaved) || 0),
    foodDivertedKg: total.foodDivertedKg + (Number(row.foodDivertedKg) || 0),
    co2PreventedKg: total.co2PreventedKg + (Number(row.co2PreventedKg) || 0),
  }), { mealsSaved: 0, foodDivertedKg: 0, co2PreventedKg: 0 });
  const ids = merchants.map((merchant) => merchant._id);
  const [stock, rescued] = ids.length ? await Promise.all([
    Batch.aggregate([{ $match: { merchantId: { $in: ids }, status: 'active', expiresAt: { $gt: new Date() }, remainingQty: { $gt: 0 } } }, { $group: { _id: '$merchantId', amount: { $sum: '$remainingQty' } } }]),
    ImpactEntry.aggregate([{ $match: { merchantId: { $in: ids } } }, { $group: { _id: '$merchantId', amount: { $sum: '$quantity' } } }]),
  ]) : [[], []];
  const weightByMerchant = new Map();
  for (const row of stock) weightByMerchant.set(String(row._id), row.amount);
  for (const row of rescued) weightByMerchant.set(String(row._id), (weightByMerchant.get(String(row._id)) || 0) + row.amount * 0.1);
  const heatmap = merchants.flatMap((merchant) => {
    const coordinates = merchant.location?.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length !== 2) return [];
    return [{ type: 'Feature', geometry: { type: 'Point', coordinates }, properties: { storeName: merchant.storeName, municipality: safeLocationValue(merchant.municipality, 'Iloilo City'), barangay: safeLocationValue(merchant.barangay, 'General Area'), weight: weightByMerchant.get(String(merchant._id)) || 1 } }];
  });
  res.set('Cache-Control', 'no-store').json({ success: true, data: {
    jurisdiction: { assignedMunicipality: req.user.assignedMunicipality || 'ALL', label: jurisdictionName(req) },
    kpis: { mealsSaved: totals.mealsSaved, foodDivertedKg: Number(totals.foodDivertedKg.toFixed(2)), co2PreventedKg: Number(totals.co2PreventedKg.toFixed(2)), verifiedMerchantsCount, pendingReviewsCount, flaggedCount },
    heatmap: { type: 'FeatureCollection', features: heatmap }, ledger,
    mapCenter: ILOILO_CENTER,
  } });
}

async function listVerifications(req, res) {
  const status = typeof req.query.status === 'string' ? req.query.status : 'all';
  const statuses = ['pending', 'verified', 'rejected', 'suspended'];
  if (status !== 'all' && !statuses.includes(status)) throw httpError(400, 'INVALID_STATUS_FILTER', 'Choose a valid account status.');
  const statusFilter = status === 'all' ? {} : status === 'pending'
    ? { $or: [{ verificationStatus: 'pending', verified: { $ne: true } }, { verificationStatus: { $exists: false }, verified: { $ne: true } }] }
    : status === 'verified' ? { $or: [{ verificationStatus: 'verified' }, { verificationStatus: { $nin: ['suspended', 'rejected'] }, verified: true }] }
      : { verificationStatus: status };
  const baseQuery = { role: { $in: ['merchant', 'ngo'] }, verificationStatus: { $ne: 'deleted' }, ...adminScope(req) };
  const [users, pendingCount, verifiedCount, rejectedCount, allCount] = await Promise.all([
    User.find({ ...baseQuery, ...statusFilter })
      .select('+verificationDocPublicId +verificationDocFormat +verificationDocDataUrl +verificationDocMimeType +rejectionReason')
      .sort({ createdAt: -1 }).limit(500).lean(),
    User.countDocuments({ ...baseQuery, $or: [{ verificationStatus: 'pending', verified: { $ne: true } }, { verificationStatus: { $exists: false }, verified: { $ne: true } }] }),
    User.countDocuments({ ...baseQuery, $or: [{ verificationStatus: 'verified' }, { verificationStatus: { $nin: ['suspended', 'rejected'] }, verified: true }] }),
    User.countDocuments({ ...baseQuery, verificationStatus: { $in: ['rejected', 'suspended'] } }),
    User.countDocuments(baseQuery),
  ]);
  const merchantIds = users.filter((user) => user.role === 'merchant').map((user) => user._id);
  const merchantRescues = merchantIds.length ? await ImpactEntry.aggregate([
    { $match: { merchantId: { $in: merchantIds }, ...COUNTS_FOR_RECOGNITION } },
    { $group: { _id: '$merchantId', rescues: { $sum: '$quantity' } } },
  ]) : [];
  const rescuesByMerchant = new Map(merchantRescues.map((entry) => [String(entry._id), Number(entry.rescues) || 0]));
  const ngoIds = users.filter((user) => user.role === 'ngo').map((user) => user._id);
  const ngoRescueRows = ngoIds.length ? await Claim.aggregate([
    { $match: { status: 'completed', claimantUserId: { $in: ngoIds }, ...COUNTS_FOR_RECOGNITION } },
    { $group: { _id: '$claimantUserId', rescues: { $sum: { $ifNull: ['$quantity', '$qty'] } } } },
  ]) : [];
  const ngoRescues = new Map(ngoRescueRows.map((row) => [String(row._id), Number(row.rescues) || 0]));
  const applicants = users.map((user) => {
    const output = adminSafeUser(user);
    if (user.role === 'merchant') output.totalRescuesCompleted = rescuesByMerchant.get(String(user._id)) || 0;
    else output.totalRescuesCompleted = ngoRescues.get(String(user._id)) || 0;
    return output;
  });
  res.set('Cache-Control', 'no-store').json({ success: true, data: { applicants, counts: { pending: pendingCount, verified: verifiedCount, rejected: rejectedCount, all: allCount } } });
}

async function getVerificationDocument(req, res) {
  const user = await User.findOne({ _id: req.params.userId, role: { $in: ['merchant', 'ngo'] }, ...adminScope(req) }).select('+verificationDocPublicId +verificationDocFormat +verificationDocDataUrl').lean();
  if (!user || (!user.verificationDocPublicId && !user.verificationDocDataUrl)) throw httpError(404, 'DOCUMENT_NOT_FOUND', 'This applicant has no verification document.');
  try {
    if (user.verificationDocDataUrl) return res.set('Cache-Control', 'private, no-store').json({ success: true, data: { url: user.verificationDocDataUrl, expiresInSeconds: null } });
    const url = cloudinary.utils.private_download_url(user.verificationDocPublicId, user.verificationDocFormat || 'pdf', {
      resource_type: 'raw', type: 'private', expires_at: Math.floor(Date.now() / 1000) + 300,
    });
    res.json({ success: true, data: { url, expiresInSeconds: 300 } });
  } catch {
    throw httpError(503, 'DOCUMENT_UNAVAILABLE', 'The verification document could not be opened right now.');
  }
}

async function reviewVerification(req, res) {
  const { decision } = req.body || {};
  const reason = typeof (req.body?.rejectionReason ?? req.body?.note) === 'string' ? (req.body.rejectionReason ?? req.body.note).trim().slice(0, 300) : '';
  if (!['approve', 'reject', 'suspend'].includes(decision)) throw httpError(400, 'INVALID_DECISION', 'Choose approve, reject, or suspend.');
  if (decision === 'reject' && reason.length < 3) throw httpError(400, 'REJECTION_REASON_REQUIRED', 'Enter a reason of at least 3 characters before rejecting.');
  if (decision === 'suspend' && reason.length < 3) throw httpError(400, 'SUSPENSION_REASON_REQUIRED', 'Enter a reason of at least 3 characters before suspending.');
  // Rejections and suspensions keep their reason so admins (and the partner) can see why.
  const rejectionReason = decision === 'approve' ? '' : reason;
  const filter = { _id: req.params.userId, role: { $in: ['merchant', 'ngo'] }, verificationStatus: { $ne: 'deleted' }, ...adminScope(req) };
  if (decision === 'approve') {
    const application = await User.findOne(filter).select('+verificationDocPublicId +verificationDocDataUrl').lean();
    if (!application) throw httpError(404, 'APPLICANT_NOT_FOUND', 'Partner application was not found.');
    if (!application.verificationDocPublicId && !application.verificationDocDataUrl) throw httpError(409, 'VERIFICATION_DOCUMENT_REQUIRED', 'A verification image or document must be on file before approval.');
  }
  const status = decision === 'approve' ? 'verified' : decision === 'reject' ? 'rejected' : 'suspended';
  const now = new Date();
  const update = { $set: {
    verificationStatus: status, verified: status === 'verified', verificationReviewedAt: now,
    verifiedBy: req.user.id, verifiedAt: now,
  } };
  if (decision === 'approve') update.$unset = { rejectionReason: 1, verificationNote: 1 };
  else { update.$set.rejectionReason = rejectionReason; update.$set.verificationNote = rejectionReason; }
  const user = await User.findOneAndUpdate(filter, update, { new: true, runValidators: true }).select('+rejectionReason');
  if (!user) throw httpError(404, 'APPLICANT_NOT_FOUND', 'Partner application was not found.');
  if (decision === 'suspend' && user.role === 'merchant') {
    await Batch.updateMany({ merchantId: user._id, status: 'active' }, { $set: { status: 'withdrawn' } });
    const pendingNgoClaims = await Claim.aggregate([{ $match: { merchantId: user._id, status: 'pending', isNgoClaim: true, claimantUserId: { $exists: true } } }, { $group: { _id: '$claimantUserId', count: { $sum: 1 } } }]);
    await Claim.updateMany({ merchantId: user._id, status: 'pending' }, { $set: { status: 'recalled' } });
    await Promise.all(pendingNgoClaims.map((row) => User.updateOne({ _id: row._id, role: 'ngo' }, { $inc: { activeNgoClaimCount: -row.count } })));
  }
  invalidateBatchCache();
  await recordAdminAction(req, {
    action: { approve: 'partner_approved', reject: 'partner_rejected', suspend: 'partner_suspended' }[decision],
    targetType: 'user', target: user._id, targetLabel: user.storeName || user.organizationName || user.name,
    targetMunicipality: user.municipality, reason, details: { role: user.role },
  });
  res.json({ success: true, data: { applicant: adminSafeUser(user) } });
}

async function listFlaggedBatches(req, res) {
  const merchantIds = await scopedMerchantIds(req);
  const query = { $or: [{ status: 'flagged' }, { 'reportLogs.0': { $exists: true } }], ...(merchantIds ? { merchantId: { $in: merchantIds } } : {}) };
  const batches = await Batch.find(query).select('+reportLogs').populate('merchantId', 'storeName category address barangay municipality verificationStatus').sort({ updatedAt: -1 }).limit(200).lean();
  res.json({ success: true, data: { batches } });
}

async function reviewFlaggedBatch(req, res) {
  const action = req.body?.action;
  if (!['restore', 'dismiss', 'recall', 'suspend'].includes(action)) throw httpError(400, 'INVALID_FLAGGED_ACTION', 'Choose dismiss, recall, restore, or suspend.');
  const merchantIds = await scopedMerchantIds(req);
  const scope = { _id: req.params.batchId, $or: [{ status: 'flagged' }, { 'reportLogs.0': { $exists: true } }], ...(merchantIds ? { merchantId: { $in: merchantIds } } : {}) };
  const batch = await Batch.findOne(scope).select('+reportLogs merchantId expiresAt safeUntil itemName municipality').lean();
  if (!batch) throw httpError(404, 'FLAGGED_BATCH_NOT_FOUND', 'Flagged listing was not found.');
  if (action === 'restore' || action === 'dismiss') {
    const now = new Date();
    const restored = await Batch.findOneAndUpdate({ ...scope, expiresAt: { $gt: now }, safeUntil: { $gt: now } }, { $set: { status: 'active', reportCount: 0, reportedByDevices: [], spoilageReportCount: 0, spoilageReportedByDevices: [], verifiedSpoilageFlags: 0, verifiedTotalFlags: 0, foodSafetyFlagged: false, reportLogs: (batch.reportLogs || []).map((entry) => ({ ...entry, dismissed: true })) } }, { new: true, runValidators: true });
    if (!restored) throw httpError(409, 'BATCH_NOT_RESTORABLE', 'This batch has expired or passed its food-safety cutoff and cannot be restored.');
    if (action === 'dismiss') {
      const reporterHashes = [...new Set((batch.reportLogs || []).filter((entry) => !entry.dismissed).map((entry) => entry.deviceToken).filter(Boolean))];
      for (const deviceTokenHash of reporterHashes) {
        const reporter = await ReportReporter.findOneAndUpdate({ deviceTokenHash }, { $inc: { falseFlags: 1 }, $setOnInsert: { deviceTokenHash } }, { upsert: true, new: true });
        if (reporter.falseFlags >= 2) await ReportReporter.updateOne({ _id: reporter._id }, { $set: { shadowMuted: true } });
      }
    }
    invalidateBatchCache();
    await recordAdminAction(req, {
      action: action === 'dismiss' ? 'batch_dismissed' : 'batch_restored', targetType: 'batch', target: restored._id,
      targetLabel: restored.itemName, targetMunicipality: restored.municipality,
      details: { reportsCleared: (batch.reportLogs || []).filter((entry) => !entry.dismissed).length },
    });
    return res.json({ success: true, data: { batch: { id: restored._id.toString(), status: restored.status } } });
  }
  if (action === 'recall') {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await Batch.updateOne({ _id: batch._id }, { $set: { status: 'flagged', foodSafetyFlagged: true } }, { session });
        const pendingNgoClaims = await Claim.aggregate([{ $match: { batchId: batch._id, status: 'pending', isNgoClaim: true, claimantUserId: { $exists: true } } }, { $group: { _id: '$claimantUserId', count: { $sum: 1 } } }]).session(session);
        await Claim.updateMany({ batchId: batch._id, status: 'pending' }, { $set: { status: 'recalled' } }, { session });
        for (const row of pendingNgoClaims) await User.updateOne({ _id: row._id, role: 'ngo' }, { $inc: { activeNgoClaimCount: -row.count } }, { session });
      });
    } finally { await session.endSession(); }
    invalidateBatchCache();
    await recordAdminAction(req, {
      action: 'batch_recalled', targetType: 'batch', target: batch._id, targetLabel: batch.itemName,
      targetMunicipality: batch.municipality, details: { reports: (batch.reportLogs || []).length },
    });
    return res.json({ success: true, data: { batch: { id: String(batch._id), status: 'flagged' }, recalled: true } });
  }
  const merchant = await User.findOneAndUpdate({ _id: batch.merchantId, role: 'merchant', ...adminScope(req) }, { $set: { verificationStatus: 'suspended', verified: false, verificationReviewedAt: new Date(), verifiedBy: req.user.id, verifiedAt: new Date() } }, { new: true });
  if (!merchant) throw httpError(404, 'MERCHANT_NOT_FOUND', 'Merchant was not found.');
  await Batch.updateMany({ merchantId: merchant._id, status: 'active' }, { $set: { status: 'withdrawn' } });
  const pendingNgoClaims = await Claim.aggregate([{ $match: { merchantId: merchant._id, status: 'pending', isNgoClaim: true, claimantUserId: { $exists: true } } }, { $group: { _id: '$claimantUserId', count: { $sum: 1 } } }]);
  await Claim.updateMany({ merchantId: merchant._id, status: 'pending' }, { $set: { status: 'recalled' } });
  await Promise.all(pendingNgoClaims.map((row) => User.updateOne({ _id: row._id, role: 'ngo' }, { $inc: { activeNgoClaimCount: -row.count } })));
  invalidateBatchCache();
  await recordAdminAction(req, {
    action: 'merchant_suspended_from_report', targetType: 'user', target: merchant._id, targetLabel: merchant.storeName,
    targetMunicipality: merchant.municipality, details: { batchId: String(batch._id) },
  });
  res.json({ success: true, data: { merchant: { id: merchant._id.toString(), verificationStatus: merchant.verificationStatus } } });
}

async function restoreFlaggedBatch(req, res) {
  req.body = { ...(req.body || {}), action: 'restore' };
  return reviewFlaggedBatch(req, res);
}

function csvCell(value) {
  const text = String(value ?? '').replace(/^[\s]*([=+@-])/, "'$1");
  return `"${text.replace(/"/g, '""')}"`;
}

async function exportMenro(req, res) {
  await backfillScopedImpactEntries(req);
  const municipality = typeof req.query.municipality === 'string' ? req.query.municipality : 'all';
  if (municipality !== 'all' && !MUNICIPALITIES.includes(municipality)) throw httpError(400, 'INVALID_MUNICIPALITY', 'Choose a valid Iloilo municipality or city.');
  if (req.user.assignedMunicipality && req.user.assignedMunicipality !== 'ALL' && municipality !== 'all' && municipality !== req.user.assignedMunicipality) throw httpError(403, 'OUTSIDE_JURISDICTION', 'You can only export MENRO data for your assigned municipality.');
  const ledger = await aggregateLedger(req, municipality);
  const rows = [['municipality', 'barangay', 'rescued_meals', 'food_diverted_kg', 'co2e_prevented_kg'], ...ledger.map((row) => [row.municipality, row.barangay, row.mealsSaved, Number(row.foodDivertedKg).toFixed(2), Number(row.co2PreventedKg).toFixed(2)])];
  const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  res.set({ 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="salbarkain-impact-ledger.csv"' }).type('text/csv').send(csv);
}

async function inviteLguAdmin(req, res) {
  if (req.user.assignedMunicipality !== 'ALL') throw httpError(403, 'PROVINCIAL_ADMIN_REQUIRED', 'Only the SalbarKain admin can invite municipal LGU officers.');
  const { officerName, email, assignedMunicipality } = req.body || {};
  if (typeof officerName !== 'string' || officerName.trim().length < 2 || officerName.trim().length > 100) throw httpError(400, 'INVALID_NAME', 'Enter the officer or office name.');
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw httpError(400, 'INVALID_EMAIL', 'Enter a valid official email address.');
  if (typeof assignedMunicipality !== 'string' || !MUNICIPALITIES.includes(assignedMunicipality)) throw httpError(400, 'INVALID_MUNICIPALITY', 'Choose an Iloilo municipality or city.');

  const emailValue = email.trim().toLowerCase();
  let user = await User.findOne({ email: emailValue }).select('+inviteTokenHash +inviteExpires');
  const isNewOfficer = !user;
  if (user && (user.role !== 'admin' || user.assignedMunicipality === 'ALL' || user.verificationStatus !== 'pending')) {
    throw httpError(409, 'EMAIL_ALREADY_REGISTERED', 'This email belongs to an existing account. Use a new official email address.');
  }

  const inviteToken = crypto.randomBytes(32).toString('hex');
  const inviteTokenHash = crypto.createHash('sha256').update(inviteToken).digest('hex');
  const inviteExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  if (!user) {
    const unusablePasswordHash = await bcrypt.hash(crypto.randomBytes(48).toString('hex'), 12);
    user = new User({ role: 'admin', name: officerName.trim(), email: emailValue, passwordHash: unusablePasswordHash, assignedMunicipality, municipality: assignedMunicipality, barangay: 'Unspecified', address: `${assignedMunicipality}, Iloilo`, location: { type: 'Point', coordinates: [122.55, 10.745] }, verified: false, verificationStatus: 'pending' });
  } else {
    user.name = officerName.trim();
    user.assignedMunicipality = assignedMunicipality;
    user.municipality = assignedMunicipality;
    user.verificationStatus = 'pending';
    user.verified = false;
  }
  user.inviteTokenHash = inviteTokenHash;
  user.inviteExpires = inviteExpires;
  await user.save();

  const clientUrl = (process.env.CLIENT_URL || process.env.CLIENT_ORIGINS?.split(',')[0] || 'http://localhost:5173').trim().replace(/\/+$/, '');
  const inviteUrl = `${clientUrl}/activate-lgu?token=${encodeURIComponent(inviteToken)}`;
  let emailSent = false;
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  if (smtpUser && smtpPass) {
    try {
      const transporter = nodemailer.createTransport({ host: process.env.SMTP_HOST || 'smtp.gmail.com', port: Number(process.env.SMTP_PORT) || 587, secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true', auth: { user: smtpUser, pass: smtpPass } });
      const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
      await transporter.sendMail({
        from: process.env.SMTP_FROM?.trim() || smtpUser,
        to: emailValue,
        subject: 'Official SalbarKain Iloilo LGU admin activation invitation',
        text: `Hello ${officerName.trim()},\n\nThe Iloilo Provincial Super-Admin invited you to administer ${assignedMunicipality}. Activate your account within 24 hours: ${inviteUrl}\n\nIf you were not expecting this invitation, ignore this email.`,
        html: `<div style="font-family:Arial,sans-serif;color:#0F172A;max-width:600px;margin:auto"><p style="color:#15803D;font-weight:bold">SALBARKAIN · ILOILO LGU</p><h1>Municipal admin invitation</h1><p>Hello ${escapeHtml(officerName.trim())},</p><p>The Iloilo Provincial Super-Admin invited you to administer <strong>${escapeHtml(assignedMunicipality)}</strong>.</p><p><a href="${escapeHtml(inviteUrl)}" style="display:inline-block;background:#15803D;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none">Activate LGU account</a></p><p>This single-use link expires in 24 hours. If you were not expecting this invitation, ignore this email.</p></div>`,
      });
      emailSent = true;
    } catch (error) {
      console.error('LGU invite email failed:', { code: error.code || 'SMTP_SEND_FAILED' });
    }
  }
  if (!emailSent) console.info(`[LGU INVITE LINK for ${emailValue}]: ${inviteUrl}`);
  await recordAdminAction(req, {
    action: 'lgu_officer_invited', targetType: 'user', target: user._id, targetLabel: user.name,
    targetMunicipality: assignedMunicipality, details: { emailSent, reinvite: !isNewOfficer },
  });
  res.status(isNewOfficer ? 201 : 200).json({ success: true, data: { officer: { id: user._id.toString(), officerName: user.name, email: user.email, assignedMunicipality, verificationStatus: 'pending', inviteExpires }, inviteUrl, emailSent, message: emailSent ? 'Invite email sent via SMTP.' : 'Email is not available right now. Copy this secure activation link and share it with the officer.' } });
}

async function listLguAdmins(req, res) {
  if (req.user.assignedMunicipality !== 'ALL') throw httpError(403, 'PROVINCIAL_ADMIN_REQUIRED', 'Only the SalbarKain admin can view municipal LGU invitations.');
  const officers = await User.find({ role: 'admin', assignedMunicipality: { $ne: 'ALL' } })
    .select('name email municipality assignedMunicipality verificationStatus verified createdAt inviteExpires')
    .sort({ createdAt: -1 }).limit(200).lean();
  res.set('Cache-Control', 'no-store').json({ success: true, data: { officers: officers.map((officer) => ({ id: String(officer._id), officerName: officer.name, email: officer.email, assignedMunicipality: officer.assignedMunicipality || officer.municipality, verificationStatus: officer.verificationStatus || (officer.verified ? 'verified' : 'pending'), createdAt: officer.createdAt, inviteExpires: officer.inviteExpires || null })) } });
}

async function renewLguInvite(req, res, sendEmail) {
  if (req.user.assignedMunicipality !== 'ALL') throw httpError(403, 'PROVINCIAL_ADMIN_REQUIRED', 'Only the SalbarKain admin can manage municipal LGU invitations.');
  const officer = await User.findOne({ _id: req.params.officerId, role: 'admin', assignedMunicipality: { $ne: 'ALL' }, verificationStatus: 'pending' }).select('+inviteTokenHash +inviteExpires');
  if (!officer) throw httpError(404, 'PENDING_OFFICER_NOT_FOUND', 'A pending municipal LGU invitation was not found.');
  const inviteToken = crypto.randomBytes(32).toString('hex');
  officer.inviteTokenHash = crypto.createHash('sha256').update(inviteToken).digest('hex');
  officer.inviteExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await officer.save();
  const clientUrl = (process.env.CLIENT_URL || process.env.CLIENT_ORIGINS?.split(',')[0] || 'http://localhost:5173').trim().replace(/\/+$/, '');
  const inviteUrl = `${clientUrl}/activate-lgu?token=${encodeURIComponent(inviteToken)}`;
  let emailSent = false;
  if (sendEmail && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim()) {
    try {
      const smtpUser = process.env.SMTP_USER.trim();
      const transporter = nodemailer.createTransport({ host: process.env.SMTP_HOST || 'smtp.gmail.com', port: Number(process.env.SMTP_PORT) || 587, secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true', auth: { user: smtpUser, pass: process.env.SMTP_PASS.trim() } });
      const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
      await transporter.sendMail({
        from: process.env.SMTP_FROM?.trim() || smtpUser, to: officer.email,
        subject: 'Your SalbarKain Iloilo LGU activation link',
        text: `Hello ${officer.name}, your activation link for ${officer.assignedMunicipality} is ${inviteUrl}. It expires in 24 hours.`,
        html: `<div style="font-family:Arial,sans-serif;color:#0F172A"><p style="color:#15803D;font-weight:bold">SALBARKAIN · ILOILO LGU</p><h1>Municipal admin activation</h1><p>Hello ${escapeHtml(officer.name)},</p><p>Your jurisdiction is <strong>${escapeHtml(officer.assignedMunicipality)}</strong>.</p><p><a href="${escapeHtml(inviteUrl)}">Activate your account</a></p><p>This link expires in 24 hours.</p></div>`,
      });
      emailSent = true;
    } catch (error) { console.error('LGU invite resend failed:', { code: error.code || 'SMTP_SEND_FAILED' }); }
  }
  await recordAdminAction(req, {
    action: 'lgu_invite_renewed', targetType: 'user', target: officer._id, targetLabel: officer.name,
    targetMunicipality: officer.assignedMunicipality, details: { emailSent, viaEmail: Boolean(sendEmail) },
  });
  res.set('Cache-Control', 'no-store').json({ success: true, data: { officer: { id: String(officer._id), officerName: officer.name, email: officer.email, assignedMunicipality: officer.assignedMunicipality, inviteExpires: officer.inviteExpires }, inviteUrl, emailSent, message: emailSent ? 'A fresh activation link was emailed.' : 'SMTP is unavailable. Copy and share this fresh activation link.' } });
}

async function createLguActivationLink(req, res) { return renewLguInvite(req, res, false); }
async function resendLguInvite(req, res) { return renewLguInvite(req, res, true); }

async function setLguOfficerStatus(req, res) {
  if (req.user.assignedMunicipality !== 'ALL') throw httpError(403, 'PROVINCIAL_ADMIN_REQUIRED', 'Only the SalbarKain admin can change municipal LGU access.');
  const { status } = req.body || {};
  if (!['verified', 'suspended'].includes(status)) throw httpError(400, 'INVALID_OFFICER_STATUS', 'Choose active or suspended access.');
  const officer = await User.findOne({ _id: req.params.officerId, role: 'admin', assignedMunicipality: { $ne: 'ALL' } }).select('+inviteTokenHash +inviteExpires');
  if (!officer) throw httpError(404, 'OFFICER_NOT_FOUND', 'Municipal LGU admin was not found.');
  if (officer.verificationStatus === 'pending' && status === 'verified') throw httpError(409, 'INVITE_NOT_ACTIVATED', 'This officer must activate their account from the secure invitation first.');
  const previousStatus = officer.verificationStatus;
  officer.verificationStatus = status;
  officer.verified = status === 'verified';
  officer.verificationReviewedAt = new Date();
  officer.verifiedBy = req.user.id;
  officer.verifiedAt = new Date();
  if (status === 'suspended') { officer.inviteTokenHash = null; officer.inviteExpires = null; }
  await officer.save();
  await recordAdminAction(req, {
    action: 'lgu_officer_status_changed', targetType: 'user', target: officer._id, targetLabel: officer.name,
    targetMunicipality: officer.assignedMunicipality, details: { from: previousStatus, to: status },
  });
  res.set('Cache-Control', 'no-store').json({ success: true, data: { officer: { id: String(officer._id), officerName: officer.name, assignedMunicipality: officer.assignedMunicipality, verificationStatus: officer.verificationStatus, verified: officer.verified } } });
}

// Completed packs per verified NGO account, counted from the NGO's own claims
// (not by matching phone numbers), optionally limited to stores in scope.
async function ngoRescueTotals(ngoIds, merchantIds) {
  if (!ngoIds.length) return new Map();
  const rows = await Claim.aggregate([
    { $match: {
      status: 'completed',
      claimantUserId: { $in: ngoIds },
      ...COUNTS_FOR_RECOGNITION,
      ...(merchantIds ? { merchantId: { $in: merchantIds } } : {}),
    } },
    { $group: { _id: '$claimantUserId', rescues: { $sum: { $ifNull: ['$quantity', '$qty'] } } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), Number(row.rescues) || 0]));
}

async function leaderboard(req, res) {
  await backfillScopedImpactEntries(req);
  const scope = adminScope(req);
  const [merchantUsers, ngoUsers] = await Promise.all([
    User.find({ role: 'merchant', ...scope, $or: [{ verificationStatus: 'verified' }, { verified: true }] }).select('storeName municipality barangay zeroWasteCertified').lean(),
    User.find({ role: 'ngo', ...scope, $or: [{ verificationStatus: 'verified' }, { verified: true }] }).select('name organizationName municipality barangay zeroWasteCertified').lean(),
  ]);
  const merchantIds = merchantUsers.map((user) => user._id);
  const merchantTotals = merchantIds.length ? await ImpactEntry.aggregate([
    { $match: { merchantId: { $in: merchantIds }, ...COUNTS_FOR_RECOGNITION } },
    { $group: { _id: '$merchantId', rescues: { $sum: '$quantity' } } },
  ]) : [];
  const merchantRescues = new Map(merchantTotals.map((row) => [String(row._id), Number(row.rescues) || 0]));
  const merchants = merchantUsers.map((merchant) => {
    const rescues = merchantRescues.get(String(merchant._id)) || 0;
    return { id: String(merchant._id), storeName: merchant.storeName, municipality: safeLocationValue(merchant.municipality, 'Iloilo City'), barangay: safeLocationValue(merchant.barangay, 'General Area'), rescues, foodDivertedKg: Number((rescues * 0.5).toFixed(2)), target: 50, zeroWasteCertified: merchant.zeroWasteCertified === true };
  }).sort((a, b) => b.rescues - a.rescues || a.storeName.localeCompare(b.storeName));
  const ngoRescues = await ngoRescueTotals(ngoUsers.map((ngo) => ngo._id), await scopedMerchantIds(req));
  const ngos = ngoUsers.map((ngo) => {
    const rescues = ngoRescues.get(String(ngo._id)) || 0;
    return { id: String(ngo._id), name: ngo.organizationName || ngo.name, municipality: safeLocationValue(ngo.municipality, 'Iloilo City'), barangay: safeLocationValue(ngo.barangay, 'General Area'), rescues, foodDivertedKg: Number((rescues * 0.5).toFixed(2)), target: 100, zeroWasteCertified: ngo.zeroWasteCertified === true };
  }).sort((a, b) => b.rescues - a.rescues || a.name.localeCompare(b.name));
  res.set('Cache-Control', 'no-store').json({ success: true, data: { merchants, ngos } });
}

async function setPartnerCertification(req, res) {
  const certified = req.body?.certified;
  if (typeof certified !== 'boolean') throw httpError(400, 'INVALID_CERTIFICATION', 'Choose whether to issue or revoke the certification.');
  const user = await User.findOne({ _id: req.params.userId, role: { $in: ['merchant', 'ngo'] }, ...adminScope(req), $or: [{ verificationStatus: 'verified' }, { verified: true }] });
  if (!user) throw httpError(404, 'PARTNER_NOT_FOUND', 'Verified partner was not found.');
  let eligibleRescues = null;
  if (certified) {
    if (user.role === 'merchant') {
      const [row] = await ImpactEntry.aggregate([
        { $match: { merchantId: user._id, ...COUNTS_FOR_RECOGNITION } },
        { $group: { _id: null, quantity: { $sum: '$quantity' } } },
      ]);
      eligibleRescues = Number(row?.quantity || 0);
    } else {
      // Counted from this NGO's own completed claims only. (Previously an NGO with
      // no phone number was credited with every rescue in the jurisdiction.)
      eligibleRescues = (await ngoRescueTotals([user._id], await scopedMerchantIds(req))).get(String(user._id)) || 0;
    }
    const threshold = user.role === 'merchant' ? 50 : 100;
    if (eligibleRescues < threshold) throw httpError(409, 'RECOGNITION_THRESHOLD_NOT_MET', `This partner needs at least ${threshold} completed rescue packs.`);
  }
  user.zeroWasteCertified = certified;
  await user.save();
  await recordAdminAction(req, {
    action: 'partner_certification_changed', targetType: 'user', target: user._id,
    targetLabel: user.storeName || user.organizationName || user.name, targetMunicipality: user.municipality,
    details: { certified, eligibleRescues },
  });
  res.json({ success: true, data: { id: user._id.toString(), zeroWasteCertified: user.zeroWasteCertified } });
}

// Fix a partner's location when it was entered wrongly at sign-up (for example a
// barangay saved under the wrong municipality). Verified stores cannot change
// their own municipality, so this is the supported way to correct it. Open
// listings and waiting reservations follow the new location; completed pickups
// keep the location recorded when they happened.
async function correctPartnerLocation(req, res) {
  if (req.user.assignedMunicipality !== 'ALL') throw httpError(403, 'ADMIN_REQUIRED', 'Only the SalbarKain admin can correct partner locations.');
  const { municipality, barangay, address, latitude, longitude } = req.body || {};
  if (!isIloiloLocality(municipality)) throw httpError(400, 'INVALID_MUNICIPALITY', 'Choose a municipality or city in Iloilo.');
  if (typeof barangay !== 'string' || barangay.trim().length < 2 || barangay.trim().length > 100) throw httpError(400, 'INVALID_BARANGAY', 'Enter the barangay name.');
  if (address !== undefined && (typeof address !== 'string' || address.trim().length < 3 || address.trim().length > 300)) throw httpError(400, 'INVALID_ADDRESS', 'Enter a street or landmark address up to 300 characters.');
  const hasPin = latitude !== undefined || longitude !== undefined;
  const lat = Number(latitude); const lng = Number(longitude);
  if (hasPin && !isWithinIloiloBounds(lat, lng)) throw httpError(400, 'INVALID_LOCATION', 'The map pin must be inside Iloilo.');

  const user = await User.findOne({ _id: req.params.userId, role: { $in: ['merchant', 'ngo'] } });
  if (!user) throw httpError(404, 'PARTNER_NOT_FOUND', 'Partner was not found.');
  const before = { municipality: user.municipality, barangay: user.barangay, address: user.address, coordinates: user.location?.coordinates };
  user.municipality = municipality.trim();
  user.barangay = barangay.trim();
  if (address !== undefined) user.address = address.trim();
  if (hasPin) user.location = { type: 'Point', coordinates: [lng, lat] };
  await user.save();
  if (user.role === 'merchant') {
    await Promise.all([
      Batch.updateMany({ merchantId: user._id, status: 'active' }, { $set: { municipality: user.municipality, barangay: user.barangay, address: user.address } }),
      Claim.updateMany({ merchantId: user._id, status: 'pending' }, { $set: { municipality: user.municipality, barangay: user.barangay } }),
    ]);
  }
  invalidateBatchCache();
  await recordAdminAction(req, {
    action: 'partner_location_corrected', targetType: 'user', target: user._id,
    targetLabel: user.storeName || user.organizationName || user.name, targetMunicipality: user.municipality,
    details: { before, after: { municipality: user.municipality, barangay: user.barangay, address: user.address, coordinates: user.location?.coordinates } },
  });
  res.json({ success: true, data: { applicant: adminSafeUser(user) } });
}

// Admin decision history. The Provincial Super-Admin sees every entry; a
// municipal officer sees entries made in, or about partners in, their municipality.
async function listAdminAuditLog(req, res) {
  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
  const jurisdiction = req.user.assignedMunicipality || 'ALL';
  const filter = jurisdiction === 'ALL' ? {} : { $or: [{ actorJurisdiction: jurisdiction }, { targetMunicipality: jurisdiction }] };
  if (typeof req.query.action === 'string' && AdminAuditLog.ADMIN_ACTIONS.includes(req.query.action)) filter.action = req.query.action;
  const entries = await AdminAuditLog.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
  res.set('Cache-Control', 'no-store').json({ success: true, data: { entries: entries.map((entry) => ({
    id: String(entry._id), createdAt: entry.createdAt, action: entry.action,
    actorName: entry.actorName, actorJurisdiction: entry.actorJurisdiction,
    targetType: entry.targetType, targetId: String(entry.targetId), targetLabel: entry.targetLabel,
    targetMunicipality: entry.targetMunicipality, reason: entry.reason, details: entry.details,
  })) } });
}

// Removes a suspended or rejected partner. Personal details, the permit and
// photos are erased and sign-in stops working; past rescues stay in the
// impact ledger as anonymous totals, so barangay statistics do not change.
async function deletePartnerAccount(req, res) {
  if (!mongoose.isValidObjectId(req.params.userId)) throw httpError(400, 'INVALID_PARTNER_ID', 'Partner account ID is invalid.');
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';
  if (reason.length < 3) throw httpError(400, 'DELETION_REASON_REQUIRED', 'Enter a reason of at least 3 characters before deleting.');
  const user = await User.findOne({ _id: req.params.userId, role: { $in: ['merchant', 'ngo'] }, ...adminScope(req) })
    .select('+verificationDocPublicId +verificationDocFormat +storefrontPhotoPublicId');
  if (!user || user.verificationStatus === 'deleted') throw httpError(404, 'PARTNER_NOT_FOUND', 'Partner account was not found.');
  if (!['suspended', 'rejected'].includes(user.verificationStatus)) {
    throw httpError(409, 'SUSPEND_BEFORE_DELETE', 'Suspend or reject this account before deleting it.');
  }
  const openClaims = await Claim.countDocuments({ status: 'pending', $or: [{ merchantId: user._id }, { claimantUserId: user._id }] });
  if (openClaims > 0) {
    throw httpError(409, 'PICKUPS_IN_PROGRESS', `This account still has ${openClaims} pickup${openClaims === 1 ? '' : 's'} in progress. Wait until ${openClaims === 1 ? 'it finishes or expires' : 'they finish or expire'}, then delete.`);
  }

  const label = user.storeName || user.organizationName || user.name;
  const role = user.role;
  const docId = user.verificationDocPublicId;
  const photoId = user.storefrontPhotoPublicId;

  // Nothing of theirs stays listed or held for them.
  if (role === 'merchant') await Batch.updateMany({ merchantId: user._id, status: 'active' }, { $set: { status: 'withdrawn' } });
  if (role === 'ngo') await Batch.updateMany({ reservedForNgoId: user._id }, { $set: { reservedForNgoId: null, reservedUntil: null } });

  const now = new Date();
  user.name = role === 'ngo' ? 'Deleted organization' : 'Deleted store';
  if (role === 'merchant') user.storeName = 'Deleted store';
  if (role === 'ngo') user.organizationName = 'Deleted organization';
  user.email = `deleted-${user._id}@deleted.salbarkain.invalid`;
  user.passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
  user.passwordChangedAt = now;
  user.phone = undefined;
  user.contactNumber = '';
  user.address = 'Removed';
  user.pickupInstructions = '';
  user.storefrontPhotoUrl = undefined;
  user.storefrontPhotoPublicId = undefined;
  user.verificationDocPublicId = undefined;
  user.verificationDocFormat = undefined;
  user.verificationDocDataUrl = '';
  user.verificationDocMimeType = '';
  user.verified = false;
  user.verificationStatus = 'deleted';
  user.zeroWasteCertified = false;
  user.rejectionReason = reason;
  user.verificationNote = reason;
  user.verificationReviewedAt = now;
  await user.save();

  if (docId) await cloudinary.uploader.destroy(docId, { resource_type: 'raw', type: 'private' }).catch(() => {});
  if (photoId) await cloudinary.uploader.destroy(photoId).catch(() => {});
  invalidateBatchCache();
  await recordAdminAction(req, {
    action: 'partner_deleted', targetType: 'user', target: user._id, targetLabel: label,
    targetMunicipality: user.municipality, reason, details: { role },
  });
  res.json({ success: true, message: `${label} was deleted.`, data: { id: user._id.toString() } });
}

module.exports = { deletePartnerAccount, overview, listVerifications, getVerificationDocument, reviewVerification, listFlaggedBatches, reviewFlaggedBatch, restoreFlaggedBatch, exportMenro, inviteLguAdmin, listLguAdmins, createLguActivationLink, resendLguInvite, setLguOfficerStatus, leaderboard, setPartnerCertification, listAdminAuditLog, correctPartnerLocation };
