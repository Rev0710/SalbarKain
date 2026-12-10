const mongoose = require('mongoose');
const { Schema } = mongoose;

// Append-only trail of LGU admin decisions. Each entry records who acted, in
// which jurisdiction, on what, and why — so approvals, suspensions, recalls and
// invitations can be reviewed later instead of only keeping the last reviewer.
const ADMIN_ACTIONS = [
  'partner_approved', 'partner_rejected', 'partner_suspended',
  'batch_restored', 'batch_dismissed', 'batch_recalled', 'merchant_suspended_from_report',
  'lgu_officer_invited', 'lgu_invite_renewed', 'lgu_officer_status_changed',
  'partner_certification_changed', 'partner_location_corrected', 'partner_deleted',
  'admin_invited', 'admin_invite_renewed', 'admin_access_changed',
  'report_confirmed', 'report_dismissed', 'report_resolved', 'merchant_messaged', 'partner_auto_suspended', 'partner_auto_closed',
];

const schema = new Schema({
  actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  actorName: { type: String, trim: true, maxlength: 100 },
  actorJurisdiction: { type: String, trim: true, maxlength: 100, required: true, index: true },
  action: { type: String, enum: ADMIN_ACTIONS, required: true, index: true },
  targetType: { type: String, enum: ['user', 'batch', 'report'], required: true },
  targetId: { type: Schema.Types.ObjectId, required: true, index: true },
  targetLabel: { type: String, trim: true, maxlength: 160, default: '' },
  targetMunicipality: { type: String, trim: true, maxlength: 100, default: '', index: true },
  reason: { type: String, trim: true, maxlength: 300, default: '' },
  details: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: { updatedAt: false }, strict: 'throw' });

schema.index({ createdAt: -1 });

module.exports = mongoose.model('AdminAuditLog', schema);
module.exports.ADMIN_ACTIONS = ADMIN_ACTIONS;
