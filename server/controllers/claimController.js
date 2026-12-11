const crypto = require('crypto');
const mongoose = require('mongoose');
const Batch = require('../models/Batch');
const { DEFAULT_MAX_PER_BUYER } = require('../models/Batch');
const Claim = require('../models/Claim');
const User = require('../models/User');
const ImpactEntry = require('../models/ImpactEntry');
const httpError = require('../utils/httpError');
const normalizePhone = require('../utils/phone');
const { batchCache, invalidateBatchCache } = require('../utils/cache');
const { expireClaimAndRestore } = require('../utils/claimExpiry');
const { getEffectiveUnitPrice, isFlashDropActive } = require('../utils/pricing');
const { hashIdentifier } = require('../utils/authAudit');
const { guestReservationsAllowed } = require('../utils/features');
const { paymentOptions, onlinePaymentDetails } = require('../utils/payment');
const { uploadPrivateImage, privateImageUrl } = require('../utils/uploadImage');
const { orderEvent } = require('../utils/orderEvents');
const { extendPickup, extensionInfo, clockLabel, EXTENSION_MS, STORE_EXTENSION_LIMIT } = require('../utils/pickupExtension');

const PICKUP_WINDOW_MS = 45 * 60 * 1000;
const MIN_PICKUP_WINDOW_MS = 5 * 60 * 1000;
// Online payment: time to pay and upload proof before the hold is released.
const PAYMENT_WINDOW_MS = 15 * 60 * 1000;
// Payment states in which the buyer has sent money (receipt uploaded).
const PAID_STATUSES = ['proof_submitted', 'payment_confirmed', 'proof_rejected'];
// States in which the buyer can (re)upload a receipt or switch to paying at the store.
const PROOF_NEEDED_STATUSES = ['awaiting_proof', 'proof_rejected'];
const NO_REFUND_MESSAGE = 'Online payments are not refunded through SalbarKain. If you cancel after paying, any refund is up to the store: visit or contact the store directly.';
// Guests on one network may hold at most this many pending passes at once.
// Raise GUEST_PENDING_PER_NETWORK where many people share one connection
// (a venue's Wi-Fi during a demo, a school, or mobile carriers that share IPs).
const MAX_PENDING_GUEST_CLAIMS_PER_NETWORK = Math.max(1, Number.parseInt(process.env.GUEST_PENDING_PER_NETWORK, 10) || 2);
// Pending guest holds on one batch may not exceed this share of the batch
// (never less than one full guest claim), so one person cannot lock it all.
const GUEST_HOLD_SHARE = 0.6;
// Completed pickups with no risk flags; only these count toward certificates.
const COUNTS_FOR_RECOGNITION = { 'riskFlags.0': { $exists: false } };

function guestHoldCap(quantity, perBuyerLimit = DEFAULT_MAX_PER_BUYER) {
  return Math.max(perBuyerLimit, Math.ceil((Number(quantity) || 0) * GUEST_HOLD_SHARE));
}

// Stores see only the last two characters of a pickup code, so they cannot
// complete a handoff without the buyer presenting the full code or QR.
function pickupCodeHint(qrToken) {
  return typeof qrToken === 'string' && qrToken.length >= 2 ? `••••${qrToken.slice(-2)}` : '••••••';
}

function samePhone(left, right) {
  if (!left || !right) return false;
  try { return normalizePhone(left) === normalizePhone(right); } catch { return false; }
}

function validateClaimBody(body, requestedQty) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw httpError(400, 'INVALID_REQUEST', 'Provide claim details.');
  }
  if (!mongoose.isValidObjectId(body.batchId)) {
    throw httpError(400, 'INVALID_BATCH_ID', 'Choose a valid food batch.');
  }
  if (!Number.isInteger(requestedQty) || requestedQty < 1 || requestedQty > 10000) {
    throw httpError(400, 'INVALID_QUANTITY', 'Claim quantity must be a whole number from 1 to 10,000.');
  }
  if (typeof body.buyerName !== 'string' || body.buyerName.trim().length < 2 || body.buyerName.trim().length > 100) {
    throw httpError(400, 'INVALID_NAME', 'Enter a name between 2 and 100 characters.');
  }
  if (typeof body.deviceToken !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(body.deviceToken)) {
    throw httpError(400, 'INVALID_DEVICE_TOKEN', 'Refresh the page and try again with a valid device token.');
  }
  if (body.safetyAcknowledged !== true) throw httpError(400, 'SAFETY_ACK_REQUIRED', 'Confirm that you reviewed the storage and allergen information before reserving food.');
  return {
    batchId: new mongoose.Types.ObjectId(body.batchId),
    qty: requestedQty,
    quantity: requestedQty,
    buyerName: body.buyerName.trim(),
    deviceToken: body.deviceToken,
    phone: normalizePhone(body.phone),
  };
}

function isDuplicateKey(error) {
  return error && error.code === 11000;
}

function normalizeQrToken(value) {
  const token = typeof value === 'string' ? value.trim() : '';
  if (/^[A-HJ-NP-Z2-9]{6}$/i.test(token)) return token.toUpperCase();
  if (/^[a-f0-9]{64}$/i.test(token)) return token.toLowerCase();
  return null;
}

async function generateUniquePickupCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const bytes = crypto.randomBytes(6);
    const token = [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
    if (!(await Claim.exists({ qrToken: token }))) return token;
  }
  throw httpError(503, 'PICKUP_CODE_UNAVAILABLE', 'A pickup code could not be generated. Please try again.');
}

// The reservation belongs to the device that made it and, when signed in, to the
// buyer or NGO account, so the same account can manage it from any device.
function ownerFilter(req, deviceToken) {
  if (['user', 'ngo'].includes(req.user?.role)) {
    return { $or: [{ deviceToken }, { claimantUserId: new mongoose.Types.ObjectId(req.user.id) }] };
  }
  return { deviceToken };
}

