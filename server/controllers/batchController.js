const { uploadImageBuffer } = require('../utils/uploadImage');
const { isFlashDropActive } = require('../utils/pricing');
const Batch = require('../models/Batch');
const { STORAGE_TYPES, CONSUME_WITHIN, ALLERGENS, DEFAULT_MAX_PER_BUYER } = require('../models/Batch');
const User = require('../models/User');
const httpError = require('../utils/httpError');
const { recordListingReport, linkDeviceReports, RECEIVED_MESSAGE } = require('./reportController');
const { batchCache, BATCH_CACHE_PREFIX, invalidateBatchCache } = require('../utils/cache');
const { hashIdentifier } = require('../utils/authAudit');
const ReportReporter = require('../models/ReportReporter');
const Claim = require('../models/Claim');
const mongoose = require('mongoose');
const { nextOccurrence, isOpenNow } = require('../utils/storeHours');
const { paymentOptions } = require('../utils/payment');
const { announceNewListing } = require('../utils/listingAlerts');

const MAX_LISTING_MS = 24 * 60 * 60 * 1000;
// How long a direct donation is held for the chosen NGO before any verified NGO can claim it.
const DONATION_RESERVATION_MS = 30 * 60 * 1000;
const MIN_DONATION_WINDOW_MS = 10 * 60 * 1000;

function formatManilaTime(date) {
  return new Date(date).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' });
}

async function findVerifiedNgo(ngoId) {
  if (typeof ngoId !== 'string' || !mongoose.isValidObjectId(ngoId)) return null;
  return User.findOne({ _id: ngoId, role: 'ngo', $or: [{ verificationStatus: 'verified' }, { verified: true }], verificationStatus: { $nin: ['suspended', 'rejected'] } })
    .select('_id organizationName name').lean();
}

function donationReservation(expiresAt, now = new Date()) {
  return new Date(Math.min(now.getTime() + DONATION_RESERVATION_MS, new Date(expiresAt).getTime()));
}

function normalizeDemoPhotoUrl(photoUrl) {
  if (typeof photoUrl !== 'string') return photoUrl;
  if (/^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?(?:\/|$)/i.test(photoUrl)) return '';
  return photoUrl;
}

function parseBatchBody(body) {
  const itemName = typeof body.itemName === 'string' ? body.itemName.trim() : '';
  const quantity = Number(body.quantity);
  if (body.isDonationOnly !== undefined && ![true, false, 'true', 'false'].includes(body.isDonationOnly)) {
    throw httpError(400, 'INVALID_DONATION_FLAG', 'isDonationOnly must be true or false.');
  }
  const isDonationOnly = body.isDonationOnly === true || body.isDonationOnly === 'true';
  const priceProvided = body.price !== undefined && body.price !== null && body.price !== '';
  if (priceProvided && !(typeof body.price === 'number' || (typeof body.price === 'string' && /^\d+(?:\.\d{1,2})?$/.test(body.price.trim())))) {
    throw httpError(400, 'INVALID_PRICE', 'Price must be a valid amount.');
  }
  const price = priceProvided ? Number(body.price) : undefined;
  const expiresAt = new Date(body.expiresAt);
  const safeUntil = new Date(body.safeUntil);
  const storageType = body.storageType;
  const consumeWithin = body.consumeWithin;
  const keyIngredients = typeof body.keyIngredients === 'string' ? body.keyIngredients.trim().slice(0, 100) : '';
  let allergens = body.allergens;
  if (typeof allergens === 'string') { try { allergens = JSON.parse(allergens); } catch { allergens = null; } }
  if (!Array.isArray(allergens) || allergens.length < 1 || allergens.some((tag) => !ALLERGENS.includes(tag)) || new Set(allergens).size !== allergens.length || (allergens.includes('None / Allergen-Free') && allergens.length !== 1)) {
    throw httpError(400, 'INVALID_ALLERGENS', 'Select one or more valid safety tags. Allergen-free cannot be combined with other allergens.');
  }

  if (!itemName || itemName.length > 120) {
    throw httpError(400, 'INVALID_ITEM_NAME', 'Enter an item name up to 120 characters.');
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
    throw httpError(400, 'INVALID_QUANTITY', 'Quantity must be a whole number from 1 to 10,000.');
  }
  const maxPerBuyerProvided = body.maxPerBuyer !== undefined && body.maxPerBuyer !== null && body.maxPerBuyer !== '';
  const maxPerBuyer = maxPerBuyerProvided ? Number(body.maxPerBuyer) : Math.min(DEFAULT_MAX_PER_BUYER, quantity);
  if (!Number.isInteger(maxPerBuyer) || maxPerBuyer < 1 || maxPerBuyer > quantity) {
    throw httpError(400, 'INVALID_MAX_PER_BUYER', `Set a per-buyer limit from 1 to ${quantity} (the batch quantity).`);
  }
  if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now() + 15 * 60 * 1000) {
    throw httpError(400, 'INVALID_EXPIRY', 'Pickup cutoff must be at least 15 minutes in the future.');
  }
  if (!STORAGE_TYPES.includes(storageType)) throw httpError(400, 'INVALID_STORAGE_TYPE', 'Choose a valid storage type.');
  if (!CONSUME_WITHIN.includes(consumeWithin)) throw httpError(400, 'INVALID_CONSUME_WITHIN', 'Choose a valid consume-within time.');
  if (isDonationOnly && price !== undefined && price !== 0) {
    throw httpError(400, 'INVALID_PRICE', 'Donation-only batches must be free.');
  }
  if (!isDonationOnly && (!Number.isFinite(price) || price < 0)) {
    throw httpError(400, 'INVALID_PRICE', 'Enter a discounted price of zero or more.');
  }

  if (body.ngoPriorityEnabled !== undefined && ![true, false, 'true', 'false'].includes(body.ngoPriorityEnabled)) {
    throw httpError(400, 'INVALID_PRIORITY_FLAG', 'ngoPriorityEnabled must be true or false.');
  }
  const ngoPriorityEnabled = body.ngoPriorityEnabled === true || body.ngoPriorityEnabled === 'true';
  const booleanField = (field) => {
    if (body[field] !== undefined && ![true, false, 'true', 'false'].includes(body[field])) throw httpError(400, `INVALID_${field.toUpperCase()}`, `${field} must be true or false.`);
    return body[field] === true || body[field] === 'true';
  };
  const freshnessAttested = booleanField('freshnessAttested');
  const isFlashDropEnabled = booleanField('isFlashDropEnabled');
  const isMagicBayong = booleanField('isMagicBayong');
  const originalPrice = body.originalPrice === '' || body.originalPrice == null ? null : Number(body.originalPrice);
  const retailValue = body.retailValue === '' || body.retailValue == null ? null : Number(body.retailValue);
  if (!Number.isFinite(safeUntil.getTime()) || safeUntil < expiresAt) throw httpError(400, 'INVALID_SAFE_UNTIL', 'Food safety time must be at or after the pickup cutoff.');
  if (!freshnessAttested) throw httpError(400, 'FRESHNESS_ATTESTATION_REQUIRED', 'Confirm that this food was prepared today and is safe for consumption.');
  if (originalPrice !== null && (!Number.isFinite(originalPrice) || originalPrice < price)) throw httpError(400, 'INVALID_ORIGINAL_PRICE', 'Original price must be equal to or higher than the discounted price.');
  if (isMagicBayong && (!Number.isFinite(retailValue) || retailValue <= price)) throw httpError(400, 'INVALID_RETAIL_VALUE', 'Magic Bayong estimated retail value must be higher than its discounted price.');
  return {
    itemName,
    quantity,
    remainingQty: quantity,
    maxPerBuyer,
    price: isDonationOnly ? 0 : price,
    isDonationOnly,
    expiresAt,
    safeUntil,
    freshnessAttested,
    originalPrice,
    isFlashDropEnabled,
    isMagicBayong,
    retailValue,
    storageType,
    consumeWithin,
    keyIngredients,
    allergens,
    ngoPriorityEnabled,
  };
}

