const cloudinary = require('../config/cloudinary');
const { uploadImageBuffer } = require('../utils/uploadImage');
const mongoose = require('mongoose');
const User = require('../models/User');
const Batch = require('../models/Batch');
const Claim = require('../models/Claim');
const httpError = require('../utils/httpError');
const { batchCache, invalidateBatchCache } = require('../utils/cache');

const ALLERGENS = ['None / Allergen-Free', 'Shrimp / Seafood', 'Peanuts / Tree Nuts', 'Dairy', 'Eggs', 'Gluten / Wheat', 'Pork (Non-Halal)'];
const { ILOILO_LOCALITIES, LEGACY_LOCALITIES } = require('../utils/iloiloPlaces');
const { TIME_PATTERN } = require('../utils/storeHours');
const { PAYMENT_PROVIDERS, ownerPaymentSettings } = require('../utils/payment');

const ILOILO_MUNICIPALITIES = [...ILOILO_LOCALITIES, ...LEGACY_LOCALITIES];

function cleanProfilePart(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value.trim();
  return !cleaned || /^unspecified$/i.test(cleaned) ? '' : cleaned;
}

function profileFields(user) {
  const municipality = cleanProfilePart(user.municipality);
  return {
    id: user._id.toString(), role: user.role, name: user.name, email: user.email,
    storeName: user.storeName, organizationName: user.role === 'merchant' ? user.storeName : user.organizationName,
    category: user.category, address: cleanProfilePart(user.address),
    barangay: cleanProfilePart(user.barangay), municipality: !municipality || /^iloilo province$/i.test(municipality) ? 'Iloilo City' : municipality,
    location: user.location, storefrontPhotoUrl: user.storefrontPhotoUrl || '',
    contactNumber: user.contactNumber || user.phone || '',
    defaultClosingTime: user.defaultClosingTime || '20:30',
    defaultOpeningTime: user.defaultOpeningTime || '',
    pickupInstructions: user.pickupInstructions || '',
    paymentSettings: user.role === 'merchant' ? ownerPaymentSettings(user) : undefined,
    about: user.role === 'ngo' ? user.about || '' : undefined,
    contactPerson: user.role === 'ngo' ? user.name : undefined,
    defaultAllergens: Array.isArray(user.defaultAllergens) && user.defaultAllergens.length ? user.defaultAllergens : ['None / Allergen-Free'],
    verificationStatus: user.verified ? 'verified' : (user.verificationStatus || 'pending'),
    verifiedBy: user.verifiedBy ? { name: user.verifiedBy.name, municipality: user.verifiedBy.assignedMunicipality } : null,
    verificationDocUrl: user.verificationDocPublicId && user.verificationDocFormat
      ? cloudinary.utils.private_download_url(user.verificationDocPublicId, user.verificationDocFormat, {
        resource_type: 'raw', type: 'private', expires_at: Math.floor(Date.now() / 1000) + 300,
      }) : user.verificationDocDataUrl || '',
  };
}

async function getMerchantProfile(req, res) {
  const user = await User.findOne({ _id: req.user.id, role: 'merchant' })
    .select('+verificationDocPublicId +verificationDocFormat +verificationDocDataUrl')
    .populate('verifiedBy', 'name assignedMunicipality')
    .lean();
  if (!user) throw httpError(404, 'MERCHANT_NOT_FOUND', 'Merchant account was not found.');
  let profile;
  try { profile = profileFields(user); } catch { throw httpError(503, 'DOCUMENT_UNAVAILABLE', 'The permit link could not be created right now.'); }
  res.set('Cache-Control', 'no-store').json({ success: true, data: { profile } });
}

