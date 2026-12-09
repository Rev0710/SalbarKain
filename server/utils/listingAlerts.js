// "New food posted" alerts. When a store posts a batch, buyers (or, for
// donations, verified NGOs) who keep new-listing alerts on get one in-app
// notification per store, and a phone alert if they turned those on. Several
// posts by one store before the person looks collapse into one notification.
// Like other alerts this never throws: posting a batch must not fail because of it.
const Notification = require('../models/Notification');
const User = require('../models/User');
const { sendPush } = require('./push');
const { unreadTotal } = require('./unread');
const { clip } = require('./notify');

// Prototype scale: at most this many people are alerted per post.
const MAX_RECIPIENTS = 2000;

function peso(value) {
  return `₱${Number(value || 0).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function manilaTime(date) {
  return new Date(date).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' });
}

// Who hears about a post. Buyers only see food they can reserve now, so
// donations and listings still in their 15-minute NGO window go to verified
// NGOs first; buyers hear about a priority listing when the window ends
// (see announcePriorityEnded).
function audienceFilter(batch, audience = 'auto') {
  const base = { newListingAlerts: { $ne: false }, verificationStatus: { $nin: ['suspended', 'rejected', 'deleted'] } };
  const verifiedNgo = { role: 'ngo', $or: [{ verificationStatus: 'verified' }, { verified: true }] };
  if (batch.isDonationOnly && batch.reservedForNgoId) return { ...base, _id: batch.reservedForNgoId, role: 'ngo' };
  if (audience === 'buyers') return { ...base, role: 'user' };
  const ngoFirst = batch.isDonationOnly || (batch.ngoPriorityUntil && new Date(batch.ngoPriorityUntil) > new Date());
  if (ngoFirst) return { ...base, ...verifiedNgo };
  return { ...base, role: { $in: ['user', 'ngo'] } };
}

function listingCopy(batch, storeName, existingCount) {
  const count = existingCount + 1;
  const title = count > 1 ? `${storeName} posted ${count} new listings` : `New at ${storeName}: ${batch.itemName}`;
  const packs = `${batch.remainingQty} ${batch.remainingQty === 1 ? 'pack' : 'packs'}`;
  const price = batch.isDonationOnly ? 'Free for NGOs' : peso(batch.price);
  const priority = batch.ngoPriorityUntil && new Date(batch.ngoPriorityUntil) > new Date() ? ` · NGOs only until ${manilaTime(batch.ngoPriorityUntil)}` : '';
  return { title: clip(title, 120), body: clip(`${batch.itemName} · ${packs} · ${price} · pick up by ${manilaTime(batch.expiresAt)}${priority}`, 240) };
}

async function announceNewListing(batch, merchant, audience = 'auto') {
  try {
    const storeName = merchant?.storeName || merchant?.name || 'A partner store';
    const recipients = await User.find(audienceFilter(batch, audience)).select('_id').limit(MAX_RECIPIENTS).lean();
    if (!recipients.length) return { notified: 0 };
    const ids = recipients.map((row) => row._id);
    // Find each person's unread alert for this store, so repeat posts update it in place.
    const existing = await Notification.find({ userId: { $in: ids }, type: 'new_listing', merchantId: batch.merchantId, readAt: null }).select('userId count').lean();
    const byUser = new Map(existing.map((row) => [String(row.userId), row]));
    const now = new Date();
    const ops = ids.map((userId) => {
      const current = byUser.get(String(userId));
      const copy = listingCopy(batch, storeName, current?.count || 0);
      if (current) return { updateOne: { filter: { _id: current._id, readAt: null }, update: { $set: { ...copy, batchId: batch._id, createdAt: now }, $inc: { count: 1 } } } };
      return { insertOne: { document: { userId, type: 'new_listing', merchantId: batch.merchantId, batchId: batch._id, ...copy, count: 1, createdAt: now } } };
    });
    await Notification.bulkWrite(ops, { ordered: false });
    const first = listingCopy(batch, storeName, 0);
    void sendPush(ids, { ...first, url: `/?batch=${batch._id}`, tag: `listing-${batch.merchantId}`, badge: (userId) => unreadTotal(userId) });
    return { notified: ids.length };
  } catch (error) {
    console.error('New listing alert failed:', error.message);
    return { notified: 0 };
  }
}

// Run by the minute worker: listings whose NGO window just ended are announced to buyers.
async function announcePriorityEnded(now = new Date()) {
  const Batch = require('../models/Batch');
  for (let i = 0; i < 20; i += 1) {
    const batch = await Batch.findOneAndUpdate(
      { status: 'active', isDonationOnly: { $ne: true }, reservedForNgoId: null, remainingQty: { $gt: 0 }, ngoPriorityUntil: { $ne: null, $lte: now }, expiresAt: { $gt: now }, buyersAlertedAt: null },
      { $set: { buyersAlertedAt: now } },
      { new: true },
    ).populate('merchantId', 'storeName name').lean();
    if (!batch) return;
    await announceNewListing({ ...batch, merchantId: batch.merchantId?._id || batch.merchantId }, batch.merchantId, 'buyers');
  }
}

module.exports = { announceNewListing, announcePriorityEnded, audienceFilter, listingCopy };
