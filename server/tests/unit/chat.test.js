// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
// Stubbed-model tests for order chat + notifications.
const assert = require('node:assert/strict');
const S = require('path').resolve(__dirname, '..', '..');
const mongoose = require('mongoose');
mongoose.set('bufferCommands', false);
const Claim = require(S + '/models/Claim');
const Conversation = require(S + '/models/Conversation');
const Message = require(S + '/models/Message');
const Notification = require(S + '/models/Notification');
const up = require(S + '/utils/uploadImage'); up.privateImageUrl = (p) => (p ? 'https://signed/receipt.jpg' : '');

const oid = () => new mongoose.Types.ObjectId();
const storeId = oid(); const otherStore = oid(); const residentId = oid(); const otherResident = oid(); const ngoId = oid(); const claimId = oid();
let claims = []; let convos = []; let messages = []; let notes = [];
const hours = (h) => new Date(Date.now() + h * 3600e3);
function reset() {
  claims = [{ _id: claimId, merchantId: { _id: storeId, storeName: 'JD Bakery', contactNumber: '+639171234567', address: 'Ungka Road' }, claimantUserId: { _id: residentId, name: 'Silver John' }, isNgoClaim: false, buyerName: 'Silver John', qty: 2, priceAtClaim: 5, totalPrice: 10, paymentMethod: 'online', paymentStatus: 'payment_confirmed', paymentReference: '1029', paymentProof: { publicId: 'x' }, pickupDeadline: hours(0.5), status: 'pending', batchId: { itemName: 'pandesal' }, createdAt: hours(-1) }];
  convos = []; messages = []; notes = [];
}
const idOf = (v) => String(v?._id || v);
const matches = (row, f) => Object.entries(f).every(([k, v]) => {
  if (k === '$or') return v.some((g) => matches(row, g));
  if (v && typeof v === 'object' && !(v instanceof mongoose.Types.ObjectId) && !Array.isArray(v)) {
    if ('$in' in v) return v.$in.map(String).includes(idOf(row[k]));
    if ('$gte' in v) return row[k] >= v.$gte;
    if ('$gt' in v) return row[k] > v.$gt;
    return true;
  }
  if (k === 'isNgoClaim') return Boolean(row.isNgoClaim) === v;
  if (v === null) return row[k] == null;
  return idOf(row[k]) === String(v);
});
const chain = (val) => { const o = { select() { return o; }, populate() { return o; }, sort() { return o; }, limit() { return o; }, session() { return o; }, lean: async () => val, then: (r, j) => Promise.resolve(val).then(r, j) }; return o; };
Claim.findOne = (f) => chain(claims.find((c) => matches(c, f)) || null);
Claim.find = (f) => chain(claims.filter((c) => matches(c, f)));
Claim.findById = (id) => chain(claims.find((c) => String(c._id) === String(id)) || null);
Conversation.findOne = (f) => chain(convos.find((c) => matches(c, f)) || null);
Conversation.find = (f) => chain(convos.filter((c) => matches(c, f)));
Conversation.findOneAndUpdate = async (f, u) => { let c = convos.find((x) => matches(x, f)); if (!c) { c = { _id: oid(), merchantUnread: 0, customerUnread: 0, ...u.$setOnInsert }; convos.push(c); } return c; };
Conversation.updateOne = async (f, u) => { const c = convos.find((x) => matches(x, f)); if (!c) return {}; Object.assign(c, u.$set || {}); for (const [k, n] of Object.entries(u.$inc || {})) c[k] = (c[k] || 0) + n; return {}; };
Conversation.aggregate = async ([{ $match }, { $group }]) => { const field = $group.total.$sum.slice(1); return [{ total: convos.filter((c) => matches(c, $match)).reduce((s, c) => s + (c[field] || 0), 0) }]; };
Message.create = async (doc) => { const m = new Message(doc); await m.validate(); const row = { ...doc, body: m.body, _id: oid(), createdAt: new Date(Date.now() + messages.length) }; messages.push(row); return row; };
Message.find = (f) => chain(messages.filter((m) => String(m.conversationId) === String(f.conversationId) && (!f.createdAt || m.createdAt > f.createdAt.$gt)).slice().reverse());
Message.find = (f) => chain(messages.filter((m) => String(m.conversationId) === String(f.conversationId) && (!f.$or || f.$or.some((g) => Object.entries(g).every(([k, v]) => m[k] && m[k] > v.$gt)))).slice().reverse());
Message.updateMany = async (f, u) => {
  let k = 0;
  for (const m of messages) {
    if (f.conversationId && !(f.conversationId.$in ? f.conversationId.$in.map(String).includes(String(m.conversationId)) : String(m.conversationId) === String(f.conversationId))) continue;
    if (f.senderRole && m.senderRole !== f.senderRole) continue;
    if ('seenAt' in f && m.seenAt) continue;
    if ('deliveredAt' in f && m.deliveredAt) continue;
    const set = Array.isArray(u) ? u[0].$set : u.$set;
    for (const [key, val] of Object.entries(set)) m[key] = val && val.$ifNull ? (m.deliveredAt || set.seenAt) : val;
    m.updatedAt = new Date(); k += 1;
  }
  return { modifiedCount: k };
};
const asDoc = (row) => row && Object.assign(Object.create(null), row, { toObject() { const { toObject, save, ...rest } = this; return rest; }, async save() { Object.assign(row, this.toObject(), { updatedAt: new Date() }); return this; } });
Message.findOne = (f) => {
  const rows = messages.filter((m) => (!f._id || String(m._id) === String(f._id)) && String(m.conversationId) === String(f.conversationId) && (!f.senderRole || m.senderRole === f.senderRole) && (!f.senderId || String(m.senderId) === String(f.senderId)));
  const pick = rows[rows.length - 1] || null;
  const o = { sort() { return o; }, select() { return o; }, lean: async () => pick, then: (r, j) => Promise.resolve(asDoc(f._id ? rows[0] : pick)).then(r, j) };
  return o;
};
Notification.updateOne = async (f, u) => { const n = notes.find((x) => String(x._id) === String(f._id)); if (n) Object.assign(n, u.$set); return {}; };
Notification.create = async (doc) => { notes.push({ _id: oid(), count: 1, readAt: null, createdAt: new Date(), ...doc }); };
Notification.findOneAndUpdate = async (f, u) => { let n = notes.find((x) => matches(x, f)); if (!n) { n = { _id: oid(), count: 0, readAt: null, ...u.$setOnInsert }; notes.push(n); } Object.assign(n, u.$set); n.count += u.$inc.count; return n; };
Notification.updateMany = async (f, u) => { let k = 0; notes.filter((x) => matches(x, f)).forEach((n) => { Object.assign(n, u.$set); k += 1; }); return { modifiedCount: k }; };
Notification.countDocuments = async (f) => notes.filter((x) => matches(x, f)).length;
Notification.find = (f) => chain(notes.filter((x) => matches(x, f)));

