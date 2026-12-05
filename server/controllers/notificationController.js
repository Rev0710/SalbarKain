const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const Conversation = require('../models/Conversation');
const httpError = require('../utils/httpError');

function view(row) {
  return {
    id: String(row._id),
    type: row.type,
    title: row.title,
    body: row.body,
    orderId: row.claimId ? String(row.claimId) : null,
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
  const userId = new mongoose.Types.ObjectId(req.user.id);
  const unreadField = req.user.role === 'merchant' ? '$merchantUnread' : '$customerUnread';
  const owner = req.user.role === 'merchant' ? { merchantId: userId } : { customerId: userId };
  const [unreadNotifications, unreadRows] = await Promise.all([
    Notification.countDocuments({ userId, readAt: null }),
    Conversation.aggregate([{ $match: owner }, { $group: { _id: null, total: { $sum: unreadField } } }]),
  ]);
  res.set('Cache-Control', 'no-store').json({ success: true, data: { unreadNotifications, unreadMessages: unreadRows[0]?.total || 0 } });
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
