const mongoose = require('mongoose');
const Claim = require('../models/Claim');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const Notification = require('../models/Notification');
const httpError = require('../utils/httpError');
const { privateImageUrl } = require('../utils/uploadImage');
const { ensureConversation, appendMessage, notifyMessage, clip } = require('../utils/notify');

const { MESSAGE_MAX_LENGTH, EDIT_WINDOW_MS, UNSENT_TEXT } = Message;
// A chat stays open while the order is active and for this long after it ends,
// so a buyer who paid but missed the pickup can still sort it out with the store.
const CHAT_OPEN_AFTER_ORDER_MS = 7 * 24 * 60 * 60 * 1000;
// Orders a resident or NGO sees in Messages even before anyone has written.
const RECENT_ORDER_DAYS = 14;
const THREAD_PAGE = 100;

const CLAIM_FIELDS = '+paymentProof batchId merchantId claimantUserId isNgoClaim buyerName qty priceAtClaim totalPrice paymentMethod paymentStatus paymentReference pickupDeadline completedAt status createdAt';
const POPULATE = [
  { path: 'batchId', select: 'itemName photoUrl' },
  { path: 'merchantId', select: 'storeName contactNumber address barangay municipality storefrontPhotoUrl' },
  { path: 'claimantUserId', select: 'name organizationName avatarUrl role' },
];

function viewerSide(user) {
  return user.role === 'merchant' ? 'merchant' : 'customer';
}

function orderStatus(claim, now) {
  return claim.status === 'pending' && new Date(claim.pickupDeadline) <= now ? 'expired' : claim.status;
}

function chatState(claim, now) {
  if (!claim.claimantUserId) return { canSend: false, closedReason: 'This buyer reserved without an account, so they can’t receive messages here.' };
  if (claim.status === 'pending' && new Date(claim.pickupDeadline) > now) return { canSend: true, closedReason: '' };
  const ended = new Date(claim.completedAt || claim.pickupDeadline).getTime();
  if (Number.isFinite(ended) && now.getTime() < ended + CHAT_OPEN_AFTER_ORDER_MS) return { canSend: true, closedReason: '' };
  return { canSend: false, closedReason: 'This chat closed 7 days after the order ended.' };
}

function customerName(claim) {
  const account = claim.claimantUserId;
  if (claim.isNgoClaim && account?.organizationName) return account.organizationName;
  return claim.buyerName || account?.name || 'Buyer';
}

// The order summary at the top of a chat. Each side sees what it needs to
// settle the order: the store sees the buyer's reference and receipt, the
// buyer sees the store's number and address.
function orderCard(claim, side, now) {
  const merchant = claim.merchantId || {};
  const quantity = claim.qty || 1;
  const total = Number(claim.totalPrice || Number(claim.priceAtClaim || 0) * quantity);
  const card = {
    id: String(claim._id),
    itemName: claim.batchId?.itemName || 'Rescued food',
    photoUrl: claim.batchId?.photoUrl || '',
    quantity,
    total: Number(total.toFixed(2)),
    status: orderStatus(claim, now),
    pickupDeadline: claim.pickupDeadline,
    completedAt: claim.completedAt || null,
    createdAt: claim.createdAt,
    paymentMethod: claim.paymentMethod || 'store',
    paymentStatus: claim.paymentStatus || 'not_required',
    paymentReference: claim.paymentReference || '',
    isNgoClaim: Boolean(claim.isNgoClaim),
  };
  if (side === 'merchant') {
    return {
      ...card,
      counterpart: { name: customerName(claim), kind: claim.isNgoClaim ? 'ngo' : 'resident', photoUrl: claim.claimantUserId?.avatarUrl || '' },
      paymentProofUrl: privateImageUrl(claim.paymentProof),
    };
  }
  return {
    ...card,
    counterpart: {
      name: merchant.storeName || 'Food partner',
      kind: 'store',
      photoUrl: merchant.storefrontPhotoUrl || '',
      phone: merchant.contactNumber || '',
      address: [merchant.address, merchant.barangay, merchant.municipality].filter(Boolean).join(', '),
    },
  };
}

