// More time for a pickup, without ever holding food past what is safe or fair:
// never past the listing's pickup cutoff, the food's safe-to-eat time, or the
// store's closing time today.
const Claim = require('../models/Claim');
const Batch = require('../models/Batch');
const User = require('../models/User');
const { nextOccurrence, isOpenNow } = require('./storeHours');

const EXTENSION_MS = 15 * 60 * 1000;
const STORE_EXTENSION_LIMIT = 4; // up to an hour of extra time from the store
const MIN_USEFUL_MS = 60 * 1000; // less than a minute more is not worth offering

// The latest a pickup for this batch may run, and why.
function pickupLimit(batch, store, now = new Date()) {
  const caps = [];
  if (batch?.expiresAt) caps.push({ at: new Date(batch.expiresAt), reason: 'the listing’s pickup cutoff' });
  if (batch?.safeUntil) caps.push({ at: new Date(batch.safeUntil), reason: 'the food’s safe-to-eat time' });
  if (store?.defaultClosingTime && isOpenNow(store.defaultOpeningTime, store.defaultClosingTime, now) !== false) {
    const closing = nextOccurrence(store.defaultClosingTime, now);
    if (closing) caps.push({ at: closing, reason: 'the store’s closing time' });
  }
  caps.sort((a, b) => a.at - b.at);
  return caps[0] || null;
}

// The new deadline for `extraMs` more, capped. null when there is no useful time left to give.
function plannedDeadline(claim, batch, store, now = new Date(), extraMs = EXTENSION_MS) {
  const current = new Date(claim.pickupDeadline);
  const wanted = new Date(Math.max(current.getTime(), now.getTime()) + extraMs);
  const limit = pickupLimit(batch, store, now);
  const until = limit && limit.at < wanted ? limit.at : wanted;
  if (until.getTime() - current.getTime() < MIN_USEFUL_MS) return { until: null, limit };
  return { until, limit, capped: Boolean(limit && limit.at < wanted) };
}

async function loadContext(claim) {
  const [batch, store] = await Promise.all([
    Batch.findById(claim.batchId?._id || claim.batchId).select('expiresAt safeUntil itemName status').lean(),
    User.findById(claim.merchantId?._id || claim.merchantId).select('storeName defaultOpeningTime defaultClosingTime').lean(),
  ]);
  return { batch, store };
}

// Moves the deadline atomically (only if nobody changed the claim meanwhile).
// by: 'buyer' (once), 'store' (up to STORE_EXTENSION_LIMIT), 'auto' (once, paid orders).
async function extendPickup(claim, by, now = new Date()) {
  const { batch, store } = await loadContext(claim);
  const plan = plannedDeadline(claim, batch, store, now);
  if (!plan.until) return { ok: false, reason: 'no_time', limit: plan.limit, batch, store };
  const guard = { _id: claim._id, status: 'pending', pickupDeadline: claim.pickupDeadline };
  const change = { $set: { pickupDeadline: plan.until, reminder15At: null, reminder5At: null } };
  if (by === 'buyer') { guard.buyerExtendedAt = null; change.$set.buyerExtendedAt = now; }
  if (by === 'auto') { guard.autoExtendedAt = null; change.$set.autoExtendedAt = now; }
  if (by === 'store') { guard.$or = [{ storeExtensions: { $lt: STORE_EXTENSION_LIMIT } }, { storeExtensions: null }]; change.$inc = { storeExtensions: 1 }; }
  const updated = await Claim.findOneAndUpdate(guard, change, { returnDocument: 'after' }).lean();
  if (!updated) return { ok: false, reason: 'changed', batch, store };
  return { ok: true, claim: updated, until: plan.until, capped: plan.capped, limit: plan.limit, batch, store };
}

// What the buyer's pass can offer right now.
function extensionInfo(claim, now = new Date()) {
  const awaitingPayment = ['awaiting_proof', 'proof_rejected'].includes(claim.paymentStatus);
  return {
    canExtend: claim.status === 'pending' && !claim.buyerExtendedAt && !awaitingPayment && new Date(claim.pickupDeadline) > now,
    buyerExtended: Boolean(claim.buyerExtendedAt),
    storeExtensions: claim.storeExtensions || 0,
    autoExtended: Boolean(claim.autoExtendedAt),
    onMyWay: Boolean(claim.onMyWayAt),
    minutes: EXTENSION_MS / 60000,
  };
}

const clockLabel = (date) => new Date(date).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' });

module.exports = { EXTENSION_MS, STORE_EXTENSION_LIMIT, pickupLimit, plannedDeadline, extendPickup, extensionInfo, clockLabel };
