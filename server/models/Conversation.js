const mongoose = require('mongoose');
const { Schema } = mongoose;

// One chat per order, between the store and the resident or NGO who reserved it.
const conversationSchema = new Schema({
  claimId: { type: Schema.Types.ObjectId, ref: 'Claim', required: true, unique: true, immutable: true },
  merchantId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  lastMessageAt: { type: Date, default: Date.now },
  lastMessagePreview: { type: String, trim: true, maxlength: 140, default: '' },
  lastSenderRole: { type: String, enum: ['customer', 'merchant', 'system'], default: 'system' },
  // Messages each side has not opened yet.
  merchantUnread: { type: Number, min: 0, default: 0 },
  customerUnread: { type: Number, min: 0, default: 0 },
}, { timestamps: true, strict: 'throw' });

conversationSchema.index({ merchantId: 1, lastMessageAt: -1 });
conversationSchema.index({ customerId: 1, lastMessageAt: -1 });

module.exports = mongoose.model('Conversation', conversationSchema);
