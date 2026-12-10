const mongoose = require('mongoose');
const { PAYMENT_PROVIDERS } = require('../utils/payment');

const { Schema } = mongoose;

const pointSchema = new Schema({
  type: { type: String, enum: ['Point'], default: 'Point', required: true },
  coordinates: {
    type: [Number], required: true,
    validate: { validator(v) { return v.length === 2 && Number.isFinite(v[0]) && v[0] >= -180 && v[0] <= 180 && Number.isFinite(v[1]) && v[1] >= -90 && v[1] <= 90; }, message: 'Coordinates must be [longitude, latitude] within valid bounds.' },
  },
}, { _id: false });

// How a store accepts payment (see utils/payment.js).
const paymentSettingsSchema = new Schema({
  payAtStore: { type: Boolean, default: true },
  payOnline: { type: Boolean, default: false },
  provider: { type: String, enum: PAYMENT_PROVIDERS, default: 'GCash' },
  accountName: { type: String, trim: true, maxlength: 80, default: '' },
  accountNumber: { type: String, trim: true, maxlength: 40, default: '' },
  qrUrl: { type: String, trim: true, default: '' },
}, { _id: false });

const userSchema = new Schema({
  // 'user' is a resident (buyer) account; partners are merchants and NGOs.
  role: { type: String, enum: ['user', 'merchant', 'ngo', 'admin'], required: true, immutable: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  passwordHash: { type: String, required: true, select: false },
  passwordResetCodeHash: { type: String, default: null, select: false },
  passwordResetExpires: { type: Date, default: null, select: false },
  passwordResetAttempts: { type: Number, default: 0, min: 0, select: false },
  passwordResetRequestedAt: { type: Date, default: null, select: false },
  // Sign-ins issued before this moment stop working (set when the password changes).
  passwordChangedAt: { type: Date, default: null, select: false },
  inviteTokenHash: { type: String, default: null, select: false },
  inviteExpires: { type: Date, default: null, select: false },
  phone: { type: String, trim: true, maxlength: 24 },
  storeName: { type: String, trim: true, maxlength: 120, required() { return this.role === 'merchant'; } },
  category: { type: String, enum: ['bakery', 'eatery', 'grocery', 'other'], required() { return this.role === 'merchant'; } },
  // Residents do not need an address or map pin; partners do.
  address: { type: String, trim: true, maxlength: 300, required() { return this.role !== 'user'; } },
  barangay: { type: String, trim: true, maxlength: 100, required: true, default: 'Unspecified', index: true },
  municipality: { type: String, trim: true, maxlength: 100, required: true, default: 'Unspecified', index: true },
  location: { type: pointSchema, required() { return this.role !== 'user'; } },
  organizationName: { type: String, trim: true, maxlength: 160, required() { return this.role === 'ngo'; } },
  // `verified` remains for existing account compatibility; new KYB uses verificationStatus.
  verified: { type: Boolean, default: false },
  // 'deleted': an admin removed the account; personal details are erased and sign-in is blocked.
  verificationStatus: { type: String, enum: ['pending', 'verified', 'rejected', 'suspended', 'deleted'], default: 'pending', index: true },
  zeroWasteCertified: { type: Boolean, default: false, index: true },
  // Store standing. Reports count only after an admin confirms them: 1-2 are
  // warnings, 3 pauses the store for 7 days, each later one adds another 7 days,
  // and 9 closes the account (see utils/partnerSanctions.js).
  confirmedReports: { type: Number, min: 0, default: 0 },
  suspendedUntil: { type: Date, default: null },
  suspendedByReports: { type: Boolean, default: false, index: true },
  // When a store agreed to the partner guidelines at sign-up.
  guidelinesAcceptedAt: { type: Date, default: null },
  averageRating: { type: Number, min: 0, max: 5, default: 0 },
  totalReviews: { type: Number, min: 0, default: 0 },
  activeNgoClaimCount: { type: Number, min: 0, default: 0 },
  assignedMunicipality: { type: String, trim: true, maxlength: 100, default() { return this.role === 'admin' ? 'ALL' : undefined; }, index: true },
  verifiedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  verifiedAt: { type: Date, default: null },
  rejectionReason: { type: String, trim: true, maxlength: 300, select: false },
  verificationDocPublicId: { type: String, select: false },
  verificationDocFormat: { type: String, select: false },
  verificationDocDataUrl: { type: String, select: false, default: '' },
  verificationDocMimeType: { type: String, select: false, default: '' },
  storefrontPhotoUrl: { type: String, trim: true },
  // Resident profile photo (Cloudinary/ImgBB URL, or a small data URL fallback).
  avatarUrl: { type: String, trim: true, default: '' },
  // Google account id (the ID token's "sub") for residents who use Sign in with Google.
  googleId: { type: String, trim: true, index: { unique: true, sparse: true } },
  storefrontPhotoPublicId: { type: String, trim: true, select: false },
  contactNumber: { type: String, trim: true, maxlength: 24, default: '' },
  defaultClosingTime: { type: String, match: /^(?:[01]\d|2[0-3]):[0-5]\d$/, default: '20:30' },
  // Empty until the store sets it; used for the public "Open now / Closed" label.
  defaultOpeningTime: { type: String, match: /^$|^(?:[01]\d|2[0-3]):[0-5]\d$/, default: '' },
  pickupInstructions: { type: String, trim: true, maxlength: 240, default: '' },
  // Stores only: pay at the counter and/or online to the store's own QR.
  paymentSettings: { type: paymentSettingsSchema, default: undefined },
  // NGOs: a short line about who they serve, shown to stores that donate.
  about: { type: String, trim: true, maxlength: 300, default: '' },
  defaultAllergens: { type: [{ type: String, enum: ['None / Allergen-Free', 'Shrimp / Seafood', 'Peanuts / Tree Nuts', 'Dairy', 'Eggs', 'Gluten / Wheat', 'Pork (Non-Halal)'] }], default: ['None / Allergen-Free'] },
  verificationReviewedAt: { type: Date },
  verificationNote: { type: String, trim: true, maxlength: 300, select: false },
  // Admin team: who invited this admin, and when they last signed in. Each admin
  // has their own account, so every action in the audit log names one person.
  invitedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  lastSignInAt: { type: Date, default: null },
  // Buyers and NGOs: alerts when a store posts new food (in-app and on the phone).
  newListingAlerts: { type: Boolean, default: true },
}, { timestamps: true, strict: 'throw' });

userSchema.index({ location: '2dsphere' });
userSchema.pre('validate', function normalizeLegacyVerification() {
  if (this.verified && this.verificationStatus === 'pending') this.verificationStatus = 'verified';
});
module.exports = mongoose.model('User', userSchema);
