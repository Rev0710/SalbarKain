// Unread totals for one account: notifications plus unread chat messages. Used
// by the header badges and by phone alerts to set the number on the app icon.
const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const Conversation = require('../models/Conversation');
const User = require('../models/User');

async function unreadCounts(userId, role) {
  const id = new mongoose.Types.ObjectId(String(userId));
  const accountRole = role || (await User.findById(id).select('role').lean())?.role;
  const unreadField = accountRole === 'merchant' ? '$merchantUnread' : '$customerUnread';
  const owner = accountRole === 'merchant' ? { merchantId: id } : { customerId: id };
  const [unreadNotifications, rows] = await Promise.all([
    Notification.countDocuments({ userId: id, readAt: null }),
    Conversation.aggregate([{ $match: owner }, { $group: { _id: null, total: { $sum: unreadField } } }]),
  ]);
  return { unreadNotifications, unreadMessages: rows[0]?.total || 0 };
}

async function unreadTotal(userId, role) {
  try {
    const counts = await unreadCounts(userId, role);
    return counts.unreadNotifications + counts.unreadMessages;
  } catch {
    return null;
  }
}

module.exports = { unreadCounts, unreadTotal };