async function updateMerchantProfile(req, res) {
  const user = await User.findOne({ _id: req.user.id, role: 'merchant' }).select('+storefrontPhotoPublicId');
  if (!user) throw httpError(404, 'MERCHANT_NOT_FOUND', 'Merchant account was not found.');

  // Store name and municipality are what the LGU checked against the business
  // permit, and municipality decides where the store appears and is reviewed. Once an
  // account is verified (or suspended) they can no longer be changed here;
  // otherwise a verified store could rename itself or move after review.
  const accountStatus = ['suspended', 'rejected'].includes(user.verificationStatus)
    ? user.verificationStatus
    : user.verified ? 'verified' : (user.verificationStatus || 'pending');
  const identityLocked = ['verified', 'suspended'].includes(accountStatus);
  const requestedName = req.body.storeName ?? req.body.organizationName;
  const nameChanged = typeof requestedName === 'string' && requestedName.trim() !== String(user.storeName || '').trim();
  // Legacy accounts saved before municipality was required may still fill it in once.
  const currentMunicipality = String(user.municipality || '').trim();
  const municipalityChanged = typeof req.body.municipality === 'string'
    && ILOILO_MUNICIPALITIES.includes(currentMunicipality)
    && req.body.municipality.trim() !== currentMunicipality;
  if (identityLocked && (nameChanged || municipalityChanged)) {
    throw httpError(409, 'IDENTITY_LOCKED', 'Your store name and municipality are locked after verification. Contact the SalbarKain admin team to change them.');
  }

  const update = {};
  const requestedStoreName = req.body.storeName ?? req.body.organizationName;
  if (requestedStoreName !== undefined) {
    if (typeof requestedStoreName !== 'string' || requestedStoreName.trim().length < 2 || requestedStoreName.trim().length > 120) {
      throw httpError(400, 'INVALID_STORE_NAME', 'Store name must be between 2 and 120 characters.');
    }
    update.storeName = requestedStoreName.trim();
  }
  if (req.body.category !== undefined) {
    if (!['bakery', 'eatery', 'grocery', 'other'].includes(req.body.category)) throw httpError(400, 'INVALID_CATEGORY', 'Choose a valid business category.');
    update.category = req.body.category;
  }
  if (req.body.municipality !== undefined) {
    if (typeof req.body.municipality !== 'string' || !ILOILO_MUNICIPALITIES.includes(req.body.municipality.trim())) throw httpError(400, 'INVALID_MUNICIPALITY', 'Choose a valid Iloilo municipality or city.');
    update.municipality = req.body.municipality.trim();
  }
  if (req.body.barangay !== undefined) {
    if (typeof req.body.barangay !== 'string' || req.body.barangay.trim().length > 100 || /^unspecified$/i.test(req.body.barangay.trim())) throw httpError(400, 'INVALID_BARANGAY', 'Enter a barangay name, or leave it blank.');
    update.barangay = req.body.barangay.trim();
  }
  if (req.body.address !== undefined) {
    if (typeof req.body.address !== 'string' || req.body.address.trim().length < 3 || req.body.address.trim().length > 300 || /^unspecified$/i.test(req.body.address.trim())) throw httpError(400, 'INVALID_ADDRESS', 'Enter a street or landmark address up to 300 characters.');
    update.address = req.body.address.trim();
  }
  if (req.body.contactNumber !== undefined) {
    if (typeof req.body.contactNumber !== 'string' || req.body.contactNumber.trim().length > 24) throw httpError(400, 'INVALID_CONTACT_NUMBER', 'Enter a contact number up to 24 characters.');
    update.contactNumber = req.body.contactNumber.trim();
  }
  if (req.body.defaultClosingTime !== undefined) {
    if (typeof req.body.defaultClosingTime !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(req.body.defaultClosingTime)) throw httpError(400, 'INVALID_CLOSING_TIME', 'Choose a valid closing time in HH:MM format.');
    update.defaultClosingTime = req.body.defaultClosingTime;
  }
  if (req.body.defaultOpeningTime !== undefined) {
    if (typeof req.body.defaultOpeningTime !== 'string' || !(req.body.defaultOpeningTime === '' || TIME_PATTERN.test(req.body.defaultOpeningTime))) throw httpError(400, 'INVALID_OPENING_TIME', 'Choose a valid opening time in HH:MM format.');
    update.defaultOpeningTime = req.body.defaultOpeningTime;
  }
  if (req.body.pickupInstructions !== undefined) {
    if (typeof req.body.pickupInstructions !== 'string' || req.body.pickupInstructions.trim().length > 240) throw httpError(400, 'INVALID_PICKUP_INSTRUCTIONS', 'Pickup instructions must be 240 characters or fewer.');
    update.pickupInstructions = req.body.pickupInstructions.trim();
  }
  if (req.body.defaultAllergens !== undefined) {
    let allergens = req.body.defaultAllergens;
    if (typeof allergens === 'string') { try { allergens = JSON.parse(allergens); } catch { allergens = null; } }
    if (!Array.isArray(allergens) || allergens.length < 1 || allergens.length > ALLERGENS.length || allergens.some(tag => !ALLERGENS.includes(tag)) || new Set(allergens).size !== allergens.length || (allergens.includes('None / Allergen-Free') && allergens.length !== 1)) {
      throw httpError(400, 'INVALID_DEFAULT_ALLERGENS', 'Choose valid default allergen tags. Allergen-free cannot be combined with other tags.');
    }
    update.defaultAllergens = allergens;
  }

  const locationChanged = Object.hasOwn(update, 'municipality') || Object.hasOwn(update, 'barangay');
  if (locationChanged) {
    if (!Object.hasOwn(update, 'municipality') && !ILOILO_MUNICIPALITIES.includes(String(user.municipality || '').trim())) update.municipality = 'Iloilo City';
    if (!Object.hasOwn(update, 'barangay') && (!user.barangay || /^unspecified$/i.test(String(user.barangay).trim()))) update.barangay = '';
  }

  const uploadedUrl = req.file ? await uploadImageBuffer(req.file, { folder: 'salbarkain/storefronts' }) : null;
  const oldPublicId = user.storefrontPhotoPublicId;
  if (uploadedUrl) { update.storefrontPhotoUrl = uploadedUrl; update.storefrontPhotoPublicId = undefined; }
  try {
    Object.assign(user, update);
    await user.save();
  } catch (error) {
    throw error;
  }
  if (locationChanged) {
    const locationUpdate = { municipality: user.municipality, barangay: user.barangay };
    // Only listings and reservations that are still open follow the new pickup
    // location. Completed pickups keep the location recorded when they happened,
    // so past LGU impact reports do not change after the fact.
    await Promise.all([
      Batch.updateMany({ merchantId: user._id, status: 'active' }, { $set: { ...locationUpdate, address: user.address } }),
      Claim.updateMany({ merchantId: user._id, status: 'pending' }, { $set: locationUpdate }),
    ]);
  }
  if (uploadedUrl && oldPublicId) await cloudinary.uploader.destroy(oldPublicId, { resource_type: 'image' }).catch(() => {});
  batchCache.flushAll();
  invalidateBatchCache();
  const refreshed = await User.findById(user._id).select('+verificationDocPublicId +verificationDocFormat +verificationDocDataUrl').populate('verifiedBy', 'name assignedMunicipality').lean();
  let profile;
  try { profile = profileFields(refreshed); } catch { throw httpError(503, 'DOCUMENT_UNAVAILABLE', 'The permit link could not be created right now.'); }
  const sessionUser = {
    id: profile.id, role: profile.role, name: profile.name, email: profile.email,
    storeName: profile.storeName, organizationName: profile.organizationName,
    category: profile.category, storefrontPhotoUrl: profile.storefrontPhotoUrl,
    address: profile.address, barangay: profile.barangay, municipality: profile.municipality,
    verificationStatus: profile.verificationStatus,
  };
  res.set('Cache-Control', 'no-store').json({ success: true, data: { profile, user: sessionUser } });
}