async function createClaim(req, res) {
  const quantityField = req.body?.quantity ?? req.body?.qty;
  const requestedQty = Math.max(1, Number.parseInt(quantityField, 10) || 1);
  if (!req.user && !guestReservationsAllowed()) {
    throw httpError(401, 'ACCOUNT_REQUIRED', 'Sign in or create a free account to reserve food.');
  }
  if (req.user && ['merchant', 'admin'].includes(req.user.role)) {
    throw httpError(403, 'PARTNER_CANNOT_RESERVE', 'Store and admin accounts cannot reserve food. Sign out to reserve as a buyer.');
  }
  const verifiedNgoBuyer = req.user?.role === 'ngo' && (req.user.verificationStatus === 'verified' || req.user.verified === true);
  const input = validateClaimBody(req.body, requestedQty);
  const requestedPayment = req.body?.paymentMethod;
  if (requestedPayment !== undefined && !['store', 'online'].includes(requestedPayment)) {
    throw httpError(400, 'INVALID_PAYMENT_METHOD', 'Choose to pay at the store or online.');
  }
  // A signed-in resident's reservations are tied to their account.
  const residentId = req.user?.role === 'user' ? req.user.id : null;
  const creatorIpHash = hashIdentifier(req.ip);
  const session = await mongoose.startSession();
  const qrToken = await generateUniquePickupCode();
  const now = new Date();
  let pickupDeadline = new Date(now.getTime() + PICKUP_WINDOW_MS);
  let createdClaim;
  let createdPayment = null;
  let canPayAtStore = true;

  try {
    if (verifiedNgoBuyer) {
      const overdueClaims = await Claim.find({ claimantUserId: req.user.id, status: 'pending', pickupDeadline: { $lte: now } }).select('_id').lean();
      for (const overdue of overdueClaims) await expireClaimAndRestore(overdue._id, now);
    }
    await session.withTransaction(async () => {
      const existing = await Claim.findOne({
        status: 'pending',
        isNgoClaim: false,
        $or: [{ deviceToken: input.deviceToken }, { phone: input.phone }, ...(residentId ? [{ claimantUserId: new mongoose.Types.ObjectId(residentId) }] : [])],
      }).session(session).select('_id').lean();
      if (existing) {
        throw httpError(409, 'ACTIVE_CLAIM_EXISTS', 'You already have a pending pickup. Complete or wait for it to expire before claiming another batch.');
      }

      const candidateBatch = await Batch.findById(input.batchId).session(session).select('itemName merchantId quantity maxPerBuyer isDonationOnly ngoPriorityUntil reservedForNgoId reservedUntil expiresAt safeUntil price originalPrice retailValue isFlashDropEnabled status').lean();
      if (candidateBatch?.status === 'flagged') throw httpError(410, 'BATCH_RECALLED', 'This listing is under a food safety review and cannot be claimed.');
      const merchant = candidateBatch && await User.findOne({ _id: candidateBatch.merchantId, role: 'merchant', $or: [{ verificationStatus: 'verified' }, { verified: true }] }).session(session).select('_id municipality barangay phone contactNumber paymentSettings').lean();
      if (!merchant) throw httpError(404, 'BATCH_UNAVAILABLE', 'This batch is not currently available.');
      if (new Date(candidateBatch.expiresAt) <= now || new Date(candidateBatch.safeUntil || candidateBatch.expiresAt) <= now) throw httpError(410, 'BATCH_EXPIRED', 'This food batch is past its safe pickup window.');
      // A store cannot reserve its own food with its own registered number.
      if (samePhone(input.phone, merchant.phone) || samePhone(input.phone, merchant.contactNumber)) {
        throw httpError(403, 'STORE_CANNOT_RESERVE_OWN', 'This mobile number belongs to the store. Stores cannot reserve their own listings.');
      }
      // The pass never outlives the batch's pickup cutoff or food-safety time.
      const batchCutoff = Math.min(new Date(candidateBatch.expiresAt).getTime(), new Date(candidateBatch.safeUntil || candidateBatch.expiresAt).getTime());
      pickupDeadline = new Date(Math.min(now.getTime() + PICKUP_WINDOW_MS, batchCutoff));
      if (pickupDeadline.getTime() - now.getTime() < MIN_PICKUP_WINDOW_MS) {
        throw httpError(410, 'PICKUP_WINDOW_TOO_SHORT', 'This batch closes in less than 5 minutes, so there is not enough time to reserve and pick it up.');
      }
      const verifiedNgo = verifiedNgoBuyer;
      // Each store sets how many packs one buyer may take per pickup.
      const perBuyerLimit = Number.isInteger(candidateBatch.maxPerBuyer) && candidateBatch.maxPerBuyer > 0 ? candidateBatch.maxPerBuyer : DEFAULT_MAX_PER_BUYER;
      if (!verifiedNgo && requestedQty > perBuyerLimit) {
        throw httpError(400, 'QUANTITY_LIMIT_EXCEEDED', `This store allows up to ${perBuyerLimit} ${perBuyerLimit === 1 ? 'pack' : 'packs'} per buyer.`);
      }
      if (!verifiedNgo) {
        // Guests have no account, so their holds are capped per network.
        // Signed-in residents are already limited to one pending pickup per
        // account, so people on shared Wi-Fi are not blocked by each other.
        if (creatorIpHash && !req.user) {
          const pendingOnNetwork = await Claim.countDocuments({ status: 'pending', isNgoClaim: false, creatorIpHash, pickupDeadline: { $gt: now } }).session(session);
          if (pendingOnNetwork >= MAX_PENDING_GUEST_CLAIMS_PER_NETWORK) {
            throw httpError(429, 'NETWORK_HOLD_LIMIT', 'Too many active pickups were reserved from this network. Complete or cancel one before reserving another.');
          }
        }
        const [held] = await Claim.aggregate([
          { $match: { batchId: input.batchId, status: 'pending', isNgoClaim: false, pickupDeadline: { $gt: now } } },
          { $group: { _id: null, qty: { $sum: { $ifNull: ['$quantity', '$qty'] } } } },
        ]).session(session);
        if ((Number(held?.qty) || 0) + requestedQty > guestHoldCap(candidateBatch.quantity, perBuyerLimit)) {
          throw httpError(409, 'GUEST_HOLD_LIMIT', 'The remaining packs are already reserved by other neighbors. Check again after their pickup window.');
        }
      }
      if (verifiedNgo) {
        const reservedNgoSlot = await User.findOneAndUpdate(
          { _id: req.user.id, role: 'ngo', $or: [{ verificationStatus: 'verified' }, { verified: true }], activeNgoClaimCount: { $lt: 3 } },
          { $inc: { activeNgoClaimCount: 1 } },
          { session, returnDocument: 'after' },
        ).select('_id');
        if (!reservedNgoSlot) throw httpError(409, 'NGO_ACTIVE_PASS_LIMIT', 'Verified NGOs can keep up to three active pickup passes at a time.');
      }
      if (candidateBatch.isDonationOnly && !verifiedNgo) throw httpError(403, 'NGO_VERIFICATION_REQUIRED', 'Only a verified NGO or shelter can claim a donation-only batch.');
      // A direct donation is held for the NGO the store chose until reservedUntil.
      if (candidateBatch.reservedForNgoId && candidateBatch.reservedUntil && new Date(candidateBatch.reservedUntil) > now
        && !(verifiedNgo && String(candidateBatch.reservedForNgoId) === String(req.user.id))) {
        throw httpError(403, 'RESERVED_FOR_NGO', `The store donated this batch to another NGO. It opens to all verified NGOs at ${new Date(candidateBatch.reservedUntil).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' })} if they do not claim it.`);
      }
      if (candidateBatch.ngoPriorityUntil && candidateBatch.ngoPriorityUntil > now && !verifiedNgo) {
        throw httpError(403, 'NGO_PRIORITY_ACTIVE', 'This batch is in its 15-minute NGO priority window. Verified NGOs can claim it first.');
      }

      // How this buyer pays. Free pickups need no payment; otherwise the method
      // must be one the store accepts (stores that never set this up take
      // payment at the store).
      const options = paymentOptions(merchant);
      const freePickup = getEffectiveUnitPrice(candidateBatch, now, { verifiedNgo }) * requestedQty === 0;
      let paymentMethod = 'free';
      if (!freePickup) {
        paymentMethod = requestedPayment || (options.payAtStore ? 'store' : 'online');
        if (paymentMethod === 'online' && !options.payOnline) throw httpError(400, 'PAYMENT_METHOD_UNAVAILABLE', 'This store does not accept online payment. Choose to pay at the store.');
        if (paymentMethod === 'online' && req.body?.refundPolicyAccepted !== true) throw httpError(400, 'REFUND_POLICY_REQUIRED', `Confirm that you understand the no-refund policy before paying online. ${NO_REFUND_MESSAGE}`);
        if (paymentMethod === 'store' && !options.payAtStore) throw httpError(400, 'PAYMENT_METHOD_UNAVAILABLE', 'This store only accepts online payment before pickup.');
      }
      createdPayment = paymentMethod === 'online' ? onlinePaymentDetails(merchant) : null;
      canPayAtStore = options.payAtStore;
      // Paying online: the pass first shows the store's QR. The hold lasts
      // only the payment window; uploading proof extends it to the full window.
      const fullPickupDeadline = pickupDeadline;
      if (paymentMethod === 'online') pickupDeadline = new Date(Math.min(now.getTime() + PAYMENT_WINDOW_MS, fullPickupDeadline.getTime()));

      const batch = await Batch.findOneAndUpdate(
        {
          _id: input.batchId,
          remainingQty: { $gte: requestedQty },
          status: 'active',
          expiresAt: { $gt: now },
          $or: [{ safeUntil: { $gt: now } }, { safeUntil: { $exists: false } }],
        },
        { $inc: { remainingQty: -requestedQty } },
        { session, returnDocument: 'after' },
      );

      if (!batch) {
        throw httpError(409, 'BATCH_UNAVAILABLE', 'This batch has expired or does not have enough portions remaining.');
      }
      if (batch.remainingQty === 0) {
        await Batch.updateOne({ _id: batch._id, status: 'active', remainingQty: 0 }, { $set: { status: 'sold_out' } }, { session });
      }
      const flashActive = isFlashDropActive(candidateBatch, now);
      const priceAtClaim = getEffectiveUnitPrice(candidateBatch, now, { verifiedNgo });
      const unitSavings = candidateBatch.retailValue != null ? Math.max(0, Number(candidateBatch.retailValue) - priceAtClaim) : candidateBatch.originalPrice != null ? Math.max(0, Number(candidateBatch.originalPrice) - priceAtClaim) : 0;
      const totalPrice = Number((priceAtClaim * requestedQty).toFixed(2));
      const claim = new Claim({
        qrToken,
        batchId: batch._id,
        merchantId: batch.merchantId,
        municipality: merchant.municipality && !/^unspecified$/i.test(merchant.municipality) ? merchant.municipality : 'Iloilo City',
        barangay: merchant.barangay && !/^unspecified$/i.test(merchant.barangay) ? merchant.barangay : 'General Area',
        qty: requestedQty,
        quantity: requestedQty,
        buyerName: input.buyerName,
        deviceToken: input.deviceToken,
        phone: input.phone,
        ...(verifiedNgo ? { claimantUserId: req.user.id, isNgoClaim: true } : residentId ? { claimantUserId: residentId } : {}),
        safetyAcknowledged: true,
        ...(creatorIpHash ? { creatorIpHash } : {}),
        priceAtClaim,
        totalPrice,
        paymentMethod,
        paymentStatus: paymentMethod === 'online' ? 'awaiting_proof' : 'not_required',
        refundPolicyAcceptedAt: paymentMethod === 'online' ? now : null,
        fullPickupDeadline,
        estimatedSavings: Number((unitSavings * requestedQty).toFixed(2)),
        pickupDeadline,
        status: 'pending',
      });
      await claim.save({ session });
      createdClaim = claim;
    });
  } catch (error) {
    if (isDuplicateKey(error)) {
      throw httpError(409, 'ACTIVE_CLAIM_EXISTS', 'You already have a pending pickup. Complete or wait for it to expire before claiming another batch.');
    }
    throw error;
  } finally {
    await session.endSession();
  }

  invalidateBatchCache();
  // Tell the store about the new reservation.
  await orderEvent(createdClaim._id, 'created');
  res.status(201).json({
    success: true,
    data: {
      claim: {
        id: createdClaim._id.toString(),
        qrToken: createdClaim.qrToken,
        batchId: createdClaim.batchId.toString(),
        qty: createdClaim.qty,
        quantity: createdClaim.quantity || createdClaim.qty,
        buyerName: createdClaim.buyerName,
        pickupDeadline: createdClaim.pickupDeadline,
        status: createdClaim.status,
        priceAtClaim: createdClaim.priceAtClaim,
        totalPrice: createdClaim.totalPrice,
        paymentMethod: createdClaim.paymentMethod,
        paymentStatus: createdClaim.paymentStatus,
        // The store's QR and account, only for a buyer who chose to pay online.
        ...(createdPayment ? { payment: createdPayment, canPayAtStore } : {}),
      },
    },
  });
}