async function createBatch(req, res) {
  const restockBatchId = typeof req.body?.restockBatchId === 'string' ? req.body.restockBatchId : '';
  const existingPhotoUrl = typeof req.body?.existingPhotoUrl === 'string' ? req.body.existingPhotoUrl.trim() : '';
  if (existingPhotoUrl && !(/^https:\/\//i.test(existingPhotoUrl) || /^data:image\/(?:jpeg|png|webp);base64,/i.test(existingPhotoUrl))) throw httpError(400, 'INVALID_RESTOCK_PHOTO', 'Only a saved, permanent photo can be reused.');

  const input = parseBatchBody(req.body);
  const ngoPriorityEnabled = input.ngoPriorityEnabled;
  delete input.ngoPriorityEnabled;
  const now = new Date();

  // A listing cannot stay open past the store's closing time or longer than a day.
  const storeHours = await User.findById(req.user.id).select('defaultClosingTime').lean();
  const closing = nextOccurrence(storeHours?.defaultClosingTime || '', now);
  if (input.expiresAt.getTime() > now.getTime() + MAX_LISTING_MS) {
    throw httpError(400, 'CUTOFF_TOO_LATE', 'Pickup cutoff must be within the next 24 hours.');
  }
  if (closing && input.expiresAt.getTime() > closing.getTime()) {
    throw httpError(400, 'CUTOFF_AFTER_CLOSING', `Pickup cutoff must be at or before your closing time (${formatManilaTime(closing)}). If you are open later today, update your closing time in Store Profile.`);
  }

  // Optional direct donation to one verified NGO.
  let donationTarget = null;
  if (req.body?.donateToNgoId !== undefined && req.body.donateToNgoId !== '') {
    donationTarget = await findVerifiedNgo(req.body.donateToNgoId);
    if (!donationTarget) throw httpError(404, 'NGO_NOT_FOUND', 'Choose a verified NGO partner to receive this donation.');
    if (input.expiresAt.getTime() - now.getTime() < MIN_DONATION_WINDOW_MS) {
      throw httpError(400, 'DONATION_WINDOW_TOO_SHORT', 'Leave at least 10 minutes before the cutoff so the NGO can arrange a pickup.');
    }
    Object.assign(input, { isDonationOnly: true, price: 0, isFlashDropEnabled: false, isMagicBayong: false });
  }
  let restockSource;
  if (!req.file && (restockBatchId || existingPhotoUrl)) {
    const sourceFilter = { merchantId: req.user.id };
    if (restockBatchId) sourceFilter._id = restockBatchId;
    if (existingPhotoUrl) sourceFilter.photoUrl = existingPhotoUrl;
    restockSource = await Batch.findOne(sourceFilter).select('photoUrl photoPublicId').lean();
    if (!restockSource) throw httpError(404, 'RESTOCK_SOURCE_NOT_FOUND', 'Choose a saved photo from one of your own previous batches.');
    if (existingPhotoUrl && normalizeDemoPhotoUrl(existingPhotoUrl) !== normalizeDemoPhotoUrl(restockSource.photoUrl)) {
      throw httpError(400, 'RESTOCK_PHOTO_MISMATCH', 'The saved photo does not match your selected previous batch. Refresh your inventory and try again.');
    }
  }
  const uploadedPhotoUrl = req.file ? await uploadImageBuffer(req.file, { folder: 'salbar-kain/batches' }) : null;
  try {
    const batch = await Batch.create({
      ...input,
      ngoPriorityUntil: ngoPriorityEnabled && !input.isDonationOnly ? new Date(Date.now() + 15 * 60 * 1000) : null,
      // Buyers hear about it now, unless it is for NGOs first (then the worker tells them later).
      buyersAlertedAt: !input.isDonationOnly && !ngoPriorityEnabled ? now : null,
      ...(donationTarget ? { reservedForNgoId: donationTarget._id, reservedUntil: donationReservation(input.expiresAt, now), donatedAt: now } : {}),
      merchantId: req.user.id,
      municipality: req.user.municipality && !/^unspecified$/i.test(req.user.municipality) ? req.user.municipality : 'Iloilo City',
      barangay: req.user.barangay && !/^unspecified$/i.test(req.user.barangay) ? req.user.barangay : 'General Area',
      address: req.user.address && !/^unspecified$/i.test(req.user.address) ? req.user.address : '',
      photoUrl: uploadedPhotoUrl || normalizeDemoPhotoUrl(restockSource?.photoUrl) || '/demo-images/pandesal.svg',
      photoPublicId: restockSource?.photoPublicId,
    });
    batchCache.flushAll();
    invalidateBatchCache();
    // Tell buyers (or NGOs first, for donations and priority listings) without making the store wait.
    void announceNewListing(batch, req.user);
    res.status(201).json({
      success: true,
      data: {
        batch: {
          id: batch._id.toString(),
          itemName: batch.itemName,
          photoUrl: batch.photoUrl,
          quantity: batch.quantity,
          remainingQty: batch.remainingQty,
          maxPerBuyer: batch.maxPerBuyer,
          price: batch.price,
          isDonationOnly: batch.isDonationOnly,
          expiresAt: batch.expiresAt,
          status: batch.status,
          storageType: batch.storageType,
          consumeWithin: batch.consumeWithin,
          allergens: batch.allergens,
          ngoPriorityUntil: batch.ngoPriorityUntil,
          reservedForNgo: donationTarget ? { _id: String(donationTarget._id), organizationName: donationTarget.organizationName || donationTarget.name } : null,
          reservedUntil: batch.reservedUntil,
        },
      },
    });
  } catch (error) {
    throw error;
  }
}

function numericQuery(value, name) {
  const number = Number(value);
  if (value === undefined || value === '' || !Number.isFinite(number)) {
    throw httpError(400, 'INVALID_LOCATION', `Provide a valid ${name} query parameter.`);
  }
  return number;
}

async function listBatches(req, res) {
  const { lat, lng, radius = '30000', limit = '50' } = req.query;
  // ?merchant=<id>: one store's food, for the store page.
  const merchant = typeof req.query.merchant === 'string' && req.query.merchant ? req.query.merchant : null;
  if (merchant && !mongoose.isValidObjectId(merchant)) throw httpError(400, 'INVALID_STORE', 'This store link is not valid.');
  const hasLat = lat !== undefined;
  const hasLng = lng !== undefined;
  if (hasLat !== hasLng) throw httpError(400, 'INVALID_LOCATION', 'Provide both lat and lng.');
  const pageSize = Number(limit);
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw httpError(400, 'INVALID_LIMIT', 'Limit must be an integer from 1 to 100.');
  }

  const key = `${BATCH_CACHE_PREFIX}${JSON.stringify({
    lat: hasLat ? lat : null,
    lng: hasLng ? lng : null,
    radius,
    limit: pageSize,
    merchant,
  })}`;
  let batches = batchCache.get(key);

  if (!batches) {
    const filter = {
      status: 'active',
      remainingQty: { $gt: 0 },
      expiresAt: { $gt: new Date() },
      $or: [{ safeUntil: { $gt: new Date() } }, { safeUntil: { $exists: false } }],
      ...(merchant ? { merchantId: new mongoose.Types.ObjectId(merchant) } : {}),
    };
    let merchantRanks = null;

    if (hasLat) {
      const latitude = numericQuery(lat, 'lat');
      const longitude = numericQuery(lng, 'lng');
      const radiusMeters = Number(radius);
      if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
        throw httpError(400, 'INVALID_LOCATION', 'Latitude or longitude is outside valid bounds.');
      }
      if (!Number.isFinite(radiusMeters) || radiusMeters < 100 || radiusMeters > 50000) {
        throw httpError(400, 'INVALID_RADIUS', 'Radius must be from 100 to 50,000 meters.');
      }

      const nearbyMerchants = await User.find({
        role: 'merchant',
        $or: [{ verificationStatus: 'verified' }, { verified: true }],
        location: {
          $near: {
            $geometry: { type: 'Point', coordinates: [longitude, latitude] },
            $maxDistance: radiusMeters,
          },
        },
      }).select('_id').limit(1000).lean();

      const merchantIds = nearbyMerchants.map((merchant) => merchant._id);
      merchantRanks = new Map(merchantIds.map((id, index) => [id.toString(), index]));
    }

    batches = await Batch.find(filter)
      .populate('merchantId', 'storeName category address barangay municipality location verified verificationStatus storefrontPhotoUrl contactNumber pickupInstructions averageRating totalReviews paymentSettings defaultClosingTime defaultOpeningTime')
      .populate('reservedForNgoId', 'organizationName')
      .select('-reportNotes')
      .sort({ expiresAt: 1 })
      .limit(hasLat ? 1000 : pageSize)
      .lean();

    batches = batches.filter((batch) => batch.merchantId && (batch.merchantId.verificationStatus === 'verified' || batch.merchantId.verified === true));

    if (merchantRanks) {
      batches.sort((left, right) => {
        const leftRank = merchantRanks.get(left.merchantId._id.toString()) ?? Number.MAX_SAFE_INTEGER;
        const rightRank = merchantRanks.get(right.merchantId._id.toString()) ?? Number.MAX_SAFE_INTEGER;
        return leftRank - rightRank || new Date(left.expiresAt) - new Date(right.expiresAt);
      });
      batches = batches.slice(0, pageSize);
    }
    batchCache.set(key, batches);
  }

  const currentTime = Date.now();
  // Residents only see food they can reserve right now. Donations (open or
  // given to one NGO) and batches still inside their 15-minute NGO priority
  // window are shown to verified NGOs only; priority batches appear for
  // everyone once the window ends.
  const viewerIsVerifiedNgo = req.user?.role === 'ngo' && req.user.verified === true;
  const visibleToViewer = (batch) => viewerIsVerifiedNgo || (
    !batch.isDonationOnly
    && !batch.reservedForNgoId
    && !(batch.ngoPriorityUntil && new Date(batch.ngoPriorityUntil).getTime() > currentTime)
  );
  const visible = batches.filter((batch) =>
    batch.status === 'active'
    && batch.remainingQty > 0
    && new Date(batch.expiresAt).getTime() > currentTime
    && new Date(batch.safeUntil || batch.expiresAt).getTime() > currentTime
    && visibleToViewer(batch)).map((batch) => {
      const flashActive = isFlashDropActive(batch, currentTime);
    // Buyers see which payment options the store accepts, never its QR or
    // account details (those come with a successful reservation).
    const { paymentSettings, ...store } = batch.merchantId;
    return { ...batch, merchantId: { ...store, paymentOptions: paymentOptions({ paymentSettings }) }, photoUrl: normalizeDemoPhotoUrl(batch.photoUrl), flashActive, flashPrice: flashActive ? Number((Number(batch.price || 0) * 0.5).toFixed(2)) : null, flashFreeForNgo: Boolean(flashActive && !batch.isDonationOnly) };
    });
  res.set('Cache-Control', 'no-store').status(200).json({ success: true, data: { batches: visible } });
}