const m = require(S + '/controllers/messageController');
const n = require(S + '/controllers/notificationController');
const { orderEvent } = require(S + '/utils/orderEvents');
const call = async (fn, req) => { const res = { code: 200, body: null, status(x) { this.code = x; return this; }, json(b) { this.body = b; return this; }, set() { return this; } }; try { await fn({ params: { claimId: String(claimId) }, query: {}, body: {}, ...req }, res); return res; } catch (e) { return { code: e.statusCode || 500, body: { code: e.code, msg: e.message } }; } };
const as = (id, role) => ({ user: { id: String(id), role, verified: true, verificationStatus: 'verified' } });
const store = as(storeId, 'merchant'); const resident = as(residentId, 'user');
const ok = (msg) => console.log('ok ', msg);

(async () => {
  reset();
  let r = await call(m.sendMessage, { ...resident, body: { body: 'Hi! I am running 10 minutes late.' } });
  assert.equal(r.code, 201); assert.equal(r.body.data.message.from, 'me'); ok('resident messages the store about their order');
  assert.equal(convos[0].merchantUnread, 1); assert.equal(convos[0].customerUnread, 0);
  assert.equal(notes.length, 1); assert.equal(String(notes[0].userId), String(storeId)); assert.match(notes[0].title, /Silver John/); ok('store gets an unread count and a notification');

  await call(m.sendMessage, { ...resident, body: { body: 'Also, I paid via GCash.' } });
  assert.equal(notes.length, 1); assert.equal(notes[0].count, 2); assert.equal(convos[0].merchantUnread, 2); ok('more messages collapse into one notification');

  r = await call(n.summary, store); assert.deepEqual(r.body.data, { unreadNotifications: 1, unreadMessages: 2 }); ok('store badge counts: 1 notification, 2 messages');

  r = await call(m.getThread, store);
  assert.equal(r.code, 200); assert.equal(r.body.data.messages.length, 2); assert.equal(r.body.data.messages[0].from, 'them');
  assert.equal(r.body.data.order.paymentReference, '1029'); assert.equal(r.body.data.order.paymentProofUrl, 'https://signed/receipt.jpg'); assert.equal(r.body.data.order.counterpart.name, 'Silver John');
  ok('store opens the chat and sees the reference number and receipt');
  assert.equal(convos[0].merchantUnread, 0); assert.ok(notes[0].readAt); ok('opening the chat marks it read');

  r = await call(m.getThread, resident);
  assert.equal(r.body.data.order.paymentProofUrl, undefined); assert.equal(r.body.data.order.counterpart.phone, '+639171234567'); assert.equal(r.body.data.messages[0].from, 'me');
  ok('resident sees the store phone, not the private receipt link');

  r = await call(m.getThread, as(otherStore, 'merchant')); assert.equal(r.code, 404); ok('another store cannot open this chat');
  r = await call(m.getThread, as(otherResident, 'user')); assert.equal(r.code, 404); ok('another resident cannot open this chat');
  r = await call(m.getThread, as(residentId, 'ngo')); assert.equal(r.code, 404); ok('an NGO login with the same id cannot read a resident order');
  r = await call(m.getThread, { ...resident, params: { claimId: 'not-an-id' } }); assert.equal(r.code, 404); ok('bad order ids read as not found');

  r = await call(m.sendMessage, { ...store, body: { body: '   ' } }); assert.equal(r.body.code, 'MESSAGE_REQUIRED'); ok('empty messages are refused');
  r = await call(m.sendMessage, { ...store, body: { body: 'x'.repeat(1001) } }); assert.equal(r.body.code, 'MESSAGE_TOO_LONG'); ok('messages over 1000 characters are refused');
  r = await call(m.sendMessage, { ...store, body: { body: { $gt: '' } } }); assert.equal(r.body.code, 'MESSAGE_REQUIRED'); ok('non-text bodies are refused');
  r = await call(m.sendMessage, { ...store, body: { body: 'Hello\u0000‮ there\n\n\n\nOK' } });
  assert.equal(r.code, 201); assert.equal(r.body.data.message.body, 'Hello there\n\nOK'); ok('control and bidi characters are stripped, blank lines capped');
  assert.equal(String(notes.at(-1).userId), String(residentId)); assert.match(notes.at(-1).title, /JD Bakery/); ok('resident is notified of the store reply');

  r = await call(m.getThread, { ...resident, query: { after: messages[1].createdAt.toISOString() } });
  const after = messages[1].createdAt;
  assert.ok(r.body.data.messages.some((x) => x.body === 'Hello there\n\nOK'));
  assert.ok(r.body.data.messages.every((x) => new Date(x.createdAt) > after || messages.find((row) => String(row._id) === x.id).updatedAt > after));
  ok('polling with ?after returns new messages and ones that changed (seen, edited, unsent)');

  // Pickup time ran out: chat stays open so they can sort out a paid order.
  claims[0].status = 'expired'; claims[0].pickupDeadline = hours(-30);
  r = await call(m.sendMessage, { ...resident, body: { body: 'Sorry, I missed it. Can I still get it?' } }); assert.equal(r.code, 201); ok('chat stays open after the pickup expires');
  claims[0].pickupDeadline = hours(-24 * 8);
  r = await call(m.sendMessage, { ...resident, body: { body: 'Hello?' } }); assert.equal(r.body.code, 'CHAT_CLOSED'); ok('chat closes 7 days after the order ended');
  r = await call(m.getThread, resident); assert.equal(r.body.data.canSend, false); assert.match(r.body.data.closedReason, /7 days/); ok('closed chats can still be read');

  reset(); claims[0].claimantUserId = null;
  r = await call(m.sendMessage, { ...store, body: { body: 'Hi' } }); assert.equal(r.body.code, 'CHAT_CLOSED'); ok('orders made without an account cannot be messaged');

  // Inbox
  reset();
  claims.push({ ...claims[0], _id: oid(), batchId: { itemName: 'ensaymada' }, createdAt: hours(-24 * 20), status: 'completed' });
  r = await call(m.listThreads, resident);
  assert.deepEqual(r.body.data.threads.map((t) => t.itemName), ['pandesal']); assert.equal(r.body.data.threads[0].counterpartName, 'JD Bakery'); ok('resident inbox lists recent orders even before anyone writes');
  r = await call(m.listThreads, store); assert.equal(r.body.data.threads.length, 0); ok('store inbox lists only chats that started');
  await call(m.sendMessage, { ...resident, body: { body: 'On my way' } });
  r = await call(m.listThreads, store); assert.equal(r.body.data.threads.length, 1); assert.equal(r.body.data.threads[0].unread, 1); assert.equal(r.body.data.threads[0].lastMessagePreview, 'On my way'); ok('store inbox shows the new chat with its unread count');

  // NGO
  reset(); claims[0].claimantUserId = { _id: ngoId, organizationName: 'Molo Community Pantry' }; claims[0].isNgoClaim = true;
  r = await call(m.sendMessage, { ...as(ngoId, 'ngo'), body: { body: 'We will pick up at 5pm.' } }); assert.equal(r.code, 201);
  assert.match(notes[0].title, /Molo Community Pantry/); ok('NGO can message the store; store sees the organisation name');

  // Notifications list + mark read
  r = await call(n.listNotifications, store); assert.equal(r.body.data.unreadCount, 1); assert.equal(r.body.data.notifications[0].orderId, String(claimId));
  r = await call(n.markRead, { ...store, body: { ids: ['nope'] } }); assert.equal(r.code, 400);
  r = await call(n.markRead, { ...store, body: { all: true } }); assert.equal(r.body.data.updated, 1);
  r = await call(n.summary, store); assert.equal(r.body.data.unreadNotifications, 0); ok('notifications list and "mark all read" work');

  // Order events
  reset(); claims[0].status = 'expired';
  await orderEvent(claimId, 'expired');
  const forResident = notes.find((x) => String(x.userId) === String(residentId)); const forStore = notes.find((x) => String(x.userId) === String(storeId));
  assert.match(forResident.body, /paid ₱10\.00 online/); assert.match(forStore.title, /Paid order not picked up/);
  assert.equal(messages.length, 1); assert.equal(messages[0].senderRole, 'system'); assert.equal(convos[0].customerUnread, 1); assert.equal(convos[0].merchantUnread, 1);
  ok('paid order expiring: both sides notified and a note appears in the chat');

  reset(); claims[0].paymentStatus = 'not_required'; claims[0].paymentMethod = 'store';
  await orderEvent(claimId, 'expired');
  assert.equal(notes.length, 1); assert.equal(messages.length, 0); ok('unpaid order expiring: only the buyer is told, no chat note');

  reset(); claims[0].paymentStatus = 'proof_submitted';
  await orderEvent(claimId, 'proof'); assert.equal(notes[0].type, 'payment_proof'); assert.equal(convos[0].merchantUnread, 1); assert.equal(convos[0].customerUnread, 0); ok('receipt upload: store notified, note unread for the store only');
  await orderEvent(claimId, 'rejected', { note: 'No GCash payment from this name' }); assert.match(notes.at(-1).body, /No GCash payment/); assert.equal(String(notes.at(-1).userId), String(residentId)); ok('"not received" tells the buyer the store note');
  reset(); await orderEvent(claimId, 'created'); assert.match(notes[0].body, /Silver John reserved 2× pandesal · ₱10\.00, paying online\./); ok('new reservation notifies the store');
  reset(); claims[0].claimantUserId = null; await orderEvent(claimId, 'expired'); assert.ok(notes.every((x) => x.userId)); assert.equal(messages.length, 0); ok('guest orders: no buyer notification, no chat');
  Claim.findById = () => { throw new Error('db down'); }; await orderEvent(claimId, 'created'); ok('a failing notification never throws');
  // Delivered / seen, edit, unsend.
  claims = [{ _id: claimId, merchantId: { _id: storeId, storeName: 'JD Bakery' }, claimantUserId: { _id: residentId, name: 'Silver John' }, isNgoClaim: false, buyerName: 'Silver John', qty: 1, priceAtClaim: 5, totalPrice: 5, paymentMethod: 'store', paymentStatus: 'not_required', pickupDeadline: hours(0.5), status: 'pending', batchId: { itemName: 'pandesal' }, createdAt: hours(-1) }];
  Claim.findById = (id) => chain(claims.find((c) => String(c._id) === String(id)) || null);
  convos = []; messages = []; notes = [];
  r = await call(m.sendMessage, { ...resident, body: { body: 'Is the ube still there?' } });
  const sentId = r.body.data.message.id;
  assert.equal(r.body.data.message.status, 'sent'); ok('a new message shows Sent');
  await call(n.summary, store);
  r = await call(m.getThread, resident); assert.equal(r.body.data.messages.at(-1).status, 'delivered'); ok('when the store’s app checks in, it shows Delivered');
  await call(m.getThread, store);
  r = await call(m.getThread, resident); assert.equal(r.body.data.messages.at(-1).status, 'seen'); assert.ok(r.body.data.messages.at(-1).seenAt); ok('when the store opens the chat, it shows Seen');
  r = await call(m.editMessage, { ...resident, params: { claimId: String(claimId), messageId: sentId }, body: { body: 'Is the ube ensaymada still there?' } });
  assert.equal(r.code, 200, JSON.stringify(r.body)); assert.ok(r.body.data.message.editedAt); assert.equal(messages[0].body, 'Is the ube ensaymada still there?'); ok('the sender edits within 15 minutes');
  r = await call(m.editMessage, { ...store, params: { claimId: String(claimId), messageId: sentId }, body: { body: 'hacked' } });
  assert.equal(r.code, 404); ok('the other side cannot edit someone else’s message');
  messages[0].createdAt = new Date(Date.now() - 16 * 60e3);
  r = await call(m.editMessage, { ...resident, params: { claimId: String(claimId), messageId: sentId }, body: { body: 'late edit' } });
  assert.equal(r.code, 409); assert.equal(r.body.code, 'EDIT_WINDOW_PASSED'); ok('editing after 15 minutes is refused');
  r = await call(m.unsendMessage, { ...resident, params: { claimId: String(claimId), messageId: sentId } });
  assert.equal(r.code, 200); assert.equal(r.body.data.message.unsent, true); assert.equal(messages[0].body, 'Message unsent'); ok('unsend removes the text for everyone');
  r = await call(m.unsendMessage, { ...resident, params: { claimId: String(claimId), messageId: sentId } });
  assert.equal(r.code, 409); ok('unsending twice is refused');
  r = await call(m.editMessage, { ...resident, params: { claimId: String(claimId), messageId: 'nope' }, body: { body: 'x' } });
  assert.equal(r.code, 404); ok('a bad message id is a 404');
  console.log('\nall chat tests passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