function messageView(message, side) {
  const from = message.senderRole === 'system' ? 'system' : message.senderRole === side ? 'me' : 'them';
  const unsent = Boolean(message.unsentAt);
  return {
    id: String(message._id),
    from,
    body: unsent ? '' : message.body,
    createdAt: message.createdAt,
    unsent,
    editedAt: unsent ? null : message.editedAt || null,
    // Only the sender sees whether their own message was delivered or seen.
    ...(from === 'me' ? { status: message.seenAt ? 'seen' : message.deliveredAt ? 'delivered' : 'sent', seenAt: message.seenAt || null } : {}),
  };
}

const otherSide = (side) => (side === 'merchant' ? 'customer' : 'merchant');

// The other side's messages reached this person's app: "Delivered".
async function markDelivered(conversationIds, side, now = new Date()) {
  if (!conversationIds.length) return;
  await Message.updateMany({ conversationId: { $in: conversationIds }, senderRole: otherSide(side), deliveredAt: null }, { $set: { deliveredAt: now } });
}

// Called when someone loads their notifications or inbox: messages waiting for
// them count as delivered to their device.
async function markDeliveredForUser(user) {
  try {
    if (!['merchant', 'user', 'ngo'].includes(user?.role)) return;
    const side = user.role === 'merchant' ? 'merchant' : 'customer';
    const unreadField = side === 'merchant' ? 'merchantUnread' : 'customerUnread';
    const rows = await Conversation.find({ [side === 'merchant' ? 'merchantId' : 'customerId']: user.id, [unreadField]: { $gt: 0 } }).select('_id').limit(60).lean();
    await markDelivered(rows.map((row) => row._id), side);
  } catch (error) {
    console.error('Marking messages delivered failed:', error.message);
  }
}

// The order, only if this account is its store or the person who reserved it.
// Anything else reads as "not found", so order ids cannot be probed.
async function loadOwnClaim(req) {
  const { claimId } = req.params;
  if (!mongoose.isValidObjectId(claimId)) throw httpError(404, 'CHAT_NOT_FOUND', 'This chat was not found.');
  const owner = req.user.role === 'merchant'
    ? { merchantId: req.user.id }
    : { claimantUserId: req.user.id, isNgoClaim: req.user.role === 'ngo' };
  const claim = await Claim.findOne({ _id: claimId, ...owner }).select(CLAIM_FIELDS).populate(POPULATE).lean();
  if (!claim) throw httpError(404, 'CHAT_NOT_FOUND', 'This chat was not found.');
  return claim;
}

