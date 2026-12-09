// Admin team: every admin has their own account, so each approval, suspension
// and recall in the audit log names one accountable person. An admin adds a
// teammate by name and email; the teammate gets a single-use link to set their
// own password (with the admin code). No passwords are shared.
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const httpError = require('../utils/httpError');
const { sendMail } = require('../utils/mailer');
const { recordAdminAction } = require('../utils/adminAudit');

const INVITE_TTL_MS = 48 * 60 * 60 * 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clientUrl() {
  return (process.env.CLIENT_URL || process.env.CLIENT_ORIGINS?.split(',')[0] || 'http://localhost:5173').trim().replace(/\/+$/, '');
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function newInvite() {
  const token = crypto.randomBytes(32).toString('hex');
  return { token, hash: crypto.createHash('sha256').update(token).digest('hex'), expires: new Date(Date.now() + INVITE_TTL_MS) };
}

function teamMember(user, req) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    status: user.verificationStatus,
    invitedBy: user.invitedBy?.name || null,
    lastSignInAt: user.lastSignInAt || null,
    inviteExpires: user.verificationStatus === 'pending' ? user.inviteExpires || null : null,
    createdAt: user.createdAt,
    isYou: String(user._id) === String(req.user.id),
  };
}

// Emails the link when email is set up; the inviting admin can always copy it.
async function deliverInvite(user, inviteUrl, inviterName) {
  try {
    const result = await sendMail({
      to: user.email,
      subject: 'Your SalbarKain admin account',
      text: `Hello ${user.name},\n\n${inviterName} added you to the SalbarKain admin team. Set your password within 48 hours: ${inviteUrl}\n\nYou will also need the admin code from your team lead. If you were not expecting this, ignore this email.`,
      html: `<div style="font-family:Arial,sans-serif;color:#191B18;max-width:560px;margin:auto"><h1 style="font-weight:400">SalbarKain admin team</h1><p>Hello ${escapeHtml(user.name)},</p><p>${escapeHtml(inviterName)} added you to the SalbarKain admin team.</p><p><a href="${escapeHtml(inviteUrl)}" style="display:inline-block;background:#133524;color:#F5EAD6;padding:12px 20px;border-radius:999px;text-decoration:none">Set your password</a></p><p>This single-use link expires in 48 hours. You will also need the admin code from your team lead.</p></div>`,
      devPreview: inviteUrl,
    });
    return Boolean(result?.sent);
  } catch (error) {
    console.error('Admin invite email failed:', { code: error.code || 'EMAIL_FAILED' });
    return false;
  }
}

// GET /api/admin/team
async function listTeam(req, res) {
  const admins = await User.find({ role: 'admin', verificationStatus: { $ne: 'deleted' } })
    .select('name email verificationStatus invitedBy lastSignInAt createdAt +inviteExpires')
    .populate('invitedBy', 'name')
    .sort({ createdAt: 1 }).limit(200).lean();
  res.set('Cache-Control', 'no-store').json({ success: true, data: { team: admins.map((user) => teamMember(user, req)) } });
}

// PATCH /api/admin/team/me { name } — an admin changes the name shown on
// their account, in the team list and in the activity log.
async function renameSelf(req, res) {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 2 || name.length > 100) throw httpError(400, 'INVALID_NAME', 'Enter a name between 2 and 100 characters.');
  const user = await User.findOneAndUpdate({ _id: req.user.id, role: 'admin' }, { $set: { name } }, { new: true }).select('name').lean();
  if (!user) throw httpError(404, 'ADMIN_NOT_FOUND', 'Your admin account was not found.');
  res.json({ success: true, data: { name: user.name } });
}

// POST /api/admin/team { name, email }
async function inviteAdmin(req, res) {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (name.length < 2 || name.length > 100) throw httpError(400, 'INVALID_NAME', 'Enter the teammate’s full name.');
  if (!EMAIL_PATTERN.test(email) || email.length > 254) throw httpError(400, 'INVALID_EMAIL', 'Enter a valid email address.');

  let user = await User.findOne({ email }).select('+inviteTokenHash +inviteExpires');
  if (user && !(user.role === 'admin' && user.verificationStatus === 'pending')) {
    throw httpError(409, 'EMAIL_ALREADY_REGISTERED', 'This email already has a SalbarKain account. Each admin needs their own email address.');
  }
  const isNew = !user;
  const invite = newInvite();
  if (!user) {
    const unusablePasswordHash = await bcrypt.hash(crypto.randomBytes(48).toString('hex'), 10);
    user = new User({
      role: 'admin', name, email, passwordHash: unusablePasswordHash, assignedMunicipality: 'ALL',
      municipality: 'Iloilo City', barangay: 'Unspecified', address: 'SalbarKain admin team, Iloilo',
      location: { type: 'Point', coordinates: [122.55, 10.745] }, verified: false, verificationStatus: 'pending', invitedBy: req.user.id,
    });
  } else {
    user.name = name;
    user.invitedBy = req.user.id;
  }
  user.inviteTokenHash = invite.hash;
  user.inviteExpires = invite.expires;
  await user.save();

  const inviteUrl = `${clientUrl()}/admin/activate?token=${invite.token}`;
  const emailSent = await deliverInvite(user, inviteUrl, req.user.name || 'A SalbarKain admin');
  await recordAdminAction(req, { action: 'admin_invited', targetType: 'user', target: user._id, targetLabel: `${user.name} <${user.email}>`, details: { emailSent, reinvite: !isNew } });
  res.status(isNew ? 201 : 200).json({ success: true, data: { member: teamMember({ ...user.toObject(), invitedBy: { name: req.user.name } }, req), inviteUrl, emailSent } });
}

