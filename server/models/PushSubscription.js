const mongoose = require('mongoose');
const { Schema } = mongoose;

// A browser or installed app that agreed to receive phone alerts (Web Push).
// One account can have several (phone, laptop). The endpoint is the address
// the browser's push service gave us; it is unique per device.
const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  endpoint: { type: String, required: true, unique: true, trim: true, maxlength: 1000 },
  keys: {
    p256dh: { type: String, required: true, trim: true, maxlength: 200 },
    auth: { type: String, required: true, trim: true, maxlength: 100 },
  },
  userAgent: { type: String, trim: true, maxlength: 200, default: '' },
  lastSuccessAt: { type: Date, default: null },
  failures: { type: Number, min: 0, default: 0 },
}, { timestamps: true, strict: 'throw' });

module.exports = mongoose.model('PushSubscription', schema);
