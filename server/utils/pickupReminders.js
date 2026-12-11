// Reminders before a pickup pass ends: 15 minutes and 5 minutes before, with
// buttons for "On my way", "Need more time" and "Can't make it" on the phone alert.
const Claim = require('../models/Claim');
const { notify } = require('./notify');

const MIN = 60 * 1000;
const passLink = (action) => `/?pass=open${action ? `&passAction=${action}` : ''}`;

async function remind(claim, minutesLeft, field, now) {
  // Claim it first, so two servers never send the same reminder.
  const marked = await Claim.updateOne({ _id: claim._id, [field]: null, status: 'pending' }, { $set: { [field]: now } });
  if (!marked.modifiedCount) return false;
  const item = claim.batchId?.itemName || 'your food';
  const store = claim.merchantId?.storeName || 'the store';
  const canExtend = !claim.buyerExtendedAt && !['awaiting_proof', 'proof_rejected'].includes(claim.paymentStatus);
  await notify(claim.claimantUserId, {
    type: 'pickup_reminder',
    title: `Your pass for ${item} ends in ${minutesLeft} min`,
    body: canExtend
      ? `Pick up at ${store}. Running late? Tap Need more time for 15 more minutes, or Can't make it to release the food.`
      : `Pick up at ${store} before the timer ends, or tap Can't make it to release the food for someone else.`,
    claimId: claim._id,
    link: passLink(),
    actions: [
      { action: 'onway', title: 'On my way', url: passLink('onway') },
      ...(canExtend ? [{ action: 'extend', title: 'Need more time', url: passLink('extend') }] : []),
      { action: 'cancel', title: 'Can’t make it', url: passLink('cancel') },
    ],
  });
  return true;
}

async function sendPickupReminders(now = new Date()) {
  let sent = 0;
  try {
    const soon = await Claim.find({
      status: 'pending', claimantUserId: { $ne: null }, completedAt: null,
      pickupDeadline: { $gt: now, $lte: new Date(now.getTime() + 15 * MIN) },
      $or: [{ reminder15At: null }, { reminder5At: null }],
    }).select('pickupDeadline createdAt claimantUserId paymentStatus buyerExtendedAt reminder15At reminder5At batchId merchantId')
      .populate([{ path: 'batchId', select: 'itemName' }, { path: 'merchantId', select: 'storeName' }])
      .limit(200).lean();
    for (const claim of soon) {
      const left = new Date(claim.pickupDeadline).getTime() - now.getTime();
      if (left <= 5 * MIN && !claim.reminder5At) {
        if (await remind(claim, Math.max(1, Math.round(left / MIN)), 'reminder5At', now)) sent += 1;
        // The 15-minute reminder is no longer useful.
        if (!claim.reminder15At) await Claim.updateOne({ _id: claim._id, reminder15At: null }, { $set: { reminder15At: now } });
      } else if (left > 5 * MIN && !claim.reminder15At && now - new Date(claim.createdAt) > 5 * MIN) {
        // Skip it for a reservation made moments ago with a short window.
        if (await remind(claim, Math.round(left / MIN), 'reminder15At', now)) sent += 1;
      }
    }
  } catch (error) {
    console.error('Pickup reminders failed:', error.message);
  }
  return sent;
}

module.exports = { sendPickupReminders };