// Form fields arrive as text ('true' / 'false') because the QR photo makes this multipart.
function formBoolean(value, field) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  throw httpError(400, 'INVALID_PAYMENT_SETTINGS', `Choose whether ${field} is on or off.`);
}

// Pay at the store and/or pay online to the store's own e-wallet or bank QR.
async function updatePaymentSettings(req, res) {
  const user = await User.findOne({ _id: req.user.id, role: 'merchant' });
  if (!user) throw httpError(404, 'MERCHANT_NOT_FOUND', 'Merchant account was not found.');
  const body = req.body || {};
  const current = ownerPaymentSettings(user);
  const payAtStore = formBoolean(body.payAtStore ?? current.payAtStore, 'paying at the store');
  const payOnline = formBoolean(body.payOnline ?? current.payOnline, 'paying online');
  if (!payAtStore && !payOnline) throw httpError(400, 'PAYMENT_METHOD_REQUIRED', 'Turn on at least one way for buyers to pay.');

  const provider = body.provider ?? current.provider;
  if (!PAYMENT_PROVIDERS.includes(provider)) throw httpError(400, 'INVALID_PAYMENT_PROVIDER', 'Choose GCash, Maya, Bank transfer, or Other.');
  const accountName = typeof (body.accountName ?? current.accountName) === 'string' ? String(body.accountName ?? current.accountName).trim() : '';
  const accountNumber = typeof (body.accountNumber ?? current.accountNumber) === 'string' ? String(body.accountNumber ?? current.accountNumber).trim() : '';
  if (accountName.length > 80) throw httpError(400, 'INVALID_ACCOUNT_NAME', 'Account name must be 80 characters or fewer.');
  if (accountNumber && !/^[0-9 +\-]{4,40}$/.test(accountNumber)) throw httpError(400, 'INVALID_ACCOUNT_NUMBER', 'Account number can only have digits, spaces, + and -.');

  const removeQr = body.removeQr === 'true' || body.removeQr === true;
  let qrUrl = removeQr ? '' : current.qrUrl;
  if (req.file) qrUrl = await uploadImageBuffer(req.file, { folder: 'salbarkain/payment-qr' });
  if (payOnline) {
    if (!qrUrl) throw httpError(400, 'PAYMENT_QR_REQUIRED', 'Upload your payment QR code to accept online payment.');
    if (accountName.length < 2) throw httpError(400, 'INVALID_ACCOUNT_NAME', 'Enter the account name buyers will see when they pay (at least 2 characters).');
  }

  user.paymentSettings = { payAtStore, payOnline, provider, accountName, accountNumber, qrUrl };
  await user.save();
  // Listings show which payment options each store accepts.
  invalidateBatchCache();
  res.set('Cache-Control', 'no-store').json({ success: true, data: { paymentSettings: ownerPaymentSettings(user) } });
}

