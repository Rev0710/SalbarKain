const mongoose = require('mongoose');
const { Schema } = mongoose;

// One report for the admin team to review.
//  - listing: a buyer or NGO reports a store's food listing (unsafe food, or a
//    misleading listing / closed store). Confirmed ones count toward the store's
//    standing (utils/partnerSanctions.js).
//  - system: a store reports a problem with the SalbarKain app itself.
const REPORT_REASONS = {
  listing: ['spoilage', 'general'],
  system: ['bug', 'payments', 'scanner', 'listings', 'notifications', 'account', 'other'],
};

const messageSchema = new Schema({
  // 'team' = the SalbarKain admin team, 'store' = the store's reply.
  from: { type: String, enum: ['team', 'store'], default: 'team' },
  fromName: { type: String, trim: true, maxlength: 100, required: true },
  body: { type: String, trim: true, maxlength: 500, required: true },
  sentAt: { type: Date, default: Date.now },
}, { _id: false });

const reportSchema = new Schema({
  kind: { type: String, enum: Object.keys(REPORT_REASONS), required: true, index: true },
  reason: { type: String, required: true, validate: { validator(value) { return (REPORT_REASONS[this.kind] || []).includes(value); }, message: 'Invalid report reason.' } },
  note: { type: String, trim: true, maxlength: 600, default: '' },
  photoUrl: { type: String, trim: true, default: '' },
  // The store the report is about (listing), or the store that sent it (system).
  merchantId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  storeName: { type: String, trim: true, maxlength: 160, default: '' },
  batchId: { type: Schema.Types.ObjectId, ref: 'Batch', default: null },
  itemName: { type: String, trim: true, maxlength: 160, default: '' },
  reporterId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  reporterRole: { type: String, enum: ['user', 'ngo', 'merchant', 'guest'], default: 'guest' },
  reporterName: { type: String, trim: true, maxlength: 100, default: '' },
  // Hashed device of the reporter, so a report sent before signing in (or before an
  // account existed) still shows in that person's My reports. Never sent to clients.
  reporterDeviceHash: { type: String, trim: true, maxlength: 128, default: '', select: false },
  // The reporter collected food from this listing (a store-verified pickup).
  verifiedClaimer: { type: Boolean, default: false },
  page: { type: String, trim: true, maxlength: 80, default: '' },
  status: { type: String, enum: ['open', 'confirmed', 'dismissed', 'resolved'], default: 'open', index: true },
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  reviewedByName: { type: String, trim: true, maxlength: 100, default: '' },
  reviewedAt: { type: Date, default: null },
  // Kept for the admin team; never shown to the reporter.
  decisionNote: { type: String, trim: true, maxlength: 300, default: '' },
  // For app problems: the answer the store sees.
  reply: { type: String, trim: true, maxlength: 500, default: '' },
  messages: { type: [messageSchema], default: [] },
  // For confirmed listing reports: which confirmed report this was for the store, and what followed.
  strikeNumber: { type: Number, min: 0, default: 0 },
  outcome: { type: String, enum: ['', 'warning', 'suspended', 'closed'], default: '' },
  // When the person who sent the report last opened their reports, so new answers show as new.
  reporterSeenAt: { type: Date, default: null },
  // The store answered the team; cleared when an admin replies or reviews it.
  storeRepliedAt: { type: Date, default: null },
}, { timestamps: true });

reportSchema.index({ status: 1, createdAt: -1 });
reportSchema.index({ merchantId: 1, kind: 1, createdAt: -1 });
reportSchema.index({ reporterId: 1, createdAt: -1 });
reportSchema.index({ reporterDeviceHash: 1, reporterId: 1 });
reportSchema.index({ batchId: 1 });

module.exports = mongoose.model('Report', reportSchema);
module.exports.REPORT_REASONS = REPORT_REASONS;