async function listVerifiedPartners(_req, res) {
  const cacheKey = `${BATCH_CACHE_PREFIX}partners`;
  let partners = batchCache.get(cacheKey);
  if (!partners) {
    const stores = await User.find({
      role: 'merchant',
      $or: [{ verificationStatus: 'verified' }, { verified: true }],
    })
      .select('_id storeName category address barangay municipality location storefrontPhotoUrl averageRating totalReviews defaultClosingTime defaultOpeningTime')
      .sort({ municipality: 1, barangay: 1, storeName: 1 })
      .lean();

    const merchantIds = stores.map((store) => store._id);
    const summaries = merchantIds.length ? await Batch.aggregate([
      {
        $match: {
          merchantId: { $in: merchantIds },
          status: 'active',
          remainingQty: { $gt: 0 },
          expiresAt: { $gt: new Date() },
          safeUntil: { $gt: new Date() },
          // Count only food a resident can reserve now (not NGO donations or
          // batches still inside their NGO priority window).
          isDonationOnly: { $ne: true },
          reservedForNgoId: null,
          $or: [{ ngoPriorityUntil: null }, { ngoPriorityUntil: { $lte: new Date() } }],
        },
      },
      {
        $group: {
          _id: '$merchantId',
          activeBatchCount: { $sum: 1 },
          activePackCount: { $sum: '$remainingQty' },
          closesAt: { $min: '$expiresAt' },
        },
      },
    ]) : [];
    const byMerchant = new Map(summaries.map((entry) => [entry._id.toString(), entry]));
    partners = stores.map((store) => {
      const summary = byMerchant.get(store._id.toString());
      return {
        _id: store._id,
        storeName: store.storeName,
        category: store.category,
        address: store.address,
        barangay: store.barangay,
        municipality: store.municipality,
        location: store.location,
        storefrontPhotoUrl: store.storefrontPhotoUrl || '',
        averageRating: Number(store.averageRating) || 0,
        totalReviews: Number(store.totalReviews) || 0,
        verificationStatus: 'verified',
        activeBatchCount: summary?.activeBatchCount || 0,
        activePackCount: summary?.activePackCount || 0,
        closesAt: summary?.closesAt || null,
        closingTime: store.defaultClosingTime || '',
        openingTime: store.defaultOpeningTime || '',
        openNow: isOpenNow(store.defaultOpeningTime, store.defaultClosingTime),
      };
    });
    batchCache.set(cacheKey, partners);
  }
  res.set('Cache-Control', 'no-store').status(200).json({ success: true, data: { partners } });
}

