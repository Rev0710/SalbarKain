const mongoose = require('mongoose');
const Batch = require('../models/Batch');
const Claim = require('../models/Claim');
const User = require('../models/User');
const { invalidateBatchCache } = require('./cache');
const { orderEvent } = require('./orderEvents');

async function expireClaimAndRestore(claimId, now = new Date(), { force = false } = {}) {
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
