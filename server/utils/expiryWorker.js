const Batch = require('../models/Batch');
const Claim = require('../models/Claim');
const { expireClaimAndRestore } = require('./claimExpiry');
const { invalidateBatchCache } = require('./cache');
const { announcePriorityEnded } = require('./listingAlerts');
const { liftExpiredSuspensions } = require('./partnerSanctions');
const { sendPickupReminders } = require('./pickupReminders');

function startExpiryWorker() {
  let running = false;

  async function sweep() {
    if (running) return;
    running = true;
    try {
      const now = new Date();
      const dueClaims = await Claim.find({
        status: 'pending',
        pickupDeadline: { $lte: now },
      }).select('_id').sort({ pickupDeadline: 1 }).limit(100).lean();

      for (const claim of dueClaims) {
        await expireClaimAndRestore(claim._id, now);
      }

      const expiredBatches = await Batch.updateMany(
        { status: { $in: ['active', 'sold_out'] }, $or: [{ expiresAt: { $lte: now } }, { safeUntil: { $lte: now } }] },
        { $set: { status: 'expired' } },
      );
      if (expiredBatches.modifiedCount > 0) invalidateBatchCache();
      // Listings whose 15-minute NGO window ended are announced to buyers.
      await announcePriorityEnded(now);
      // Stores whose 7-day pause from confirmed reports has ended go live again.
      await liftExpiredSuspensions(now);
      // 15 and 5 minutes before a pass ends, the buyer is reminded.
      await sendPickupReminders(now);
    } catch (error) {
      console.error('Expiry sweep failed:', error.message);
    } finally {
      running = false;
    }
  }

  void sweep();
  const timer = setInterval(sweep, 60 * 1000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    while (running) await new Promise((resolve) => setTimeout(resolve, 25));
  };
}

module.exports = { startExpiryWorker };