async function cancelClaim(req, res) {
  const qrToken = normalizeQrToken(req.params.qrToken);
  const deviceToken = req.body?.deviceToken;
  if (!qrToken) throw httpError(404, 'CLAIM_NOT_FOUND', 'Pickup pass was not found.');
  if (typeof deviceToken !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(deviceToken)) {
    throw httpError(400, 'INVALID_DEVICE_TOKEN', 'This device could not verify the pickup pass.');
  }

  const session = await mongoose.startSession();
  const now = new Date();
  let result;
  let cancelledClaimId = null;
  try {
    await session.withTransaction(async () => {
      const owner = ownerFilter(req, deviceToken);
      // After paying online, cancelling needs an explicit "no refund" confirmation.
      const acknowledgedNoRefund = req.body?.acknowledgeNoRefund === true;
      const claim = await Claim.findOneAndUpdate(
        { qrToken, ...owner, status: 'pending', pickupDeadline: { $gt: now }, ...(acknowledgedNoRefund ? {} : { paymentStatus: { $nin: PAID_STATUSES } }) },
        [{ $set: { status: 'cancelled', cancelledAfterPayment: { $in: [{ $ifNull: ['$paymentStatus', 'not_required'] }, PAID_STATUSES] } } }],
        { session, returnDocument: 'after' },
      ).select('+qrToken').lean();

      if (!claim) {
        const existing = await Claim.findOne({ qrToken, ...owner }).session(session).select('status pickupDeadline paymentStatus').lean();
        if (!existing) throw httpError(404, 'CLAIM_NOT_FOUND', 'Pickup pass was not found on this device.');
        if (existing.status === 'cancelled') { result = { status: 'cancelled', alreadyCancelled: true }; return; }
        if (existing.status === 'pending' && new Date(existing.pickupDeadline) > now && PAID_STATUSES.includes(existing.paymentStatus) && !acknowledgedNoRefund) {
          throw httpError(409, 'NO_REFUND_ACKNOWLEDGEMENT_REQUIRED', `You already sent payment for this reservation. ${NO_REFUND_MESSAGE}`);
        }
        if (existing.status === 'pending' && new Date(existing.pickupDeadline) <= now) throw httpError(410, 'PICKUP_PASS_EXPIRED', 'This pickup pass has already expired.');
        throw httpError(409, 'CLAIM_NOT_PENDING', 'Only a pending pickup reservation can be cancelled.');
      }

      await Batch.updateOne(
        { _id: claim.batchId },
        [
          { $set: { remainingQty: { $min: [{ $add: [{ $ifNull: ['$remainingQty', 0] }, claim.quantity || claim.qty] }, '$quantity'] } } },
          { $set: { status: {
            $cond: [
              { $or: [{ $lte: ['$expiresAt', now] }, { $lte: [{ $ifNull: ['$safeUntil', '$expiresAt'] }, now] }] },
              'expired',
              { $cond: [{ $in: ['$status', ['withdrawn', 'flagged']] }, '$status', 'active'] },
            ],
          } } },
        ],
        { session },
      );
      if (claim.claimantUserId) await User.updateOne({ _id: claim.claimantUserId, activeNgoClaimCount: { $gt: 0 } }, { $inc: { activeNgoClaimCount: -1 } }, { session });
      cancelledClaimId = claim._id;
      result = { status: 'cancelled', alreadyCancelled: false, cancelledAfterPayment: Boolean(claim.cancelledAfterPayment) };
    });
  } finally {
    await session.endSession();
  }

  if (!result?.alreadyCancelled) invalidateBatchCache();
  if (cancelledClaimId) await orderEvent(cancelledClaimId, 'cancelled');
  res.json({ success: true, data: result });
}

