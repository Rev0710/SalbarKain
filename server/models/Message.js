const mongoose = require('mongoose');
const { Schema } = mongoose;

const MESSAGE_MAX_LENGTH = 1000;

const messageSchema = new Schema({
  conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true, immutable: true },
  claimId: { type: Schema.Types.ObjectId, ref: 'Claim', required: true, immutable: true },
  // customer = the resident or NGO who reserved; system = automatic order updates.
  senderRole: { type: String, enum: ['customer', 'merchant', 'system'], required: true, immutable: true },
  senderId: { type: Schema.Types.ObjectId, ref: 'User', default: null, immutable: true },
  body: { type: String, required: true, trim: true, minlength: 1, maxlength: MESSAGE_MAX_LENGTH, immutable: true },
}, { timestamps: { createdAt: true, updatedAt: false }, strict: 'throw' });

messageSchema.index({ conversationId: 1, createdAt: -1 });

module.exports = mongoose.model('Message', messageSchema);
module.exports.MESSAGE_MAX_LENGTH = MESSAGE_MAX_LENGTH;
