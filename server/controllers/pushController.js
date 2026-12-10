// Phone alerts and alert preferences for signed-in buyers, NGOs and stores.
const PushSubscription = require('../models/PushSubscription');
const User = require('../models/User');
const httpError = require('../utils/httpError');
const { loadPushKeys, publicKey, validSubscription } = require('../utils/push');

// GET /api/push/settings — whether alerts are available, this device's state and preferences.
async function getSettings(req, res) {
  if (!publicKey()) await loadPushKeys();
  const [user, devices] = await Promise.all([
    User.findById(req.user.id).select('newListingAlerts').lean(),
    PushSubscription.countDocuments({ userId: req.user.id }),
  ]);
  res.set('Cache-Control', 'no-store').json({ success: true, data: {
    publicKey: publicKey(),
    devices,
    newListingAlerts: user?.newListingAlerts !== false,
  } });
}

// POST /api/push/subscribe { subscription } — saves this device. A device that
// was signed in to another account moves to this one.
async function subscribe(req, res) {
  if (!publicKey()) await loadPushKeys();
  if (!publicKey()) throw httpError(503, 'PUSH_NOT_CONFIGURED', 'Phone alerts are not set up on this server yet.');
  const subscription = validSubscription(req.body?.subscription);
  if (!subscription) throw httpError(400, 'INVALID_SUBSCRIPTION', 'This browser sent an alert subscription the server cannot use.');
  const count = await PushSubscription.countDocuments({ userId: req.user.id, endpoint: { $ne: subscription.endpoint } });
  if (count >= 10) throw httpError(409, 'TOO_MANY_DEVICES', 'Phone alerts are on for 10 devices already. Turn them off on a device you no longer use.');
  await PushSubscription.findOneAndUpdate(
    { endpoint: subscription.endpoint },
    { $set: { userId: req.user.id, keys: subscription.keys, userAgent: String(req.get('user-agent') || '').slice(0, 200), failures: 0 } },
    { upsert: true, runValidators: true },
  );
  res.status(201).json({ success: true, data: { subscribed: true } });
}

// POST /api/push/unsubscribe { endpoint } — this device stops receiving alerts.
async function unsubscribe(req, res) {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
  if (!endpoint) throw httpError(400, 'INVALID_SUBSCRIPTION', 'Choose which device to turn alerts off for.');
  await PushSubscription.deleteOne({ endpoint, userId: req.user.id });
  res.json({ success: true, data: { subscribed: false } });
}

// PATCH /api/push/preferences { newListingAlerts }
async function updatePreferences(req, res) {
  if (typeof req.body?.newListingAlerts !== 'boolean') throw httpError(400, 'INVALID_PREFERENCE', 'Choose whether to get new food alerts.');
  if (!['user', 'ngo'].includes(req.user.role)) throw httpError(403, 'ROLE_FORBIDDEN', 'New food alerts are for buyers and NGOs.');
  await User.updateOne({ _id: req.user.id }, { $set: { newListingAlerts: req.body.newListingAlerts } });
  res.json({ success: true, data: { newListingAlerts: req.body.newListingAlerts } });
}

module.exports = { getSettings, subscribe, unsubscribe, updatePreferences };