async function listMyBatches(req, res) {
  const batches = (await Batch.find({ merchantId: req.user.id })
    .populate('reservedForNgoId', 'organizationName')
    .sort({ createdAt: -1 })
    .lean()).map((batch) => ({ ...batch, photoUrl: normalizeDemoPhotoUrl(batch.photoUrl) }));
  res.status(200).json({ success: true, data: { batches } });
}

async function listMyHistory(req, res) {
  const batches = (await Batch.find({ merchantId: req.user.id, status: { $nin: ['withdrawn', 'flagged'] } })
    .sort({ createdAt: -1 }).limit(20)
    .select('itemName photoUrl photoPublicId price maxPerBuyer isDonationOnly storageType consumeWithin allergens keyIngredients ngoPriorityUntil createdAt')
    .lean()).map((batch) => ({ ...batch, photoUrl: normalizeDemoPhotoUrl(batch.photoUrl) }));
  res.status(200).json({ success: true, data: { batches } });
}

// Hidden food must not be handed over: cancel its waiting pickup passes and
// release the NGO pass slots they were holding.
async function recallPendingClaims(batchId) {
  const pendingNgoClaims = await Claim.aggregate([
    { $match: { batchId, status: 'pending', isNgoClaim: true, claimantUserId: { $exists: true } } },
    { $group: { _id: '$claimantUserId', count: { $sum: 1 } } },
  ]);
  await Claim.updateMany({ batchId, status: 'pending' }, { $set: { status: 'recalled' } });
  await Promise.all(pendingNgoClaims.map((row) => User.updateOne(
    { _id: row._id, role: 'ngo' },
    [{ $set: { activeNgoClaimCount: { $max: [0, { $subtract: ['$activeNgoClaimCount', row.count] }] } } }],
  )));
}

