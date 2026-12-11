const mongoose = require('mongoose');
const { Schema } = mongoose;

// report_update: the outcome of a report someone sent. admin_message: a note from
// the admin team to a store. account_standing: a warning, pause or reactivation.
const NOTIFICATION_TYPES = ['message', 'order_new', 'payment_proof', 'payment_confirmed', 'payment_rejected', 'order_cancelled', 'order_expired', 'new_listing', 'report_update', 'admin_message', 'account_standing', 'pickup_reminder', 'pickup_extended'];

const notificationSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  type: { type: String, enum: NOTIFICATION_TYPES, required: true, immutable: true },
  title: { type: String, trim: true, maxlength: 120, required: true },
  body: { type: String, trim: true, maxlength: 240, default: '' },
  claimId: { type: Schema.Types.ObjectId, ref: 'Claim', default: null, immutable: true },
  // New listings: the store that posted and its latest batch. Several posts by
  // one store collapse into a single unread notification.
  merchantId: { type: Schema.Types.ObjectId, ref: 'User', default: null, immutable: true },
  batchId: { type: Schema.Types.ObjectId, ref: 'Batch', default: null },
  // Where the notification opens, when it isn't an order or a listing (for example the reports log).
  link: { type: String, trim: true, maxlength: 120, default: '', match: /^(\/[^\s]*)?$/ },
  // New messages in one chat collapse into a single unread notification.
  count: { type: Number, min: 1, default: 1 },
  readAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
}, { strict: 'throw' });

notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, readAt: 1 });
// Old notifications clear themselves after 60 days.
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 24 * 60 * 60 });

module.exports = mongoose.model('Notification', notificationSchema);
module.exports.NOTIFICATION_TYPES = NOTIFICATION_TYPES;
