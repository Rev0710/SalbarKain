// Store standing: what happens when the admin team confirms a report, and the
// account actions shared with an admin's manual suspend and delete.
//
// Rules (also shown to stores before they apply and in their workspace):
//   1-2 confirmed reports  -> a warning
//   3 confirmed reports    -> the store is paused for 7 days
//   each one after that    -> another 7-day pause
//   9 confirmed reports    -> the account is closed and its personal details erased
// Only reports an admin confirms count, so a few accounts can't take a store down.
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const cloudinary = require('../config/cloudinary');
const User = require('../models/User');
const Batch = require('../models/Batch');
const Claim = require('../models/Claim');
const { invalidateBatchCache } = require('./cache');
const { notify } = require('./notify');

const STRIKES = Object.freeze({ warningsUpTo: 2, pauseAt: 3, closeAt: 9, pauseDays: 7 });
const DAY_MS = 24 * 60 * 60 * 1000;

function outcomeFor(count) {
  if (count >= STRIKES.closeAt) return 'closed';
  if (count >= STRIKES.pauseAt) return 'suspended';
  return 'warning';
}

function manilaDate(date) {
  return new Date(date).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' });
}

// Takes a store's food off the marketplace and cancels its waiting pickups
// (the NGO pass slots they held are released). Used when a store is suspended.
async function pauseMerchantListings(merchantId) {
  await Batch.updateMany({ merchantId, status: 'active' }, { $set: { status: 'withdrawn' } });
  const pendingNgoClaims = await Claim.aggregate([{ $match: { merchantId, status: 'pending', isNgoClaim: true, claimantUserId: { $exists: true } } }, { $group: { _id: '$claimantUserId', count: { $sum: 1 } } }]);
  await Claim.updateMany({ merchantId, status: 'pending' }, { $set: { status: 'recalled' } });
  await Promise.all(pendingNgoClaims.map((row) => User.updateOne({ _id: row._id, role: 'ngo' }, { $inc: { activeNgoClaimCount: -row.count } })));
}

// Closes a partner account: personal details, photos and the permit are erased
// and sign-in is blocked. Past rescues stay counted under "Deleted store" or
// "Deleted organization". `user` must be loaded with the private photo and
// permit fields. Returns the name the account had.
async function erasePartner(user, reason) {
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
  user.suspendedUntil = null;
  user.suspendedByReports = false;
  user.rejectionReason = reason;
  user.verificationNote = reason;
  user.verificationReviewedAt = now;
  await user.save();

  if (docId) await cloudinary.uploader.destroy(docId, { resource_type: 'raw', type: 'private' }).catch(() => {});
  if (photoId) await cloudinary.uploader.destroy(photoId).catch(() => {});
  invalidateBatchCache();
  return label;
}

// Counts one confirmed report against a store and applies the rules above.
// Returns { count, outcome, suspendedUntil, label } or null if the store is gone.
async function applyConfirmedReport(merchantId, { itemName = '', now = new Date() } = {}) {
  const store = await User.findOneAndUpdate(
    { _id: merchantId, role: 'merchant', verificationStatus: { $ne: 'deleted' } },
    { $inc: { confirmedReports: 1 } },
    { new: true },
  ).select('storeName name verificationStatus confirmedReports suspendedUntil suspendedByReports').lean();
  if (!store) return null;
  const count = store.confirmedReports;
  const outcome = outcomeFor(count);
  const label = store.storeName || store.name;
  const about = itemName ? ` about “${itemName}”` : '';

  if (outcome === 'closed') {
    const full = await User.findById(merchantId).select('+verificationDocPublicId +verificationDocFormat +storefrontPhotoPublicId');
    await pauseMerchantListings(full._id);
    await erasePartner(full, `Closed automatically after ${count} confirmed reports.`);
    return { count, outcome, suspendedUntil: null, label };
  }

  if (outcome === 'warning') {
    await notify(merchantId, {
      type: 'account_standing',
      title: `Warning: a report${about} was confirmed`,
      body: `Confirmed reports: ${count} of ${STRIKES.closeAt}. At ${STRIKES.pauseAt}, your store is paused for ${STRIKES.pauseDays} days. See Store › Account standing.`,
    });
    return { count, outcome, suspendedUntil: null, label };
  }

  // A pause an admin set by hand stays as it is (it has no end date); the report still counts.
  if (store.verificationStatus === 'suspended' && !store.suspendedByReports) {
    await notify(merchantId, { type: 'account_standing', title: `A report${about} was confirmed`, body: `Confirmed reports: ${count} of ${STRIKES.closeAt}.` });
    return { count, outcome, suspendedUntil: null, label };
  }
  // Only a store that is live (or already paused by reports) is paused again.
  if (!['verified', 'suspended'].includes(store.verificationStatus)) return { count, outcome: 'warning', suspendedUntil: null, label };

  // A new pause starts now, or when the current one ends if the store is already paused.
  const start = store.suspendedByReports && store.suspendedUntil && new Date(store.suspendedUntil) > now ? new Date(store.suspendedUntil) : now;
  const suspendedUntil = new Date(start.getTime() + STRIKES.pauseDays * DAY_MS);
  const reason = `Paused for ${STRIKES.pauseDays} days after ${count} confirmed reports, until ${manilaDate(suspendedUntil)}.`;
  await User.updateOne({ _id: merchantId }, { $set: {
    verificationStatus: 'suspended', verified: false, suspendedUntil, suspendedByReports: true,
    rejectionReason: reason, verificationNote: reason, verificationReviewedAt: now,
  } });
  await pauseMerchantListings(store._id);
  invalidateBatchCache();
  await notify(merchantId, {
    type: 'account_standing',
    title: `Your store is paused until ${manilaDate(suspendedUntil)}`,
    body: `${count} confirmed reports. Your listings are off the marketplace and open pickups were cancelled. At ${STRIKES.closeAt} confirmed reports the account is closed.`,
  });
  return { count, outcome, suspendedUntil, label };
}

// Run by the expiry worker: stores whose report pause has ended go live again.
async function liftExpiredSuspensions(now = new Date()) {
  const due = await User.find({ role: 'merchant', verificationStatus: 'suspended', suspendedByReports: true, suspendedUntil: { $lte: now } }).select('_id').limit(50).lean();
  for (const { _id } of due) {
    const lifted = await User.findOneAndUpdate(
      { _id, role: 'merchant', verificationStatus: 'suspended', suspendedByReports: true, suspendedUntil: { $lte: now } },
      { $set: { verificationStatus: 'verified', verified: true, suspendedUntil: null, suspendedByReports: false, verificationReviewedAt: now }, $unset: { rejectionReason: 1, verificationNote: 1 } },
      { new: true },
    ).select('confirmedReports').lean();
    if (lifted) {
      await notify(_id, {
        type: 'account_standing',
        title: 'Your store is active again',
        body: `You can post food again. Confirmed reports on your account: ${lifted.confirmedReports} of ${STRIKES.closeAt}.`,
      });
    }
  }
  return due.length;
}

module.exports = { STRIKES, outcomeFor, pauseMerchantListings, erasePartner, applyConfirmedReport, liftExpiredSuspensions, manilaDate };