async function reportBatch(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, 'BATCH_NOT_FOUND', 'Batch was not found.');
  const deviceToken = req.body?.deviceToken;
  if (typeof deviceToken !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(deviceToken)) {
    throw httpError(400, 'INVALID_REPORTER', 'A valid device token is required to report a batch.');
  }
  const reporterHash = hashIdentifier(deviceToken);
  if (!reporterHash) throw httpError(503, 'REPORTING_NOT_CONFIGURED', 'Batch reporting is temporarily unavailable.');
  if (!['spoilage', 'general'].includes(req.body?.reason)) throw httpError(400, 'INVALID_REPORT_REASON', 'Choose a valid report reason.');
  const reason = req.body.reason;
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 140) : '';
  const now = new Date();
  const windowStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  let reporter = await ReportReporter.findOne({ deviceTokenHash: reporterHash }).lean();
  if (reporter?.shadowMuted) throw httpError(429, 'REPORTER_MUTED', 'Reports from this device are temporarily unavailable.');
  const recentReports = (reporter?.reportTimes || []).filter((time) => new Date(time) > windowStart);
  if (recentReports.length >= 2) throw httpError(429, 'REPORT_LIMIT_REACHED', 'This device can submit up to two reports every 24 hours.');
  if (!(await Batch.exists({ _id: req.params.id }))) throw httpError(404, 'BATCH_NOT_FOUND', 'Batch was not found.');
  if (await Batch.exists({ _id: req.params.id, 'reportLogs.deviceToken': reporterHash })) {
    // The earlier report from this device now shows in this person's My reports.
    await linkDeviceReports(req.user, reporterHash, { batchId: req.params.id });
    throw httpError(409, 'ALREADY_REPORTED', 'You already reported this listing.');
  }
  let photoUrl = '';
  if (req.file) {
    try { photoUrl = await uploadImageBuffer(req.file, { folder: 'salbarkain/report-proof' }); }
    catch { throw httpError(503, 'REPORT_PHOTO_UPLOAD_FAILED', 'The attached photo could not be uploaded. Try again without the photo.'); }
  }
  // A report counts as "verified" only when this same device actually collected
  // food from this batch (a completed, store-verified pickup). Pending, cancelled
  // or expired reservations, and typed-in phone numbers, do not qualify: those
  // let anyone manufacture strikes against a rival listing.
  // Picked up from this batch on this device, or with this buyer or NGO account on any device.
  const accountId = ['user', 'ngo'].includes(req.user?.role) && mongoose.isValidObjectId(req.user.id) ? req.user.id : null;
  const verifiedClaimer = await Claim.exists({ batchId: req.params.id, status: 'completed', $or: [{ deviceToken }, ...(accountId ? [{ claimantUserId: accountId }] : [])] });
  await ReportReporter.updateOne({ deviceTokenHash: reporterHash }, { $setOnInsert: { deviceTokenHash: reporterHash, reportTimes: [], falseFlags: 0, shadowMuted: false } }, { upsert: true });
  const recentReportTimes = {
    $filter: {
      input: { $ifNull: ['$reportTimes', []] },
      as: 'reportedAt',
      cond: { $gt: ['$$reportedAt', windowStart] },
    },
  };
  const reporterReservation = await ReportReporter.findOneAndUpdate(
    {
      deviceTokenHash: reporterHash,
      shadowMuted: { $ne: true },
      $expr: { $lt: [{ $size: recentReportTimes }, 2] },
    },
    [{ $set: { reportTimes: { $concatArrays: [recentReportTimes, [now]] } } }],
    { new: true },
  );
  if (!reporterReservation) throw httpError(429, 'REPORT_LIMIT_REACHED', 'This device can submit up to two reports every 24 hours.');
  const verifiedTotalIncrement = verifiedClaimer ? 1 : 0;
  const verifiedSpoilageIncrement = verifiedClaimer && reason === 'spoilage' ? 1 : 0;
  const batch = await Batch.findOneAndUpdate(
    { _id: req.params.id, status: { $nin: ['expired', 'withdrawn', 'sold_out'] }, 'reportLogs.deviceToken': { $ne: reporterHash } },
    {
      $push: { reportLogs: { deviceToken: reporterHash, reasonType: reason, note, photoUrl, isVerifiedClaimer: Boolean(verifiedClaimer), reportedAt: now }, reportNotes: { reason, note, reportedAt: now } },
      $inc: { reportCount: 1, verifiedTotalFlags: verifiedTotalIncrement, spoilageReportCount: verifiedSpoilageIncrement, verifiedSpoilageFlags: verifiedSpoilageIncrement },
    },
    { new: true, runValidators: true },
  ).select('+reportLogs');
  if (!batch) {
    const exists = await Batch.exists({ _id: req.params.id });
    if (!exists) throw httpError(404, 'BATCH_NOT_FOUND', 'Batch was not found.');
    await linkDeviceReports(req.user, reporterHash, { batchId: req.params.id });
    throw httpError(409, 'ALREADY_REPORTED_OR_HIDDEN', 'You already reported this listing, or it is no longer accepting reports.');
  }
  const shouldHide = batch.verifiedSpoilageFlags >= 2 || batch.verifiedTotalFlags >= 3;
  if (shouldHide || verifiedSpoilageIncrement && batch.verifiedSpoilageFlags === 1) {
    await Batch.updateOne({ _id: batch._id }, { $set: { ...(shouldHide ? { status: 'flagged' } : {}), foodSafetyFlagged: true } });
    if (shouldHide) {
      batch.status = 'flagged';
      await recallPendingClaims(batch._id);
    }
    batch.foodSafetyFlagged = true;
  }
  invalidateBatchCache();
  // Every report also goes to the admin team's Reports queue.
  await recordListingReport({ batch, reason, note, photoUrl, verifiedClaimer, user: req.user, deviceHash: reporterHash });
  res.status(200).json({ success: true, message: RECEIVED_MESSAGE, data: { reportCount: batch.reportCount, spoilageReportCount: batch.spoilageReportCount, verifiedSpoilageFlags: batch.verifiedSpoilageFlags, reason, verifiedClaimer: Boolean(verifiedClaimer), hidden: batch.status === 'flagged' } });
}