async function merchantRecognition(req, res) {
  const merchantId = req.user.id;
  const [rescues, batches] = await Promise.all([
    Claim.countDocuments({ merchantId, status: 'completed' }),
    Batch.countDocuments({ merchantId, status: 'active', remainingQty: { $gt: 0 }, expiresAt: { $gt: new Date() } }),
  ]);
  res.json({ success: true, data: { completedRescues: rescues, activeBatches: batches } });
}

function publicReview(review) {
  return {
    id: review._id.toString(),
    buyerFirstName: (review.buyerName || 'Food saver').trim().split(/\s+/)[0],
    itemName: review.batchId?.itemName || 'Food rescue',
    rating: review.rating,
    reviewComment: review.reviewComment || '',
    reviewedAt: review.reviewedAt,
  };
}

async function getMerchantReviews(req, res) {
  const merchant = await User.findOne({ _id: req.user.id, role: 'merchant' }).select('averageRating totalReviews').lean();
  if (!merchant) throw httpError(404, 'MERCHANT_NOT_FOUND', 'Merchant account was not found.');
  const reviews = await Claim.find({ merchantId: req.user.id, status: 'completed', rating: { $gte: 1, $lte: 5 } })
    .select('buyerName rating reviewComment reviewedAt batchId')
    .populate('batchId', 'itemName')
    .sort({ reviewedAt: -1 }).limit(100).lean();
  res.set('Cache-Control', 'no-store').json({ success: true, data: {
    averageRating: Number(merchant.averageRating) || 0,
    totalReviews: Number(merchant.totalReviews) || 0,
    reviews: reviews.map(publicReview),
  } });
}

