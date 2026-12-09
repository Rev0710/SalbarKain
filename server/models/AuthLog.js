const mongoose = require('mongoose');
const { Schema } = mongoose;

// Every event name passed to recordAuthEvent must be listed here: the schema is
// strict, so an unlisted name is rejected and the audit entry is silently lost.
const AUTH_EVENTS = [
  'login_success', 'login_failure', 'register_success', 'register_failure', 'rate_limited', 'suspicious_input',
  'lgu_admin_activated', 'password_change_success', 'password_change_failure',
  'password_reset_requested', 'password_reset_success', 'password_reset_failure',
  'profile_update', 'email_change_success', 'email_change_failure',
  'google_login_success', 'google_login_failure',
  'admin_login_success', 'admin_login_failure',
  'admin_activated', 'admin_activation_failure',
];
const SUCCESS_EVENTS = new Set(['login_success', 'register_success', 'lgu_admin_activated', 'password_change_success', 'password_reset_success', 'password_reset_requested', 'profile_update', 'email_change_success', 'google_login_success', 'admin_login_success', 'admin_activated']);

const authLogSchema = new Schema({
  event: { type: String, enum: AUTH_EVENTS, required: true, index: true },
  result: { type: String, enum: ['success', 'failure', 'blocked', 'suspicious'], required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User' },
  emailHash: { type: String, index: true },
  ipHash: { type: String, index: true },
  userAgentHash: { type: String },
  route: { type: String, maxlength: 120 },
  signals: { type: [String], default: [] },
  expiresAt: { type: Date, default: () => new Date(Date.now() + 90 * 24 * 60 * 60 * 1000) },
}, { timestamps: { updatedAt: false }, strict: 'throw' });

authLogSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
authLogSchema.index({ event: 1, createdAt: -1 });

module.exports = mongoose.model('AuthLog', authLogSchema);
module.exports.AUTH_EVENTS = AUTH_EVENTS;
module.exports.SUCCESS_EVENTS = SUCCESS_EVENTS;