// A store gives the remaining packs of a live batch to one verified NGO. The
// batch becomes a free donation held for that NGO; the NGO still claims it and
// shows its pickup pass at the counter, so the handoff stays verified.
async function donateBatch(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, 'BATCH_NOT_FOUND', 'Batch was not found.');
  const ngo = await findVerifiedNgo(req.body?.ngoId);
  if (!ngo) throw httpError(404, 'NGO_NOT_FOUND', 'Choose a verified NGO partner to receive this donation.');
  const now = new Date();
  const batch = await Batch.findOne({ _id: req.params.id, merchantId: req.user.id });
  if (!batch) throw httpError(404, 'BATCH_NOT_FOUND', 'Batch was not found in your store.');
  if (batch.status !== 'active' || batch.remainingQty < 1) throw httpError(409, 'BATCH_NOT_DONATABLE', 'Only a live batch with packs remaining can be donated.');
  const cutoff = Math.min(batch.expiresAt.getTime(), (batch.safeUntil || batch.expiresAt).getTime());
  if (cutoff - now.getTime() < MIN_DONATION_WINDOW_MS) {
    throw httpError(409, 'DONATION_WINDOW_TOO_SHORT', 'This batch closes in less than 10 minutes, too soon for an NGO pickup.');
  }
  Object.assign(batch, {
    isDonationOnly: true, price: 0, isFlashDropEnabled: false, isMagicBayong: false, ngoPriorityUntil: null,
    reservedForNgoId: ngo._id, reservedUntil: donationReservation(new Date(cutoff), now), donatedAt: now,
  });
  await batch.save();
  invalidateBatchCache();
  res.json({ success: true, data: { batch: {
    id: String(batch._id), remainingQty: batch.remainingQty, isDonationOnly: true,
    reservedForNgo: { _id: String(ngo._id), organizationName: ngo.organizationName || ngo.name },
    reservedUntil: batch.reservedUntil,
  } } });
}