// The buyer's own pending online-payment reservation, found by pickup code
// plus this device (or their resident account), still inside its payment window.
async function findAwaitingPayment(req) {
  const qrToken = normalizeQrToken(req.params.qrToken);
  const deviceToken = req.body?.deviceToken;
  if (!qrToken) throw httpError(404, 'CLAIM_NOT_FOUND', 'Pickup pass was not found.');
  if (typeof deviceToken !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(deviceToken)) {
    throw httpError(400, 'INVALID_DEVICE_TOKEN', 'This device could not verify the pickup pass.');
  }
  const owner = ownerFilter(req, deviceToken);
  const claim = await Claim.findOne({ qrToken, ...owner }).select('status paymentMethod paymentStatus pickupDeadline fullPickupDeadline merchantId').lean();
  if (!claim) throw httpError(404, 'CLAIM_NOT_FOUND', 'Pickup pass was not found on this device.');
  const now = new Date();
  if (claim.status === 'pending' && claim.pickupDeadline <= now) {
    await expireClaimAndRestore(claim._id, now);
    throw httpError(410, 'PAYMENT_WINDOW_ENDED', 'The time to pay for this reservation ran out, so the food went back on sale. Reserve again if it is still available.');
  }
  if (claim.status !== 'pending') throw httpError(409, 'CLAIM_NOT_PENDING', 'This reservation is no longer active.');
  if (!PROOF_NEEDED_STATUSES.includes(claim.paymentStatus)) throw httpError(409, 'PAYMENT_ALREADY_SETTLED', 'This reservation does not need a payment proof any more.');
  return { claim, now, owner, qrToken };
}

// Paid online: the buyer uploads the receipt, which unlocks their pickup code
// and extends the hold to the normal pickup window.
async function submitPaymentProof(req, res) {
  if (!req.file) throw httpError(400, 'PAYMENT_PROOF_REQUIRED', 'Attach a screenshot of your payment receipt.');
  const reference = typeof req.body?.reference === 'string' ? req.body.reference.trim() : '';
  if (reference.length > 40 || (reference && !/^[A-Za-z0-9 \-]+$/.test(reference))) {
    throw httpError(400, 'INVALID_PAYMENT_REFERENCE', 'The reference number can only have letters, numbers, spaces and dashes (up to 40).');
  }
  const { claim, now, owner, qrToken } = await findAwaitingPayment(req);
  const proof = await uploadPrivateImage(req.file, 'salbarkain/payment-proofs');
  const updated = await Claim.findOneAndUpdate(
    { _id: claim._id, ...owner, status: 'pending', paymentStatus: { $in: PROOF_NEEDED_STATUSES }, pickupDeadline: { $gt: now } },
    { $set: {
      paymentStatus: 'proof_submitted', paymentProof: proof, paymentReference: reference, paymentSubmittedAt: now, paymentReviewedAt: null, paymentReviewNote: '',
      pickupDeadline: claim.fullPickupDeadline && claim.fullPickupDeadline > claim.pickupDeadline ? claim.fullPickupDeadline : claim.pickupDeadline,
    } },
    { returnDocument: 'after' },
  ).select('status paymentStatus paymentReference pickupDeadline').lean();
  if (!updated) throw httpError(409, 'CLAIM_NOT_PENDING', 'This reservation changed while uploading. Check your pickup pass.');
  await orderEvent(claim._id, 'proof');
  res.json({ success: true, data: { qrToken, status: updated.status, paymentStatus: updated.paymentStatus, paymentReference: updated.paymentReference, pickupDeadline: updated.pickupDeadline } });
}

// Chose online but would rather pay at the counter (only if the store accepts it).
async function payAtStoreInstead(req, res) {
  const { claim, now, owner, qrToken } = await findAwaitingPayment(req);
  const merchant = await User.findById(claim.merchantId).select('paymentSettings').lean();
  if (!paymentOptions(merchant).payAtStore) throw httpError(409, 'PAYMENT_METHOD_UNAVAILABLE', 'This store only accepts online payment before pickup.');
  const updated = await Claim.findOneAndUpdate(
    { _id: claim._id, ...owner, status: 'pending', paymentStatus: { $in: PROOF_NEEDED_STATUSES }, pickupDeadline: { $gt: now } },
    { $set: {
      paymentMethod: 'store', paymentStatus: 'not_required',
      pickupDeadline: claim.fullPickupDeadline && claim.fullPickupDeadline > claim.pickupDeadline ? claim.fullPickupDeadline : claim.pickupDeadline,
    } },
    { returnDocument: 'after' },
  ).select('status paymentMethod paymentStatus pickupDeadline').lean();
  if (!updated) throw httpError(409, 'CLAIM_NOT_PENDING', 'This reservation changed. Check your pickup pass.');
  res.json({ success: true, data: { qrToken, status: updated.status, paymentMethod: updated.paymentMethod, paymentStatus: updated.paymentStatus, pickupDeadline: updated.pickupDeadline } });
}