async function getPublicMerchantReviews(req, res) {
  if (!mongoose.isValidObjectId(req.params.merchantId)) throw httpError(404, 'MERCHANT_NOT_FOUND', 'Food partner was not found.');
  const merchant = await User.findOne({ _id: req.params.merchantId, role: 'merchant', $or: [{ verificationStatus: 'verified' }, { verified: true }] })
    .select('averageRating totalReviews').lean();
  if (!merchant) throw httpError(404, 'MERCHANT_NOT_FOUND', 'Food partner was not found.');
  const reviews = await Claim.find({ merchantId: merchant._id, status: 'completed', rating: { $gte: 1, $lte: 5 } })
    .select('buyerName rating reviewComment reviewedAt batchId')
    .populate('batchId', 'itemName')
    .sort({ reviewedAt: -1 }).limit(2).lean();
  res.set('Cache-Control', 'no-store').json({ success: true, data: {
    averageRating: Number(merchant.averageRating) || 0,
    totalReviews: Number(merchant.totalReviews) || 0,
    reviews: reviews.map(publicReview),
  } });
}

function distanceKm(from, to) {
  if (!Array.isArray(from) || !Array.isArray(to) || from.length !== 2 || to.length !== 2) return null;
  const [lng1, lat1] = from.map(Number); const [lng2, lat2] = to.map(Number);
  if (![lng1, lat1, lng2, lat2].every(Number.isFinite)) return null;
  const rad = (value) => value * Math.PI / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return Number((6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(1));
}

// Verified NGO partners a store can donate to, nearest first, with how busy
// they are (active pickup passes out of 3) and how much they have collected.
async function listVerifiedNgos(req, res) {
  const [merchant, ngos] = await Promise.all([
    User.findById(req.user.id).select('location').lean(),
    User.find({ role: 'ngo', $or: [{ verificationStatus: 'verified' }, { verified: true }], verificationStatus: { $nin: ['suspended', 'rejected'] } })
      .select('organizationName name barangay municipality location storefrontPhotoUrl activeNgoClaimCount about contactNumber phone').limit(300).lean(),
  ]);
  const ids = ngos.map((ngo) => ngo._id);
  const totals = ids.length ? await Claim.aggregate([
    { $match: { status: 'completed', claimantUserId: { $in: ids }, 'riskFlags.0': { $exists: false } } },
    { $group: { _id: '$claimantUserId', packs: { $sum: { $ifNull: ['$quantity', '$qty'] } } } },
  ]) : [];
  const packsById = new Map(totals.map((row) => [String(row._id), Number(row.packs) || 0]));
  const result = ngos.map((ngo) => ({
    id: String(ngo._id),
    organizationName: ngo.organizationName || ngo.name,
    barangay: cleanProfilePart(ngo.barangay),
    municipality: cleanProfilePart(ngo.municipality) || 'Iloilo City',
    location: ngo.location,
    photoUrl: ngo.storefrontPhotoUrl || '',
    // From the NGO's own profile, so stores know who they are donating to and how to reach them.
    about: ngo.about || '',
    contactNumber: ngo.contactNumber || ngo.phone || '',
    activePasses: Math.max(0, Number(ngo.activeNgoClaimCount) || 0),
    completedPacks: packsById.get(String(ngo._id)) || 0,
    distanceKm: distanceKm(merchant?.location?.coordinates, ngo.location?.coordinates),
  })).sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || a.organizationName.localeCompare(b.organizationName));
  res.set('Cache-Control', 'no-store').json({ success: true, data: { ngos: result } });
}

module.exports = { listVerifiedNgos, getMerchantProfile, updateMerchantProfile, updatePaymentSettings, merchantRecognition, getMerchantReviews, getPublicMerchantReviews, profileFields, ILOILO_MUNICIPALITIES };
