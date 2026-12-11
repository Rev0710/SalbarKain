const mongoose = require('mongoose');
const { Schema } = mongoose;

const claimSchema = new Schema({
  qrToken: { type: String, required: true, unique: true, immutable: true, select: false },
  batchId: { type: Schema.Types.ObjectId, ref: 'Batch', required: true, index: true },
  merchantId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  claimantUserId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  isNgoClaim: { type: Boolean, default: false, index: true },
  municipality: { type: String, trim: true, maxlength: 100, default: 'Iloilo City', index: true },
  barangay: { type: String, trim: true, maxlength: 100, default: 'General Area', index: true },
  qty: { type: Number, required: true, min: 1, validate: Number.isInteger },
  quantity: { type: Number, min: 1, validate: Number.isInteger },
  priceAtClaim: { type: Number, min: 0, default: 0 },
  totalPrice: { type: Number, min: 0, default: 0 },
  // How the buyer said they will pay: at the store, online to the store's QR, or free (NGO / donation).
  paymentMethod: { type: String, enum: ['store', 'online', 'free'], default: 'store' },
  // Online payments: the buyer pays the store's QR, then uploads proof. Until then
  // the pickup code cannot be redeemed and pickupDeadline is the short payment
  // window; once proof arrives it moves to fullPickupDeadline.
  // awaiting_proof -> proof_submitted -> payment_confirmed (store found the money)
  //                                    \-> proof_rejected (store did not; buyer re-uploads or pays at the store)
  paymentStatus: { type: String, enum: ['not_required', 'awaiting_proof', 'proof_submitted', 'payment_confirmed', 'proof_rejected'], default: 'not_required' },
  paymentReviewedAt: { type: Date, default: null },
  paymentReviewNote: { type: String, trim: true, maxlength: 200, default: '' },
  // No-refund policy: when the buyer accepted it, and whether they cancelled after paying.
  refundPolicyAcceptedAt: { type: Date, default: null },
  cancelledAfterPayment: { type: Boolean, default: false },
  fullPickupDeadline: { type: Date, default: null },
  paymentReference: { type: String, trim: true, maxlength: 40, default: '' },
  paymentSubmittedAt: { type: Date, default: null },
  // Receipt screenshot: private (only the store sees it), never in public responses.
  paymentProof: { type: new Schema({ publicId: String, format: String, dataUrl: String }, { _id: false }), default: undefined, select: false },
  estimatedSavings: { type: Number, min: 0, default: 0 },
  buyerName: { type: String, required: true, trim: true, maxlength: 100 },
  deviceToken: { type: String, required: true, trim: true, maxlength: 100, select: false },
  phone: { type: String, required: true, trim: true, maxlength: 24, select: false },
  safetyAcknowledged: { type: Boolean, required: true, default: false },
  // Pseudonymized (HMAC) network of the device that created the reservation.
  // Used to cap guest holds per network and to flag handoffs verified from the
  // same network that created the claim. Never returned to clients.
  creatorIpHash: { type: String, trim: true, maxlength: 64, select: false, index: true },
  // Reasons an LGU reviewer should double-check this rescue (e.g. same_network_as_store).
  riskFlags: { type: [{ type: String, enum: ['same_network_as_store'] }], default: [] },
  pickupDeadline: { type: Date, required: true, index: true },
  // Late pickups: one 15-minute extension asked by the buyer, extra time given
  // by the store, one automatic grace period for orders already paid online,
  // and the reminders sent before the pass ends.
  buyerExtendedAt: { type: Date, default: null },
  storeExtensions: { type: Number, min: 0, default: 0 },
  autoExtendedAt: { type: Date, default: null },
  onMyWayAt: { type: Date, default: null },
  reminder15At: { type: Date, default: null },
  reminder5At: { type: Date, default: null },
  completedAt: { type: Date, default: null, index: true },
  status: { type: String, enum: ['pending', 'completed', 'expired', 'cancelled', 'recalled'], default: 'pending', required: true, index: true },
  rating: { type: Number, min: 1, max: 5, default: null },
  reviewComment: { type: String, maxlength: 240, trim: true, default: '' },
  reviewedAt: { type: Date, default: null },
}, { timestamps: true, strict: 'throw' });

claimSchema.index({ status: 1, pickupDeadline: 1 });
claimSchema.index({ merchantId: 1, status: 1, rating: 1, reviewedAt: -1 });
claimSchema.index({ deviceToken: 1 }, {
  unique: true,
  partialFilterExpression: { status: 'pending', isNgoClaim: false },
  name: 'one_pending_claim_per_device',
});
claimSchema.index({ phone: 1 }, {
  unique: true,
  partialFilterExpression: { status: 'pending', isNgoClaim: false },
  name: 'one_pending_claim_per_phone',
});

module.exports = mongoose.model('Claim', claimSchema);