// POST /api/admin/team/:userId/invite-link — a fresh link for someone who has not set a password yet.
async function renewInvite(req, res) {
  if (!mongoose.isValidObjectId(req.params.userId)) throw httpError(404, 'PENDING_ADMIN_NOT_FOUND', 'No pending admin invitation was found for this person.');
  const user = await User.findOne({ _id: req.params.userId, role: 'admin', verificationStatus: 'pending' }).select('+inviteTokenHash +inviteExpires');
  if (!user) throw httpError(404, 'PENDING_ADMIN_NOT_FOUND', 'No pending admin invitation was found for this person.');
  const invite = newInvite();
  user.inviteTokenHash = invite.hash;
  user.inviteExpires = invite.expires;
  await user.save();
  const inviteUrl = `${clientUrl()}/admin/activate?token=${invite.token}`;
  const emailSent = await deliverInvite(user, inviteUrl, req.user.name || 'A SalbarKain admin');
  await recordAdminAction(req, { action: 'admin_invite_renewed', targetType: 'user', target: user._id, targetLabel: `${user.name} <${user.email}>`, details: { emailSent } });
  res.set('Cache-Control', 'no-store').json({ success: true, data: { inviteUrl, emailSent, inviteExpires: invite.expires } });
}

// PATCH /api/admin/team/:userId { status: 'suspended' | 'verified', reason }
// Removing access never leaves the platform without an active admin, and no
// one can remove their own access.
async function setAdminAccess(req, res) {
  if (!mongoose.isValidObjectId(req.params.userId)) throw httpError(404, 'ADMIN_NOT_FOUND', 'Admin account was not found.');
  const status = req.body?.status;
  if (!['verified', 'suspended'].includes(status)) throw httpError(400, 'INVALID_STATUS', 'Choose whether to remove or restore access.');
  if (String(req.params.userId) === String(req.user.id)) throw httpError(409, 'CANNOT_CHANGE_SELF', 'You can’t change your own admin access. Ask another admin.');
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';
  const user = await User.findOne({ _id: req.params.userId, role: 'admin', verificationStatus: { $ne: 'deleted' } }).select('+inviteTokenHash +inviteExpires +passwordChangedAt');
  if (!user) throw httpError(404, 'ADMIN_NOT_FOUND', 'Admin account was not found.');
  const previous = user.verificationStatus;
  let inviteUrl = null;
  if (status === 'suspended') {
    if (previous === 'suspended') throw httpError(409, 'ALREADY_SUSPENDED', 'This admin’s access is already removed.');
    if (previous === 'verified') {
      const otherActive = await User.countDocuments({ role: 'admin', verificationStatus: 'verified', _id: { $ne: user._id } });
      if (otherActive < 1) throw httpError(409, 'LAST_ADMIN', 'At least one admin must keep access.');
    }
    user.verificationStatus = 'suspended';
    user.verified = false;
    user.inviteTokenHash = null;
    user.inviteExpires = null;
    // Sign-ins already issued stop working straight away.
    user.passwordChangedAt = new Date();
  } else {
    if (previous !== 'suspended') throw httpError(409, 'NOT_SUSPENDED', 'Only removed admins can be restored.');
    // Someone who never set a password gets a fresh invitation instead.
    if (user.invitedBy && !user.lastSignInAt) {
      const invite = newInvite();
      user.verificationStatus = 'pending';
      user.inviteTokenHash = invite.hash;
      user.inviteExpires = invite.expires;
      inviteUrl = `${clientUrl()}/admin/activate?token=${invite.token}`;
    } else {
      user.verificationStatus = 'verified';
      user.verified = true;
    }
  }
  await user.save();
  await recordAdminAction(req, { action: 'admin_access_changed', targetType: 'user', target: user._id, targetLabel: `${user.name} <${user.email}>`, reason, details: { from: previous, to: user.verificationStatus } });
  res.json({ success: true, data: { member: teamMember(user.toObject(), req), inviteUrl } });
}

module.exports = { listTeam, inviteAdmin, renewInvite, setAdminAccess, renameSelf, INVITE_TTL_MS };