function cleanBody(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function markRead(conversation, side, userId, claimId) {
  const field = side === 'merchant' ? 'merchantUnread' : 'customerUnread';
  if (conversation && conversation[field] > 0) await Conversation.updateOne({ _id: conversation._id }, { $set: { [field]: 0 } });
  await Notification.updateMany({ userId, claimId, type: 'message', readAt: null }, { $set: { readAt: new Date() } });
}

// GET /api/messages/threads — the inbox. Stores see chats; residents and NGOs
// also see their recent orders, so they can message a store first.
async function listThreads(req, res) {
  const side = viewerSide(req.user);
  const now = new Date();
  const mine = side === 'merchant' ? { merchantId: req.user.id } : { customerId: req.user.id };
  const conversations = await Conversation.find(mine).sort({ lastMessageAt: -1 }).limit(60).lean();
  await markDelivered(conversations.filter((row) => (side === 'merchant' ? row.merchantUnread : row.customerUnread) > 0).map((row) => row._id), side, now);
  const byClaim = new Map(conversations.map((row) => [String(row.claimId), row]));

  const claimFilter = side === 'merchant'
    ? { _id: { $in: conversations.map((row) => row.claimId) }, merchantId: req.user.id }
    : { claimantUserId: req.user.id, isNgoClaim: req.user.role === 'ngo', $or: [
      { _id: { $in: conversations.map((row) => row.claimId) } },
      { createdAt: { $gte: new Date(now.getTime() - RECENT_ORDER_DAYS * 24 * 60 * 60 * 1000) } },
    ] };
  const claims = await Claim.find(claimFilter).select(CLAIM_FIELDS).populate(POPULATE).sort({ createdAt: -1 }).limit(80).lean();

  const threads = claims.map((claim) => {
    const conversation = byClaim.get(String(claim._id));
    const card = orderCard(claim, side, now);
    return {
      orderId: card.id,
      itemName: card.itemName,
      photoUrl: card.counterpart.photoUrl || card.photoUrl,
      counterpartName: card.counterpart.name,
      status: card.status,
      paymentMethod: card.paymentMethod,
      paymentStatus: card.paymentStatus,
      quantity: card.quantity,
      total: card.total,
      lastMessageAt: conversation?.lastMessageAt || null,
      lastMessagePreview: conversation?.lastMessagePreview || '',
      lastFrom: conversation ? (conversation.lastSenderRole === 'system' ? 'system' : conversation.lastSenderRole === side ? 'me' : 'them') : null,
      unread: conversation ? (side === 'merchant' ? conversation.merchantUnread : conversation.customerUnread) : 0,
      canSend: chatState(claim, now).canSend,
      orderedAt: claim.createdAt,
    };
  }).sort((a, b) => new Date(b.lastMessageAt || b.orderedAt) - new Date(a.lastMessageAt || a.orderedAt));

  res.set('Cache-Control', 'no-store').json({ success: true, data: { threads } });
}

// GET /api/messages/orders/:claimId[?after=ISO] — one chat. Opening it marks it read.
async function getThread(req, res) {
  const side = viewerSide(req.user);
  const claim = await loadOwnClaim(req);
  const now = new Date();
  const conversation = await Conversation.findOne({ claimId: claim._id }).lean();
  let messages = [];
  if (conversation) {
    // Opening the chat: the other side's messages are now delivered and seen.
    await Message.updateMany({ conversationId: conversation._id, senderRole: otherSide(side), seenAt: null }, [{ $set: { seenAt: now, deliveredAt: { $ifNull: ['$deliveredAt', now] } } }]);
    const after = typeof req.query.after === 'string' ? new Date(req.query.after) : null;
    // A refresh returns new messages and any that changed (edited, unsent, delivered, seen).
    const filter = { conversationId: conversation._id, ...(after && Number.isFinite(after.getTime()) ? { $or: [{ createdAt: { $gt: after } }, { updatedAt: { $gt: after } }] } : {}) };
    messages = (await Message.find(filter).sort({ createdAt: -1 }).limit(THREAD_PAGE).lean()).reverse();
    await markRead(conversation, side, req.user.id, claim._id);
  }
  const { canSend, closedReason } = chatState(claim, now);
  res.set('Cache-Control', 'no-store').json({
    success: true,
    data: { order: orderCard(claim, side, now), messages: messages.map((message) => messageView(message, side)), canSend, closedReason, maxLength: MESSAGE_MAX_LENGTH, editWindowMs: EDIT_WINDOW_MS, serverTime: now.toISOString() },
  });
}

// POST /api/messages/orders/:claimId { body } — send a message.
async function sendMessage(req, res) {
  const side = viewerSide(req.user);
  const body = cleanBody(req.body?.body);
  if (!body) throw httpError(400, 'MESSAGE_REQUIRED', 'Write a message first.');
  if (body.length > MESSAGE_MAX_LENGTH) throw httpError(400, 'MESSAGE_TOO_LONG', `Keep messages to ${MESSAGE_MAX_LENGTH} characters.`);
  const claim = await loadOwnClaim(req);
  const now = new Date();
  const { canSend, closedReason } = chatState(claim, now);
  if (!canSend) throw httpError(409, 'CHAT_CLOSED', closedReason);

  const conversation = await ensureConversation(claim);
  const message = await appendMessage(conversation, { senderRole: side, senderId: req.user.id, body });

  const itemName = claim.batchId?.itemName || 'your order';
  if (side === 'merchant') {
    await notifyMessage(claim.claimantUserId?._id || claim.claimantUserId, { title: `New message from ${claim.merchantId?.storeName || 'the store'}`, body: `“${clip(body, 160)}” · ${itemName}`, claimId: claim._id });
  } else {
    await notifyMessage(claim.merchantId?._id || claim.merchantId, { title: `New message from ${customerName(claim)}`, body: `“${clip(body, 160)}” · ${itemName}`, claimId: claim._id });
  }
  res.status(201).json({ success: true, data: { message: messageView(message, side) } });
}

// The sender's own message in this chat, if it can still be changed.
async function loadOwnMessage(req, side) {
  if (!mongoose.isValidObjectId(req.params.messageId)) throw httpError(404, 'MESSAGE_NOT_FOUND', 'This message was not found.');
  const claim = await loadOwnClaim(req);
  const conversation = await Conversation.findOne({ claimId: claim._id }).lean();
  if (!conversation) throw httpError(404, 'MESSAGE_NOT_FOUND', 'This message was not found.');
  const message = await Message.findOne({ _id: req.params.messageId, conversationId: conversation._id, senderRole: side, senderId: req.user.id });
  if (!message) throw httpError(404, 'MESSAGE_NOT_FOUND', 'This message was not found.');
  if (message.unsentAt) throw httpError(409, 'MESSAGE_UNSENT', 'This message was already unsent.');
  return { claim, conversation, message };
}

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The chat list and the other person's notification show the new text.
async function refreshPreviews({ claim, conversation, message, side, oldBody, newText }) {
  const latest = await Message.findOne({ conversationId: conversation._id }).sort({ createdAt: -1 }).select('_id').lean();
  if (latest && String(latest._id) === String(message._id)) {
    await Conversation.updateOne({ _id: conversation._id }, { $set: { lastMessagePreview: clip(newText, 140) } });
  }
  const recipient = side === 'merchant' ? (claim.claimantUserId?._id || claim.claimantUserId) : (claim.merchantId?._id || claim.merchantId);
  if (recipient && oldBody) {
    const quoted = `“${clip(oldBody, 160)}”`;
    const rows = await Notification.find({ userId: recipient, claimId: claim._id, type: 'message', body: { $regex: escapeRegex(quoted) } }).select('_id body').limit(5).lean();
    for (const row of rows) await Notification.updateOne({ _id: row._id }, { $set: { body: row.body.replace(quoted, newText === UNSENT_TEXT ? UNSENT_TEXT : `“${clip(newText, 160)}”`) } });
  }
}

// PATCH /api/messages/orders/:claimId/messages/:messageId { body } — edit within 15 minutes.
async function editMessage(req, res) {
  const side = viewerSide(req.user);
  const body = cleanBody(req.body?.body);
  if (!body) throw httpError(400, 'MESSAGE_REQUIRED', 'Write a message first.');
  if (body.length > MESSAGE_MAX_LENGTH) throw httpError(400, 'MESSAGE_TOO_LONG', `Keep messages to ${MESSAGE_MAX_LENGTH} characters.`);
  const { claim, conversation, message } = await loadOwnMessage(req, side);
  const now = new Date();
  if (now - message.createdAt > EDIT_WINDOW_MS) throw httpError(409, 'EDIT_WINDOW_PASSED', 'Messages can be edited for 15 minutes after sending. You can still unsend it.');
  if (!chatState(claim, now).canSend) throw httpError(409, 'CHAT_CLOSED', chatState(claim, now).closedReason);
  if (body === message.body) return res.json({ success: true, data: { message: messageView(message.toObject(), side) } });
  const oldBody = message.body;
  message.body = body;
  message.editedAt = now;
  await message.save();
  await refreshPreviews({ claim, conversation, message, side, oldBody, newText: body });
  res.json({ success: true, data: { message: messageView(message.toObject(), side) } });
}

// DELETE /api/messages/orders/:claimId/messages/:messageId — unsend for everyone. The text is removed.
async function unsendMessage(req, res) {
  const side = viewerSide(req.user);
  const { claim, conversation, message } = await loadOwnMessage(req, side);
  const oldBody = message.body;
  const wasUnseen = !message.seenAt;
  message.body = UNSENT_TEXT;
  message.unsentAt = new Date();
  message.editedAt = null;
  await message.save();
  // If the other person had not opened it yet, it no longer counts as unread.
  if (wasUnseen) {
    const field = side === 'merchant' ? 'customerUnread' : 'merchantUnread';
    await Conversation.updateOne({ _id: conversation._id, [field]: { $gt: 0 } }, { $inc: { [field]: -1 } });
  }
  await refreshPreviews({ claim, conversation, message, side, oldBody, newText: UNSENT_TEXT });
  res.json({ success: true, data: { message: messageView(message.toObject(), side) } });
}

module.exports = { listThreads, getThread, sendMessage, editMessage, unsendMessage, markDeliveredForUser, CHAT_OPEN_AFTER_ORDER_MS };