// The merchant takes a live listing down (posted by mistake, food no longer
// good). It disappears from the marketplace and maps at once, and any waiting
// pickup passes are cancelled. The record stays for the merchant's archive and
// for pickups that already happened.
// PATCH /api/batches/:id — the store changes a live listing without reposting:
// name, price, quantity, limit per buyer and pickup cutoff. Packs already
// reserved or collected stay counted, so quantity cannot drop below them.
// Reservations made earlier keep the price they were made at.
const EDITABLE_FIELDS = ['itemName', 'price', 'quantity', 'maxPerBuyer', 'expiresAt'];
async function updateBatch(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, 'BATCH_NOT_FOUND', 'Batch was not found.');
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const unknown = Object.keys(body).filter((key) => !EDITABLE_FIELDS.includes(key));
  if (unknown.length) throw httpError(400, 'FIELD_NOT_EDITABLE', 'Only the name, price, quantity, limit per buyer and pickup cutoff can be changed. Remove and repost to change anything else.');
  if (!Object.keys(body).length) throw httpError(400, 'NOTHING_TO_UPDATE', 'Change at least one detail.');

  const now = new Date();
  const current = await Batch.findOne({ _id: req.params.id, merchantId: req.user.id }).lean();
  if (!current) throw httpError(404, 'BATCH_NOT_FOUND', 'Batch was not found in your store.');
  if (!['active', 'sold_out'].includes(current.status) || current.foodSafetyFlagged || new Date(current.expiresAt) <= now) {
    throw httpError(409, 'BATCH_NOT_EDITABLE', 'Only live listings can be edited. This one has closed or is under review.');
  }

  const set = {};
  if (body.itemName !== undefined) {
    const itemName = typeof body.itemName === 'string' ? body.itemName.trim() : '';
    if (!itemName || itemName.length > 120) throw httpError(400, 'INVALID_ITEM_NAME', 'Enter an item name up to 120 characters.');
    set.itemName = itemName;
  }
  if (body.price !== undefined) {
    if (current.isDonationOnly) throw httpError(400, 'INVALID_PRICE', 'Donations stay free.');
    if (!(typeof body.price === 'number' || (typeof body.price === 'string' && /^\d+(?:\.\d{1,2})?$/.test(body.price.trim())))) throw httpError(400, 'INVALID_PRICE', 'Price must be a valid amount.');
    const price = Number(body.price);
    if (!Number.isFinite(price) || price < 0 || price > 100000) throw httpError(400, 'INVALID_PRICE', 'Enter a price of zero or more.');
    if (current.originalPrice != null && price > current.originalPrice) throw httpError(400, 'INVALID_PRICE', `The price cannot be higher than the original price (₱${current.originalPrice}).`);
    if (current.isMagicBayong && current.retailValue != null && price >= current.retailValue) throw httpError(400, 'INVALID_PRICE', 'A Magic Bayong must cost less than its estimated retail value.');
    set.price = Math.round(price * 100) / 100;
  }
  const reserved = current.quantity - current.remainingQty;
  let quantity = current.quantity;
  if (body.quantity !== undefined) {
    quantity = Number(body.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) throw httpError(400, 'INVALID_QUANTITY', 'Quantity must be a whole number from 1 to 10,000.');
    if (quantity < reserved) throw httpError(409, 'QUANTITY_BELOW_RESERVED', `${reserved} ${reserved === 1 ? 'pack is' : 'packs are'} already reserved or collected, so the quantity can't go below ${reserved}.`);
    set.quantity = quantity;
  }
  if (body.maxPerBuyer !== undefined || set.quantity !== undefined) {
    const maxPerBuyer = body.maxPerBuyer !== undefined ? Number(body.maxPerBuyer) : Math.min(current.maxPerBuyer || DEFAULT_MAX_PER_BUYER, quantity);
    if (!Number.isInteger(maxPerBuyer) || maxPerBuyer < 1 || maxPerBuyer > quantity) throw httpError(400, 'INVALID_MAX_PER_BUYER', `Set a per-buyer limit from 1 to ${quantity} (the batch quantity).`);
    set.maxPerBuyer = maxPerBuyer;
  }
  if (body.expiresAt !== undefined) {
    const expiresAt = new Date(body.expiresAt);
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime() + 15 * 60 * 1000) throw httpError(400, 'INVALID_EXPIRY', 'Pickup cutoff must be at least 15 minutes from now.');
    if (current.safeUntil && expiresAt > new Date(current.safeUntil)) throw httpError(400, 'CUTOFF_AFTER_SAFE_TIME', `Pickup cutoff can't be later than the food-safety time (${formatManilaTime(current.safeUntil)}).`);
    if (expiresAt.getTime() > new Date(current.createdAt).getTime() + MAX_LISTING_MS) throw httpError(400, 'CUTOFF_TOO_LATE', 'A listing can stay open for at most 24 hours from when it was posted.');
    const storeHours = await User.findById(req.user.id).select('defaultClosingTime').lean();
    const closing = nextOccurrence(storeHours?.defaultClosingTime || '', now);
    if (closing && expiresAt > closing) throw httpError(400, 'CUTOFF_AFTER_CLOSING', `Pickup cutoff must be at or before your closing time (${formatManilaTime(closing)}).`);
    set.expiresAt = expiresAt;
  }
  if (set.quantity !== undefined) {
    set.remainingQty = set.quantity - reserved;
    set.status = set.remainingQty > 0 ? 'active' : 'sold_out';
  }
  set.editedAt = now;

  // Only save if no one reserved in the meantime; otherwise ask the store to look again.
  const updated = await Batch.findOneAndUpdate(
    { _id: current._id, merchantId: req.user.id, status: current.status, quantity: current.quantity, remainingQty: current.remainingQty },
    { $set: set },
    { new: true, runValidators: true },
  ).lean();
  if (!updated) throw httpError(409, 'BATCH_CHANGED', 'Someone reserved from this listing just now. Check the numbers and save again.');
  invalidateBatchCache();
  res.json({ success: true, data: { batch: {
    id: String(updated._id), itemName: updated.itemName, price: updated.price, quantity: updated.quantity,
    remainingQty: updated.remainingQty, maxPerBuyer: updated.maxPerBuyer, expiresAt: updated.expiresAt,
    status: updated.status, editedAt: updated.editedAt,
  } } });
}

