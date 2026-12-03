const AdminAuditLog = require('../models/AdminAuditLog');

// Records an admin decision. Audit persistence is best-effort: a failed write is
// logged but never undoes or blocks the admin action that already happened.
async function recordAdminAction(req, { action, targetType, target, targetLabel, targetMunicipality, reason, details } = {}) {
  try {
    await AdminAuditLog.create({
      actorId: req.user.id,
      actorName: req.user.name,
      actorJurisdiction: req.user.assignedMunicipality || 'ALL',
      action,
      targetType,
      targetId: target?._id || target,
      targetLabel: String(targetLabel || '').slice(0, 160),
      targetMunicipality: String(targetMunicipality || '').slice(0, 100),
      reason: String(reason || '').slice(0, 300),
      details: details || {},
    });
  } catch (error) {
    console.error('Unable to persist admin audit entry:', { action, code: error.code || error.name });
  }
}

module.exports = { recordAdminAction };
