// Phone alerts (Web Push). Alerts are a side effect of orders, chats and new
// listings, so sending never throws: a failed alert must not undo the action.
//
// Set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY on the server to turn alerts on
// (generate them once with `npm run vapid --workspace server`). Without them the
// app still shows in-app notifications and badges; only phone alerts are off.
const webpush = require('web-push');
const PushSubscription = require('../models/PushSubscription');

let configuredFor = '';
function pushConfigured() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return false;
  if (configuredFor !== publicKey) {
    const subject = process.env.VAPID_SUBJECT?.trim() || `mailto:${process.env.SMTP_FROM?.match(/[^<\s]+@[^>\s]+/)?.[0] || 'admin@salbarkain.ph'}`;
    try {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      configuredFor = publicKey;
    } catch (error) {
      console.error('Phone alerts are off: the VAPID keys are not valid.', error.message);
      return false;
    }
  }
  return true;
}

function publicKey() {
  return pushConfigured() ? process.env.VAPID_PUBLIC_KEY.trim() : null;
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

module.exports = { pushConfigured, publicKey, validSubscription, sendPush };