async function removeBatch(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, 'BATCH_NOT_FOUND', 'Batch was not found.');
  const batch = await Batch.findOneAndUpdate(
    { _id: req.params.id, merchantId: req.user.id, status: { $in: ['active', 'sold_out'] } },
    { $set: { status: 'withdrawn', withdrawnAt: new Date(), reservedForNgoId: null, reservedUntil: null } },
    { new: true },
  ).select('_id status withdrawnAt');
  if (!batch) {
    const exists = await Batch.exists({ _id: req.params.id, merchantId: req.user.id });
    if (!exists) throw httpError(404, 'BATCH_NOT_FOUND', 'Batch was not found in your store.');
    throw httpError(409, 'BATCH_NOT_REMOVABLE', 'Only live or sold-out batches can be removed. This one has already closed or is under review.');
  }
  const cancelledPasses = await Claim.countDocuments({ batchId: batch._id, status: 'pending' });
  await recallPendingClaims(batch._id);
  invalidateBatchCache();
  res.json({ success: true, data: { batch: { id: String(batch._id), status: batch.status, withdrawnAt: batch.withdrawnAt }, cancelledPasses } });
}

// PATCH /api/batches/:id/archive { archived } — move a closed listing to Removed, or bring it back.
// Live listings use Remove (DELETE) instead, which also takes them off the marketplace.
async function archiveBatch(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, 'BATCH_NOT_FOUND', 'Batch was not found.');
  const archived = req.body?.archived !== false;
  const now = new Date();
  const closed = { $or: [{ status: { $in: ['expired', 'withdrawn'] } }, { expiresAt: { $lte: now } }, { safeUntil: { $lte: now } }] };
  const batch = await Batch.findOneAndUpdate(
    { _id: req.params.id, merchantId: req.user.id, ...closed },
    { $set: { archivedAt: archived ? now : null } },
    { returnDocument: 'after' },
  ).select('_id archivedAt status').lean();
  if (!batch) {
    const exists = await Batch.exists({ _id: req.params.id, merchantId: req.user.id });
    if (!exists) throw httpError(404, 'BATCH_NOT_FOUND', 'Batch was not found in your store.');
    throw httpError(409, 'BATCH_STILL_LIVE', 'This listing is still live. Use Remove to take it off the marketplace first.');
  }
  res.json({ success: true, data: { batch: { id: String(batch._id), archivedAt: batch.archivedAt, status: batch.status } } });
}

// POST /api/batches/archive-expired — tidy every closed listing into Removed at once.
async function archiveAllExpired(req, res) {
  const now = new Date();
  const result = await Batch.updateMany(
    { merchantId: req.user.id, archivedAt: null, $or: [{ status: 'expired' }, { status: { $in: ['active', 'sold_out'] }, $or: [{ expiresAt: { $lte: now } }, { safeUntil: { $lte: now } }] }] },
    { $set: { archivedAt: now } },
  );
  res.json({ success: true, data: { archived: result.modifiedCount || 0 } });
}

// The chosen NGO cannot collect: release the hold so any verified NGO can claim it.
async function declineDonation(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw httpError(404, 'BATCH_NOT_FOUND', 'Batch was not found.');
  const now = new Date();
  const batch = await Batch.findOneAndUpdate(
    { _id: req.params.id, reservedForNgoId: req.user.id, reservedUntil: { $gt: now } },
    { $set: { reservedUntil: now } },
    { new: true },
  ).select('_id reservedUntil');
  if (!batch) throw httpError(404, 'DONATION_OFFER_NOT_FOUND', 'This donation is no longer reserved for your organization.');
  invalidateBatchCache();
  res.json({ success: true, data: { batch: { id: String(batch._id), reservedUntil: batch.reservedUntil } } });
}

module.exports = { archiveBatch, archiveAllExpired, createBatch, updateBatch, listBatches, listVerifiedPartners, listMyBatches, listMyHistory, reportBatch, donateBatch, declineDonation, removeBatch };