async function verifyClaim(req, res) {
  const qrToken = normalizeQrToken(req.params.qrToken);
  if (!qrToken) {
    throw httpError(404, 'CLAIM_NOT_FOUND', 'Pickup pass was not found.');
  }

  const claim = await Claim.findOne({ qrToken }).select('+qrToken +creatorIpHash');
  if (!claim || claim.merchantId.toString() !== req.user.id) {
    throw httpError(404, 'CLAIM_NOT_FOUND', 'Pickup pass was not found.');
  }
  if (claim.status !== 'pending') {
    throw httpError(409, 'CLAIM_NOT_PENDING', 'This pickup pass is no longer pending.');
  }

  const now = new Date();
  if (now >= claim.pickupDeadline) {
    await expireClaimAndRestore(claim._id, now);
    throw httpError(410, 'PICKUP_PASS_EXPIRED', 'This pickup pass has expired.');
  }

  if (!(req.user.verificationStatus === 'verified' || req.user.verified)) throw httpError(403, 'VERIFICATION_REQUIRED', 'A verified merchant account is required to redeem pickup passes.');
  // The pickup code alone is not enough for an online payment: the buyer must
  // have uploaded proof (or switched to paying at the store).
  if (claim.paymentStatus === 'awaiting_proof') {
    throw httpError(409, 'PAYMENT_PROOF_REQUIRED', 'This buyer chose to pay online but has not uploaded proof of payment yet. Ask them to pay and upload the receipt, or to switch to paying at the store.');
  }
  if (claim.paymentStatus === 'proof_rejected') {
    throw httpError(409, 'PAYMENT_NOT_RECEIVED', 'You marked this payment as not received. Confirm the payment in Payments once it arrives, or ask the buyer to pay at the counter (they can switch on their pass).');
  }
  // A handoff confirmed from the same network that created the reservation is
  // still allowed (a buyer may use the store Wi-Fi) but is flagged for admin review
  // and excluded from partner recognition until reviewed.
  const verifierIpHash = hashIdentifier(req.ip);
  const riskFlags = claim.creatorIpHash && verifierIpHash && claim.creatorIpHash === verifierIpHash ? ['same_network_as_store'] : [];
  const session = await mongoose.startSession();
  let completed;
  try {
    await session.withTransaction(async () => {
      const batchState = await Batch.findById(claim.batchId).session(session).select('status').lean();
      if (batchState && ['flagged', 'withdrawn'].includes(batchState.status)) {
        throw httpError(410, 'BATCH_RECALLED', 'This listing was withdrawn or is under a food safety review. Do not hand over this food.');
      }
      const validBatch = await Batch.findOne({ _id: claim.batchId, expiresAt: { $gt: now }, $or: [{ safeUntil: { $gt: now } }, { safeUntil: { $exists: false } }] }).session(session).select('itemName merchantId').lean();
      if (!validBatch) throw httpError(410, 'PICKUP_PASS_EXPIRED', 'This food batch is past its safe pickup window.');
      completed = await Claim.findOneAndUpdate(
        { _id: claim._id, merchantId: req.user.id, status: 'pending', pickupDeadline: { $gt: now }, paymentStatus: { $nin: ['awaiting_proof', 'proof_rejected'] } },
        { $set: { status: 'completed', completedAt: now, riskFlags } },
        { session, returnDocument: 'after' },
      );
      if (!completed) throw httpError(409, 'CLAIM_NOT_PENDING', 'This pickup pass is no longer pending.');
      if (completed.claimantUserId) await User.updateOne({ _id: completed.claimantUserId, activeNgoClaimCount: { $gt: 0 } }, { $inc: { activeNgoClaimCount: -1 } }, { session });
      const batch = validBatch;
      const merchant = await User.findById(completed.merchantId).session(session).select('storeName barangay municipality').lean();
      if (!batch || !merchant) throw httpError(409, 'IMPACT_RECORD_FAILED', 'Pickup impact could not be recorded. Try scanning the pass again.');
      await ImpactEntry.create([{
        claimId: completed._id,
        batchId: batch._id,
        merchantId: completed.merchantId,
        itemName: batch.itemName,
        storeName: merchant.storeName || 'Local food partner',
        barangay: merchant.barangay && !/^unspecified$/i.test(merchant.barangay) ? merchant.barangay : 'General Area',
        municipality: merchant.municipality && !/^unspecified$/i.test(merchant.municipality) ? merchant.municipality : 'Iloilo City',
        quantity: completed.qty,
        foodKg: Number((completed.qty * 0.5).toFixed(2)),
        co2eKg: Number((completed.qty * 1.25).toFixed(2)),
        completedAt: now,
        claimantUserId: completed.isNgoClaim ? completed.claimantUserId || null : null,
        riskFlags,
      }], { session });
    });
  } catch (error) {
    if (isDuplicateKey(error)) throw httpError(409, 'CLAIM_NOT_PENDING', 'This pickup pass has already been completed.');
    if (error.statusCode === 410) await expireClaimAndRestore(claim._id, now, { force: true });
    throw error;
  } finally { await session.endSession(); }

  invalidateBatchCache();
  res.status(200).json({
    success: true,
    data: {
      claim: {
        id: completed._id.toString(),
        batchId: completed.batchId.toString(),
        qty: completed.qty,
        buyerName: completed.buyerName,
        status: completed.status,
        completedAt: completed.completedAt || completed.updatedAt,
      },
    },
  });
}

