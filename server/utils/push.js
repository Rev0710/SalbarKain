// Phone alerts (Web Push). Alerts are a side effect of orders, chats and new
// listings, so sending never throws: a failed alert must not undo the action.
//
// Phone alerts need a VAPID key pair. VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY
// in the environment win. Without them the server makes a pair once and keeps it
// in the database (AppSetting "vapid"), so alerts work right after deploying and
// keep working across restarts. Set PUSH_AUTO_KEYS=false to turn that off.
// The private key never leaves the server.
const webpush = require('web-push');
const PushSubscription = require('../models/PushSubscription');
const AppSetting = require('../models/AppSetting');

let keys = null; // { publicKey, privateKey, source: 'env' | 'database' }
let configuredFor = '';
let loading = null;

function envKeys() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  return publicKey && privateKey ? { publicKey, privateKey, source: 'env' } : null;
}

// Loads (or, the first time, creates) the key pair. Safe to call many times and
// from several servers at once: the first pair saved is the one everyone uses.
async function loadPushKeys() {
  const fromEnv = envKeys();
  if (fromEnv) { keys = fromEnv; return keys; }
  if (process.env.PUSH_AUTO_KEYS === 'false') return null;
  if (keys) return keys;
  loading ||= (async () => {
    try {
      let saved = await AppSetting.findOne({ key: 'vapid' }).lean();
      if (!saved) {
        const fresh = webpush.generateVAPIDKeys();
        saved = await AppSetting.findOneAndUpdate(
          { key: 'vapid' },
          { $setOnInsert: { key: 'vapid', value: { publicKey: fresh.publicKey, privateKey: fresh.privateKey } } },
          { upsert: true, new: true },
        ).lean();
        console.log('Phone alerts: created a key pair and saved it in the database.');
      }
      if (saved?.value?.publicKey && saved?.value?.privateKey) keys = { publicKey: saved.value.publicKey, privateKey: saved.value.privateKey, source: 'database' };
    } catch (error) {
      console.error('Phone alerts are off: the key pair could not be loaded.', error.message);
    } finally { loading = null; }
    return keys;
  })();
  return loading;
}

function pushConfigured() {
  const current = envKeys() || keys;
  if (!current) return false;
  if (configuredFor !== current.publicKey) {
    const subject = process.env.VAPID_SUBJECT?.trim() || `mailto:${process.env.SMTP_FROM?.match(/[^<\s]+@[^>\s]+/)?.[0] || 'admin@salbarkain.ph'}`;
    try {
      webpush.setVapidDetails(subject, current.publicKey, current.privateKey);
      configuredFor = current.publicKey;
    } catch (error) {
      console.error('Phone alerts are off: the VAPID keys are not valid.', error.message);
      return false;
    }
  }
  return true;
}

function publicKey() {
  return pushConfigured() ? (envKeys() || keys).publicKey : null;
}

// Only https endpoints from a browser push service are accepted.
function validSubscription(value) {
  const endpoint = value?.endpoint;
  const keys = value?.keys;
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return null;
  let url;
  try { url = new URL(endpoint); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  if (typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string') return null;
  if (!/^[A-Za-z0-9_-]{40,200}$/.test(keys.p256dh) || !/^[A-Za-z0-9_-]{8,100}$/.test(keys.auth)) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

// Sends one alert to every device of these accounts. `badge` is the number the
// app icon should show; the service worker sets it when the alert arrives.
async function sendPush(userIds, { title, body = '', url = '/', tag = 'salbarkain', badge = null } = {}) {
  if (!pushConfigured()) return { sent: 0 };
  const ids = [...new Set((Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean).map(String))];
  if (!ids.length) return { sent: 0 };
  let sent = 0;
  try {
    const subscriptions = await PushSubscription.find({ userId: { $in: ids } }).select('userId endpoint keys').limit(5000).lean();
    const badgeFor = typeof badge === 'function' ? badge : () => badge;
    await Promise.all(subscriptions.map(async (subscription) => {
      const payload = JSON.stringify({ title, body, url, tag, badge: await badgeFor(String(subscription.userId)) });
      try {
        await webpush.sendNotification({ endpoint: subscription.endpoint, keys: subscription.keys }, payload, { TTL: 6 * 60 * 60, urgency: 'normal', topic: tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || undefined });
        sent += 1;
        await PushSubscription.updateOne({ _id: subscription._id }, { $set: { lastSuccessAt: new Date(), failures: 0 } });
      } catch (error) {
        // 404/410: the person turned alerts off or uninstalled the app.
        if (error.statusCode === 404 || error.statusCode === 410) await PushSubscription.deleteOne({ _id: subscription._id });
        else await PushSubscription.updateOne({ _id: subscription._id }, { $inc: { failures: 1 } });
      }
    }));
    // Devices that kept failing for days are dropped.
    await PushSubscription.deleteMany({ userId: { $in: ids }, failures: { $gte: 20 } });
  } catch (error) {
    console.error('Phone alert failed:', error.message);
  }
  return { sent };
}

module.exports = { loadPushKeys, pushConfigured, publicKey, validSubscription, sendPush };
