const mongoose = require('mongoose');
const Batch = require('../models/Batch');
const Claim = require('../models/Claim');
const User = require('../models/User');
const { invalidateBatchCache } = require('./cache');
const { orderEvent } = require('./orderEvents');
const { extendPickup } = require('./pickupExtension');

async function expireClaimAndRestore(claimId, now = new Date(), { force = false } = {}) {
  // Paid online but running late: hold the order once for 15 more minutes
  // (still within the pickup cutoff, safe-to-eat time and closing time).
  if (!force) {
    const due = await Claim.findOne({ _id: claimId, status: 'pending', pickupDeadline: { $lte: now } })
      .select('pickupDeadline paymentMethod paymentStatus autoExtendedAt batchId merchantId').lean();
    if (due && due.paymentMethod === 'online' && ['proof_submitted', 'payment_confirmed'].includes(due.paymentStatus) && !due.autoExtendedAt) {
      try {
        const held = await extendPickup(due, 'auto', now);
        if (held.ok) {
          invalidateBatchCache();
          await orderEvent(claimId, 'paid_grace', { until: held.until });
          return false;
        }
      } catch (error) {
        console.error('Paid-order grace failed:', error.message);
      }
    }
  }
  const session = await mongoose.startSession();
  let expired = false;
  try {
    await session.withTransaction(async () => {
      const claim = await Claim.findOneAndUpdate(
        { _id: claimId, status: 'pending', ...(force ? {} : { pickupDeadline: { $lte: now } }) },
        { $set: { status: 'expired' } },
        { session, returnDocument: 'after' },
      );
      if (!claim) return;

      await Batch.updateOne(
        { _id: claim.batchId },
        [
          {
            $set: {
              remainingQty: { $min: [{ $add: ['$remainingQty', claim.quantity || claim.qty] }, '$quantity'] },
            },
          },
          {
            $set: {
              status: {
                $cond: [
                  { $or: [{ $lte: ['$expiresAt', now] }, { $lte: [{ $ifNull: ['$safeUntil', '$expiresAt'] }, now] }] },
                  'expired',
                  { $cond: [{ $in: ['$status', ['withdrawn', 'flagged']] }, '$status', 'active'] },
                ],
              },
            },
          },
        ],
        { session },
      );
      if (claim.claimantUserId) await User.updateOne({ _id: claim.claimantUserId, activeNgoClaimCount: { $gt: 0 } }, { $inc: { activeNgoClaimCount: -1 } }, { session });
      expired = true;
    });
  } finally {
    await session.endSession();
  }

  if (expired) {
    invalidateBatchCache();
    // Tell the buyer, and the store too if the buyer had already paid.
    await orderEvent(claimId, 'expired');
  }
  return expired;
}

module.exports = { expireClaimAndRestore };
