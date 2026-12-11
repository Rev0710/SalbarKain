const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const { unreadCounts } = require('../utils/unread');
const { notificationLink } = require('../utils/notify');
const httpError = require('../utils/httpError');
const { markDeliveredForUser } = require('./messageController');

function view(row) {
  return {
    id: String(row._id),
    type: row.type,
    title: row.title,
    body: row.body,
    orderId: row.claimId ? String(row.claimId) : null,
    batchId: row.batchId ? String(row.batchId) : null,
    link: notificationLink(row),
    count: row.count || 1,
    read: Boolean(row.readAt),
    createdAt: row.createdAt,
  };
}

// GET /api/notifications — newest first, with the unread count for the bell.
async function listNotifications(req, res) {
  const userId = new mongoose.Types.ObjectId(req.user.id);
  const [rows, unreadCount] = await Promise.all([
    Notification.find({ userId }).sort({ createdAt: -1 }).limit(40).lean(),
    Notification.countDocuments({ userId, readAt: null }),
  ]);
  res.set('Cache-Control', 'no-store').json({ success: true, data: { notifications: rows.map(view), unreadCount } });
}

// GET /api/notifications/summary — the small poll behind the header badges.
async function summary(req, res) {
  const counts = await unreadCounts(req.user.id, req.user.role);
  // The app is open on this device: waiting chat messages count as delivered.
  if (counts.unreadMessages > 0) await markDeliveredForUser(req.user);
  res.set('Cache-Control', 'no-store').json({ success: true, data: counts });
}

// PATCH /api/notifications/read { ids: [...] } or { all: true }
async function markRead(req, res) {
  const userId = new mongoose.Types.ObjectId(req.user.id);
  const all = req.body?.all === true;
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  if (!all && (!ids.length || ids.length > 50 || !ids.every((id) => typeof id === 'string' && mongoose.isValidObjectId(id)))) {
    throw httpError(400, 'INVALID_NOTIFICATIONS', 'Choose which notifications to mark as read.');
  }
  const filter = { userId, readAt: null, ...(all ? {} : { _id: { $in: ids } }) };
  const result = await Notification.updateMany(filter, { $set: { readAt: new Date() } });
  res.json({ success: true, data: { updated: result.modifiedCount || 0 } });
}

module.exports = { listNotifications, summary, markRead };
