const mongoose = require('mongoose');
const { Schema } = mongoose;

const MESSAGE_MAX_LENGTH = 1000;

const messageSchema = new Schema({
  conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true, immutable: true },
  claimId: { type: Schema.Types.ObjectId, ref: 'Claim', required: true, immutable: true },
  // customer = the resident or NGO who reserved; system = automatic order updates.
  senderRole: { type: String, enum: ['customer', 'merchant', 'system'], required: true, immutable: true },
  senderId: { type: Schema.Types.ObjectId, ref: 'User', default: null, immutable: true },
  body: { type: String, required: true, trim: true, minlength: 1, maxlength: MESSAGE_MAX_LENGTH },
  // Like Messenger: the other side's app received it, then opened the chat.
  deliveredAt: { type: Date, default: null },
  seenAt: { type: Date, default: null },
  // The sender changed the text (within EDIT_WINDOW_MS) or unsent it for everyone.
  // An unsent message keeps no text.
  editedAt: { type: Date, default: null },
  unsentAt: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: true }, strict: 'throw' });

messageSchema.index({ conversationId: 1, createdAt: -1 });
messageSchema.index({ conversationId: 1, updatedAt: -1 });

module.exports = mongoose.model('Message', messageSchema);
module.exports.MESSAGE_MAX_LENGTH = MESSAGE_MAX_LENGTH;
// How long the sender can still edit a message.
module.exports.EDIT_WINDOW_MS = 15 * 60 * 1000;
module.exports.UNSENT_TEXT = 'Message unsent';