async function reviewClaim(req, res) {
  const qrToken = normalizeQrToken(req.params.qrToken);
  if (!qrToken) throw httpError(404, 'CLAIM_NOT_FOUND', 'Pickup pass was not found.');
  const rating = Number(req.body?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw httpError(400, 'INVALID_RATING', 'Choose a whole-star rating from 1 to 5.');
  if (req.body?.reviewComment !== undefined && typeof req.body.reviewComment !== 'string') throw httpError(400, 'INVALID_REVIEW_COMMENT', 'Review comment must be text.');
  const reviewComment = (req.body?.reviewComment || '').trim();
  if (reviewComment.length > 240) throw httpError(400, 'INVALID_REVIEW_COMMENT', 'Review comment must be 240 characters or fewer.');
  // Only the device that reserved the food can rate it, so a store that knows a
  // pickup code cannot review its own handoffs.
  const deviceToken = req.body?.deviceToken;
  if (typeof deviceToken !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(deviceToken)) {
    throw httpError(400, 'INVALID_DEVICE_TOKEN', 'Rate this pickup from the phone or browser that reserved it.');
  }

  const session = await mongoose.startSession();
  let summary;
  try {
    await session.withTransaction(async () => {
      const owner = ownerFilter(req, deviceToken);
      const claim = await Claim.findOne({ qrToken, ...owner }).session(session).select('+qrToken status rating merchantId').lean();
      if (!claim) throw httpError(404, 'CLAIM_NOT_FOUND', 'This pickup was not reserved on this device.');
      if (claim.status !== 'completed') throw httpError(403, 'PICKUP_NOT_VERIFIED', 'Only a pickup verified by the store can be reviewed.');
      if (claim.rating != null) throw httpError(409, 'REVIEW_ALREADY_SUBMITTED', 'A rating has already been submitted for this pickup.');

      const saved = await Claim.findOneAndUpdate(
        { _id: claim._id, status: 'completed', rating: null },
        { $set: { rating, reviewComment, reviewedAt: new Date() } },
        { session, new: true, runValidators: true },
      );
      if (!saved) throw httpError(409, 'REVIEW_ALREADY_SUBMITTED', 'A rating has already been submitted for this pickup.');

      const [totals] = await Claim.aggregate([
        { $match: { merchantId: claim.merchantId, status: 'completed', rating: { $gte: 1, $lte: 5 } } },
        { $group: { _id: null, averageRating: { $avg: '$rating' }, totalReviews: { $sum: 1 } } },
      ]).session(session);
      summary = { averageRating: Number((totals?.averageRating || 0).toFixed(2)), totalReviews: totals?.totalReviews || 0 };
      const merchant = await User.updateOne({ _id: claim.merchantId, role: 'merchant' }, { $set: summary }, { session });
      if (!merchant.matchedCount) throw httpError(404, 'MERCHANT_NOT_FOUND', 'The store for this pickup could not be found.');
    });
  } finally { await session.endSession(); }

  batchCache.flushAll();
  invalidateBatchCache();
  res.status(201).json({ success: true, data: { ...summary, rating, reviewComment } });
}

// The store's record of online payments: receipts to check, confirmed ones, and
// payments for reservations that were later cancelled or missed (for refund
// requests the store handles itself). Last 14 days, newest first.
const PAYMENT_RECORD_DAYS = 14;
function paymentRecord(claim, now = new Date()) {
  const outcome = claim.status === 'pending' && claim.pickupDeadline <= now ? 'expired' : claim.status;
  return {
    id: String(claim._id),
    buyerName: claim.buyerName,
    quantity: claim.qty,
    total: Number((Number(claim.priceAtClaim || 0) * claim.qty).toFixed(2)),
    itemName: claim.batchId?.itemName || 'Rescued food',
    status: outcome,
    paymentStatus: claim.paymentStatus,
    paymentReference: claim.paymentReference || '',
    paymentProofUrl: privateImageUrl(claim.paymentProof),
    paymentSubmittedAt: claim.paymentSubmittedAt,
    paymentReviewedAt: claim.paymentReviewedAt,
    paymentReviewNote: claim.paymentReviewNote || '',
    cancelledAfterPayment: Boolean(claim.cancelledAfterPayment) || (outcome === 'expired' && PAID_STATUSES.includes(claim.paymentStatus)),
    pickupDeadline: claim.pickupDeadline,
    canMessage: Boolean(claim.claimantUserId),
    createdAt: claim.createdAt,
  };
}

async function listMerchantPayments(req, res) {
  const since = new Date(Date.now() - PAYMENT_RECORD_DAYS * 24 * 60 * 60 * 1000);
  const claims = await Claim.find({ merchantId: req.user.id, paymentMethod: 'online', paymentStatus: { $in: PAID_STATUSES }, createdAt: { $gte: since } })
    .select('+paymentProof buyerName qty priceAtClaim status paymentStatus paymentReference paymentSubmittedAt paymentReviewedAt paymentReviewNote cancelledAfterPayment pickupDeadline createdAt batchId claimantUserId')
    .populate({ path: 'batchId', select: 'itemName' })
    .sort({ paymentSubmittedAt: -1, createdAt: -1 })
    .limit(100)
    .lean();
  const now = new Date();
  res.set('Cache-Control', 'no-store').json({ success: true, data: { payments: claims.map((claim) => paymentRecord(claim, now)) } });
}

// The store checks its own e-wallet/bank: "received" confirms the payment;
// "not received" blocks the handover until the buyer re-uploads or pays at the counter.
async function reviewPayment(req, res) {
  if (!mongoose.isValidObjectId(req.params.claimId)) throw httpError(404, 'CLAIM_NOT_FOUND', 'Payment was not found.');
  const decision = req.body?.decision;
  if (!['confirm', 'reject'].includes(decision)) throw httpError(400, 'INVALID_DECISION', 'Choose whether the payment was received.');
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (note.length > 200) throw httpError(400, 'INVALID_NOTE', 'Keep the note to 200 characters.');
  if (decision === 'reject' && note.length < 3) throw httpError(400, 'NOTE_REQUIRED', 'Tell the buyer what is wrong (e.g. "No GCash payment received from this name").');
  const now = new Date();
  const from = decision === 'confirm' ? ['proof_submitted', 'proof_rejected'] : ['proof_submitted', 'payment_confirmed'];
  const updated = await Claim.findOneAndUpdate(
    { _id: req.params.claimId, merchantId: req.user.id, status: 'pending', pickupDeadline: { $gt: now }, paymentMethod: 'online', paymentStatus: { $in: from } },
    { $set: { paymentStatus: decision === 'confirm' ? 'payment_confirmed' : 'proof_rejected', paymentReviewedAt: now, paymentReviewNote: decision === 'reject' ? note : '' } },
    { returnDocument: 'after' },
  ).select('+paymentProof buyerName qty priceAtClaim status paymentStatus paymentReference paymentSubmittedAt paymentReviewedAt paymentReviewNote cancelledAfterPayment pickupDeadline createdAt batchId claimantUserId')
    .populate({ path: 'batchId', select: 'itemName' })
    .lean();
  if (!updated) {
    const existing = await Claim.findOne({ _id: req.params.claimId, merchantId: req.user.id }).select('status paymentStatus').lean();
    if (!existing) throw httpError(404, 'CLAIM_NOT_FOUND', 'Payment was not found in your store.');
    throw httpError(409, 'PAYMENT_NOT_REVIEWABLE', existing.status !== 'pending' ? 'This reservation is closed, so its payment can no longer be changed.' : 'This payment is already in that state.');
  }
  await orderEvent(updated._id, decision === 'confirm' ? 'confirmed' : 'rejected', { note });
  res.json({ success: true, data: { payment: paymentRecord(updated, now) } });
}

async function listMerchantActiveClaims(req, res) {
  const now = new Date();
  const claims = await Claim.find({
    merchantId: req.user.id,
    status: 'pending',
    pickupDeadline: { $gt: now },
  })
    .select('+qrToken +paymentProof buyerName qty priceAtClaim paymentMethod paymentStatus paymentReference pickupDeadline batchId claimantUserId storeExtensions buyerExtendedAt onMyWayAt')
    .populate({ path: 'batchId', select: 'itemName photoUrl isDonationOnly' })
    // qrToken is read only to build a hint; the full code is never sent to the store.
    .sort({ pickupDeadline: 1 })
    .lean();

  res.set('Cache-Control', 'no-store').json({
    success: true,
    data: {
      claims: claims.map((claim) => ({
        id: claim._id.toString(),
        pickupCodeHint: pickupCodeHint(claim.qrToken),
        buyerName: claim.buyerName,
        qty: claim.qty,
        priceAtClaim: claim.priceAtClaim,
        totalToCollect: Number((Number(claim.priceAtClaim || 0) * claim.qty).toFixed(2)),
        isFreeNgo: Boolean(claim.batchId?.isDonationOnly || Number(claim.priceAtClaim || 0) === 0),
        paymentMethod: claim.paymentMethod || 'store',
        paymentStatus: claim.paymentStatus || 'not_required',
        paymentReference: claim.paymentReference || '',
        paymentProofUrl: privateImageUrl(claim.paymentProof),
        pickupDeadline: claim.pickupDeadline,
        canMessage: Boolean(claim.claimantUserId),
        itemName: claim.batchId?.itemName || 'Surplus batch',
        photoUrl: claim.batchId?.photoUrl || '',
        onMyWay: Boolean(claim.onMyWayAt),
        buyerExtended: Boolean(claim.buyerExtendedAt),
        storeExtensions: claim.storeExtensions || 0,
        canGiveMoreTime: (claim.storeExtensions || 0) < STORE_EXTENSION_LIMIT,
      })),
    },
  });
}

async function listMerchantHistory(req, res) {
  const claims = await Claim.find({ merchantId: req.user.id, status: 'completed' })
    .select('+qrToken buyerName qty quantity priceAtClaim totalPrice completedAt updatedAt batchId riskFlags')
    .populate({ path: 'batchId', select: 'itemName isDonationOnly' })
    .sort({ completedAt: -1, updatedAt: -1 }).lean();
  res.set('Cache-Control', 'no-store').json({ success: true, data: { claims: claims.map((claim) => ({
    id: String(claim._id), buyerName: claim.buyerName, pickupCodeHint: pickupCodeHint(claim.qrToken),
    needsLguReview: Array.isArray(claim.riskFlags) && claim.riskFlags.length > 0,
    quantity: Number(claim.quantity || claim.qty || 1), itemName: claim.batchId?.itemName || 'Surplus batch',
    totalPrice: Number(claim.totalPrice ?? (Number(claim.priceAtClaim || 0) * Number(claim.qty || 1))),
    isDonationOnly: Boolean(claim.batchId?.isDonationOnly || Number(claim.totalPrice || 0) === 0),
    completedAt: claim.completedAt || claim.updatedAt,
  })) } });
}

async function ngoImpact(req, res) {
  const ngo = await User.findById(req.user.id).select('activeNgoClaimCount').lean();
  const [totals] = await Claim.aggregate([
    { $match: { claimantUserId: new mongoose.Types.ObjectId(req.user.id), status: 'completed', ...COUNTS_FOR_RECOGNITION } },
    { $group: { _id: null, completedPickups: { $sum: 1 }, rescuedPacks: { $sum: { $ifNull: ['$quantity', '$qty'] } } } },
  ]);
  const packs = Number(totals?.rescuedPacks || 0);
  res.set('Cache-Control', 'no-store').json({ success: true, data: {
    activePasses: Number(ngo?.activeNgoClaimCount) || 0, completedPickups: Number(totals?.completedPickups || 0),
    rescuedPacks: packs, completedPacks: packs, mealsDistributed: packs, foodDivertedKg: Number((packs * 0.5).toFixed(1)),
    co2PreventedKg: Number((packs * 1.25).toFixed(1)), communityHungerHeroProgress: Math.min(packs, 100), target: 100,
  } });
}

async function merchantImpact(req, res) {
  const [totals] = await Claim.aggregate([
    { $match: { merchantId: new mongoose.Types.ObjectId(req.user.id), status: 'completed' } },
    { $addFields: { flagged: { $gt: [{ $size: { $ifNull: ['$riskFlags', []] } }, 0] } } },
    { $group: {
      _id: null,
      // Flagged handoffs still count as revenue but not toward the certificate.
      completedRescues: { $sum: { $cond: ['$flagged', 0, 1] } },
      rescuedPacks: { $sum: { $cond: ['$flagged', 0, '$qty'] } },
      pendingReviewRescues: { $sum: { $cond: ['$flagged', 1, 0] } },
      revenueRecovered: { $sum: { $multiply: ['$priceAtClaim', '$qty'] } },
    } },
  ]);
  const completedRescues = Number(totals?.completedRescues || 0);
  res.set('Cache-Control', 'no-store').json({
    success: true,
    data: {
      completedRescues,
      rescuedPacks: Number(totals?.rescuedPacks || 0),
      pendingReviewRescues: Number(totals?.pendingReviewRescues || 0),
      foodDivertedKg: Number((completedRescues * 0.5).toFixed(1)),
      revenueRecovered: Number((totals?.revenueRecovered || 0).toFixed(2)),
    },
  });
}

// Open pickup passes for the signed-in account, so a buyer or NGO that signs in
// on another phone or computer sees the same passes there. Only the account that
// made the reservation gets its pickup code.
const PASS_STORE_FIELDS = 'storeName address contactNumber pickupInstructions storefrontPhotoUrl barangay municipality location paymentSettings';
const PASS_BATCH_FIELDS = 'itemName isMagicBayong photoUrl storageType consumeWithin safeUntil allergens keyIngredients';
async function listMyActiveClaims(req, res) {
  const now = new Date();
  const isNgo = req.user.role === 'ngo';
  const mine = { claimantUserId: new mongoose.Types.ObjectId(req.user.id), status: 'pending', isNgoClaim: isNgo };
  const overdue = await Claim.find({ ...mine, pickupDeadline: { $lte: now } }).select('_id').lean();
  for (const claim of overdue) await expireClaimAndRestore(claim._id, now);
  const claims = await Claim.find({ ...mine, pickupDeadline: { $gt: now } })
    .select('+qrToken batchId merchantId qty quantity priceAtClaim totalPrice paymentMethod paymentStatus paymentReviewNote pickupDeadline status createdAt')
    .populate({ path: 'batchId', select: PASS_BATCH_FIELDS })
    .populate({ path: 'merchantId', select: PASS_STORE_FIELDS })
    .sort({ createdAt: -1 })
    .limit(isNgo ? 10 : 3)
    .lean();
  const passes = claims.map((claim) => {
    const store = claim.merchantId || {};
    const batch = claim.batchId || {};
    const quantity = claim.quantity || claim.qty;
    const unpaid = claim.paymentMethod === 'online' && ['awaiting_proof', 'proof_rejected'].includes(claim.paymentStatus);
    const { paymentSettings: _paymentSettings, ...publicStore } = store;
    return {
      id: claim._id.toString(),
      qrToken: claim.qrToken,
      batchId: batch._id ? batch._id.toString() : String(claim.batchId || ''),
      qty: quantity,
      quantity,
      priceAtClaim: claim.priceAtClaim,
      totalPrice: claim.totalPrice,
      pickupDeadline: claim.pickupDeadline,
      status: claim.status,
      paymentMethod: claim.paymentMethod || 'store',
      paymentStatus: claim.paymentStatus || 'not_required',
      paymentReviewNote: claim.paymentStatus === 'proof_rejected' ? claim.paymentReviewNote || '' : '',
      ...(unpaid ? { payment: onlinePaymentDetails(store), canPayAtStore: paymentOptions(store).payAtStore } : { payment: null, canPayAtStore: true }),
      itemName: batch.itemName || 'Surplus batch',
      storeName: store.storeName || 'Local food partner',
      storeAddress: store.address || '',
      storeContactNumber: store.contactNumber || '',
      pickupInstructions: store.pickupInstructions || '',
      storeLogoUrl: store.storefrontPhotoUrl || '',
      coordinates: store.location?.coordinates || null,
      batch: { ...batch, _id: batch._id ? batch._id.toString() : undefined, merchantId: { ...publicStore, _id: store._id ? store._id.toString() : undefined } },
    };
  });
  res.set('Cache-Control', 'private, no-store').json({ success: true, data: { passes } });
}

// The buyer's own pending pass (this device, or their account on any device).
async function loadOwnPendingPass(req) {
  const qrToken = normalizeQrToken(req.params.qrToken);
  const deviceToken = req.body?.deviceToken;
  if (!qrToken) throw httpError(404, 'CLAIM_NOT_FOUND', 'Pickup pass was not found.');
  if (typeof deviceToken !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(deviceToken)) throw httpError(400, 'INVALID_DEVICE_TOKEN', 'This device could not verify the pickup pass.');
  const claim = await Claim.findOne({ qrToken, ...ownerFilter(req, deviceToken) })
    .select('status pickupDeadline paymentMethod paymentStatus buyerExtendedAt storeExtensions autoExtendedAt onMyWayAt batchId merchantId').lean();
  if (!claim) throw httpError(404, 'CLAIM_NOT_FOUND', 'Pickup pass was not found on this device.');
  if (claim.status !== 'pending') throw httpError(409, 'CLAIM_NOT_PENDING', 'This pickup pass is no longer active.');
  if (new Date(claim.pickupDeadline) <= new Date()) throw httpError(410, 'PICKUP_PASS_EXPIRED', 'This pickup pass has already expired.');
  return claim;
}

const noTimeMessage = (result) => `There is no more time to give: ${result.limit?.reason || 'the pickup window'} is ${result.limit ? clockLabel(result.limit.at) : 'too close'}.`;

// POST /api/claims/:qrToken/extend { deviceToken } — "Need more time": 15 more minutes, once.
async function extendByBuyer(req, res) {
  const claim = await loadOwnPendingPass(req);
  if (claim.buyerExtendedAt) throw httpError(409, 'ALREADY_EXTENDED', 'You already used your extra 15 minutes. Message the store if you need more time.');
  if (['awaiting_proof', 'proof_rejected'].includes(claim.paymentStatus)) throw httpError(409, 'PAYMENT_FIRST', 'Upload your payment receipt first. Extra time is for the pickup itself.');
  const result = await extendPickup(claim, 'buyer');
  if (!result.ok) throw httpError(409, result.reason === 'no_time' ? 'NO_TIME_LEFT' : 'CLAIM_CHANGED', result.reason === 'no_time' ? noTimeMessage(result) : 'This pass just changed. Open it again and retry.');
  const minutes = Math.round((new Date(result.until) - new Date(claim.pickupDeadline)) / 60000);
  await orderEvent(claim._id, 'extended_by_buyer', { until: result.until, minutes });
  res.json({ success: true, message: result.capped ? `You have until ${clockLabel(result.until)} (${result.limit.reason}).` : `You have ${minutes} more minutes, until ${clockLabel(result.until)}.`, data: { pickupDeadline: result.until, extension: extensionInfo(result.claim) } });
}

// POST /api/claims/:qrToken/on-my-way { deviceToken } — tells the store the buyer is coming.
async function markOnMyWay(req, res) {
  const claim = await loadOwnPendingPass(req);
  const updated = await Claim.findOneAndUpdate({ _id: claim._id, status: 'pending', onMyWayAt: null }, { $set: { onMyWayAt: new Date() } }, { returnDocument: 'after' }).lean();
  if (updated) await orderEvent(claim._id, 'on_my_way');
  res.json({ success: true, message: 'The store knows you are on the way.', data: { extension: extensionInfo(updated || claim) } });
}

// POST /api/claims/merchant/:claimId/extend — the store gives 15 more minutes (up to 4 times).
async function extendByStore(req, res) {
  if (!mongoose.isValidObjectId(req.params.claimId)) throw httpError(404, 'CLAIM_NOT_FOUND', 'This reservation was not found.');
  const claim = await Claim.findOne({ _id: req.params.claimId, merchantId: req.user.id })
    .select('status pickupDeadline paymentStatus storeExtensions buyerExtendedAt autoExtendedAt batchId merchantId').lean();
  if (!claim) throw httpError(404, 'CLAIM_NOT_FOUND', 'This reservation was not found.');
  if (claim.status !== 'pending') throw httpError(409, 'CLAIM_NOT_PENDING', 'This reservation is no longer active.');
  if ((claim.storeExtensions || 0) >= STORE_EXTENSION_LIMIT) throw httpError(409, 'EXTENSION_LIMIT', `You already gave ${STORE_EXTENSION_LIMIT * EXTENSION_MS / 60000} extra minutes for this reservation.`);
  const result = await extendPickup(claim, 'store');
  if (!result.ok) throw httpError(409, result.reason === 'no_time' ? 'NO_TIME_LEFT' : 'CLAIM_CHANGED', result.reason === 'no_time' ? noTimeMessage(result) : 'This reservation just changed. Refresh and retry.');
  const minutes = Math.max(1, Math.round((new Date(result.until) - Math.max(Date.now(), new Date(claim.pickupDeadline).getTime())) / 60000));
  await orderEvent(claim._id, 'extended_by_store', { until: result.until, minutes });
  res.json({ success: true, message: `The buyer now has until ${clockLabel(result.until)}.`, data: { pickupDeadline: result.until, storeExtensions: result.claim.storeExtensions, canExtendMore: result.claim.storeExtensions < STORE_EXTENSION_LIMIT } });
}

async function getClaimStatus(req, res) {
  const qrToken = normalizeQrToken(req.params.qrToken);
  if (!qrToken) throw httpError(404, 'CLAIM_NOT_FOUND', 'Pickup pass was not found.');
  const claim = await Claim.findOne({ qrToken })
    .select('+qrToken status qty pickupDeadline paymentMethod paymentStatus paymentReviewNote batchId merchantId buyerExtendedAt storeExtensions autoExtendedAt onMyWayAt')
    .populate({ path: 'batchId', select: 'itemName' })
    .populate({ path: 'merchantId', select: 'storeName' });
  if (!claim) throw httpError(404, 'CLAIM_NOT_FOUND', 'Pickup pass was not found.');

  if (claim.status === 'pending' && claim.pickupDeadline <= new Date()) {
    // A paid order may get its one grace period instead of expiring.
    const expired = await expireClaimAndRestore(claim._id, new Date());
    if (expired) claim.status = 'expired';
    else {
      const fresh = await Claim.findById(claim._id).select('status pickupDeadline autoExtendedAt').lean();
      if (fresh) { claim.status = fresh.status; claim.pickupDeadline = fresh.pickupDeadline; claim.autoExtendedAt = fresh.autoExtendedAt; }
    }
  }

  res.set('Cache-Control', 'no-store').json({
    success: true,
    data: {
      status: claim.status,
      quantity: claim.qty,
      paymentStatus: claim.paymentStatus || 'not_required',
      paymentReviewNote: claim.paymentStatus === 'proof_rejected' ? claim.paymentReviewNote || '' : '',
      pickupDeadline: claim.pickupDeadline,
      itemName: claim.batchId?.itemName || 'Surplus batch',
      storeName: claim.merchantId?.storeName || 'Food partner',
      batchId: claim.batchId?._id ? String(claim.batchId._id) : String(claim.batchId || ''),
      extension: extensionInfo(claim),
    },
  });
}

async function previewClaim(req, res) {
  const qrToken = normalizeQrToken(req.params.qrToken);
  if (!qrToken) throw httpError(404, 'CLAIM_NOT_FOUND', 'Pickup pass was not found.');
  const claim = await Claim.findOne({ qrToken })
    .select('+qrToken +paymentProof buyerName qty priceAtClaim paymentMethod paymentStatus paymentReference pickupDeadline status merchantId batchId')
    .populate({ path: 'batchId', select: 'itemName' })
    .populate({ path: 'merchantId', select: 'storeName' })
    .lean();
  if (!claim || String(claim.merchantId?._id || claim.merchantId) !== req.user.id) {
    throw httpError(404, 'CLAIM_NOT_FOUND', 'Pickup pass was not found for this store.');
  }
  if (claim.status !== 'pending') throw httpError(409, 'CLAIM_NOT_PENDING', 'This pickup pass is no longer waiting for handoff.');
  const now = new Date();
  if (new Date(claim.pickupDeadline) <= now) {
    await expireClaimAndRestore(claim._id, now);
    throw httpError(410, 'PICKUP_PASS_EXPIRED', 'This pickup pass has expired.');
  }
  res.set('Cache-Control', 'no-store').json({
    success: true,
    data: {
      claim: {
        id: claim._id.toString(),
        qrToken: claim.qrToken,
        buyerName: claim.buyerName,
        quantity: claim.qty,
        itemName: claim.batchId?.itemName || 'Surplus batch',
        storeName: claim.merchantId?.storeName || 'Food partner',
        totalToCollect: Number((Number(claim.priceAtClaim || 0) * claim.qty).toFixed(2)),
        paymentMethod: claim.paymentMethod || 'store',
        paymentStatus: claim.paymentStatus || 'not_required',
        paymentReference: claim.paymentReference || '',
        paymentProofUrl: privateImageUrl(claim.paymentProof),
        pickupDeadline: claim.pickupDeadline,
      },
    },
  });
}

async function listRecentRescues(_req, res) {
  const claims = await Claim.find({ status: 'completed' })
    .select('buyerName qty priceAtClaim batchId merchantId updatedAt')
    .populate({ path: 'batchId', select: 'itemName' })
    .populate({ path: 'merchantId', select: 'storeName municipality' })
    .sort({ updatedAt: -1 })
    .limit(10)
    .lean();

  const rescues = claims.map((claim) => ({
    id: claim._id.toString(),
    buyerFirstName: String(claim.buyerName || 'Community member').trim().split(/\s+/)[0] || 'Community member',
    quantity: Number(claim.qty) || 0,
    totalPrice: Number((Number(claim.priceAtClaim || 0) * Number(claim.qty || 0)).toFixed(2)),
    itemName: claim.batchId?.itemName || 'surplus food',
    storeName: claim.merchantId?.storeName || 'a local food partner',
    municipality: claim.merchantId?.municipality || 'Iloilo Province',
    completedAt: claim.updatedAt,
  }));
  res.set('Cache-Control', 'no-store').json({ success: true, data: { rescues } });
}

module.exports = { createClaim, listMyActiveClaims, extendByBuyer, markOnMyWay, extendByStore, cancelClaim, submitPaymentProof, payAtStoreInstead, listMerchantPayments, reviewPayment, verifyClaim, reviewClaim, listMerchantActiveClaims, listMerchantHistory, ngoImpact, merchantImpact, getClaimStatus, listRecentRescues, previewClaim };
