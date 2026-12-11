// In-app notifications and automatic order messages. These are side effects of
// order actions, so they never throw: a failed notification must not undo a
// reservation, a payment review or an expiry.
const Notification = require('../models/Notification');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const { sendPush } = require('./push');
const { unreadTotal } = require('./unread');

function clip(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function peso(value) {
  return `₱${Number(value || 0).toFixed(2)}`;
}

// Where a notification opens in the app (also used by the phone alert).
function notificationLink(row) {
  if (row.link && row.link.startsWith('/')) return row.link;
  if (row.claimId) return `/messages?order=${row.claimId}`;
  if (row.type === 'new_listing') return row.batchId ? `/?batch=${row.batchId}` : '/';
  // Messages from the admin team and changes to a store's standing open its Store section.
  if (row.type === 'admin_message' || row.type === 'account_standing') return '/workspace?tab=store';
  return '/';
}

// Phone alert for a notification that was just saved, with the new unread total for the app icon.
function alertPhone(userId, row, actions = []) {
  return sendPush(userId, { title: row.title, body: row.body, url: notificationLink(row), tag: row.claimId ? `order-${row.claimId}` : row.type, badge: () => unreadTotal(userId), actions });
}

// actions: buttons on the phone alert, e.g. [{ action: 'extend', title: 'Need more time', url: '/?pass=open&passAction=extend' }].
async function notify(userId, { type, title, body = '', claimId = null, link = '', actions = [] }) {
  if (!userId) return;
  try {
    const row = await Notification.create({ userId, type, title: clip(title, 120), body: clip(body, 240), claimId, ...(link ? { link } : {}) });
    void alertPhone(userId, row, actions);
  } catch (error) {
    console.error('Notification failed:', error.message);
  }
}

// New chat messages: one unread notification per chat, updated in place.
async function notifyMessage(userId, { title, body, claimId }) {
  if (!userId) return;
  try {
    const row = await Notification.findOneAndUpdate(
      { userId, type: 'message', claimId, readAt: null },
      { $set: { title: clip(title, 120), body: clip(body, 240), createdAt: new Date() }, $inc: { count: 1 }, $setOnInsert: { userId, type: 'message', claimId } },
      { upsert: true, returnDocument: 'after' },
    );
    if (row) void alertPhone(userId, row);
  } catch (error) {
    // Two messages at the same instant can race on the upsert; the second one
    // simply lands as its own notification.
    if (error?.code === 11000) return notify(userId, { type: 'message', title, body, claimId });
    console.error('Message notification failed:', error.message);
  }
}

// The chat for an order, created the first time anyone writes in it.
async function ensureConversation(claim) {
  const filter = { claimId: claim._id };
  try {
    return await Conversation.findOneAndUpdate(
      filter,
      { $setOnInsert: { claimId: claim._id, merchantId: claim.merchantId?._id || claim.merchantId, customerId: claim.claimantUserId?._id || claim.claimantUserId } },
      { upsert: true, returnDocument: 'after' },
    );
  } catch (error) {
    if (error?.code === 11000) return Conversation.findOne(filter);
    throw error;
  }
}

// Saves a message and updates the chat's preview and the other side's unread count.
// System notes can be unread for one side only (e.g. a receipt upload is news to the store, not the buyer).
async function appendMessage(conversation, { senderRole, senderId = null, body, unreadFor = 'both' }) {
  const message = await Message.create({ conversationId: conversation._id, claimId: conversation.claimId, senderRole, senderId, body });
  const systemUnread = unreadFor === 'customer' ? { customerUnread: 1 } : unreadFor === 'merchant' ? { merchantUnread: 1 } : { customerUnread: 1, merchantUnread: 1 };
  const unread = senderRole === 'merchant' ? { customerUnread: 1 } : senderRole === 'customer' ? { merchantUnread: 1 } : systemUnread;
  const reset = senderRole === 'merchant' ? { merchantUnread: 0 } : senderRole === 'customer' ? { customerUnread: 0 } : {};
  await Conversation.updateOne(
    { _id: conversation._id },
    { $set: { lastMessageAt: message.createdAt, lastMessagePreview: clip(body, 140), lastSenderRole: senderRole, ...reset }, $inc: unread },
  );
  return message;
}

// An automatic note in the order's chat (only for orders made with an account).
async function postSystemMessage(claim, body, unreadFor = 'both') {
  if (!claim?.claimantUserId) return;
  try {
    const conversation = await ensureConversation(claim);
    await appendMessage(conversation, { senderRole: 'system', body: clip(body, 1000), unreadFor });
  } catch (error) {
    console.error('System message failed:', error.message);
  }
}

module.exports = { notify, notifyMessage, notificationLink, alertPhone, ensureConversation, appendMessage, postSystemMessage, clip, peso };
