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
let lastProblem = '';
let badEnvKey = '';

// The contact web push services may use. Accepts "mailto:…", "https://…" or a
// plain email address; anything else falls back to the team address.
function vapidSubject() {
  const raw = (process.env.VAPID_SUBJECT || '').trim().replace(/^["']|["']$/g, '');
  if (/^mailto:[^@\s]+@[^@\s]+$/i.test(raw) || /^https:\/\//i.test(raw)) return raw;
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw)) return `mailto:${raw}`;
  const fromMail = process.env.SMTP_FROM?.match(/[^<\s"]+@[^>\s"]+/)?.[0];
  return `mailto:${fromMail || 'admin@salbarkain.ph'}`;
}

// Keys pasted with quotes or spaces still work.
const clean = (value) => (value || '').trim().replace(/^["']|["']$/g, '').trim();

function envKeys() {
  const publicKey = clean(process.env.VAPID_PUBLIC_KEY);
  const privateKey = clean(process.env.VAPID_PRIVATE_KEY);
  if (!publicKey || !privateKey || publicKey === badEnvKey) return null;
  return { publicKey, privateKey, source: 'env' };
}

// Loads (or, the first time, creates) the key pair. Safe to call many times and
// from several servers at once: the first pair saved is the one everyone uses.
// If keys in the environment are not valid, the server says so in its log and
// uses its own saved pair instead, so phone alerts keep working.
async function loadPushKeys() {
  const fromEnv = envKeys();
  if (fromEnv && tryConfigure(fromEnv)) { keys = fromEnv; return keys; }
  if (process.env.PUSH_AUTO_KEYS === 'false') return null;
  if (keys && keys.source === 'database') return keys;
  loading ||= (async () => {
    try {
      let saved = await AppSetting.findOne({ key: 'vapid' }).lean();
      if (!saved) {
        const fresh = webpush.generateVAPIDKeys();
        saved = await AppSetting.findOneAndUpdate(
          { key: 'vapid' },
          { $setOnInsert: { value: { publicKey: fresh.publicKey, privateKey: fresh.privateKey } } },
          { upsert: true, returnDocument: 'after' },
        ).lean();
        console.log('Phone alerts: created a key pair and saved it in the database.');
      }
      if (saved?.value?.publicKey && saved?.value?.privateKey) {
        const fromDb = { publicKey: saved.value.publicKey, privateKey: saved.value.privateKey, source: 'database' };
        if (tryConfigure(fromDb)) keys = fromDb;
      }
    } catch (error) {
      lastProblem = 'keys_not_loaded';
      console.error('Phone alerts are off: the key pair could not be loaded.', error.message);
    } finally { loading = null; }
    return keys;
  })();
  return loading;
}

function tryConfigure(pair) {
  if (configuredFor === pair.publicKey) return true;
  try {
    webpush.setVapidDetails(vapidSubject(), pair.publicKey, pair.privateKey);
    configuredFor = pair.publicKey;
    lastProblem = '';
    return true;
  } catch (error) {
    if (pair.source === 'env') {
      badEnvKey = pair.publicKey;
      lastProblem = 'env_keys_invalid';
      console.error('Phone alerts: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY on this server are not valid, so the saved pair is used instead.', error.message);
    } else {
      lastProblem = 'keys_invalid';
      console.error('Phone alerts are off: the saved key pair is not valid.', error.message);
    }
    return false;
  }
}

function pushConfigured() {
  const current = envKeys() || keys;
  if (!current) return false;
  if (tryConfigure(current)) return true;
  // Bad keys in the environment: fall back to the saved pair if there is one.
  return Boolean(keys && keys !== current && tryConfigure(keys));
}

// For /api/health: whether phone alerts can be sent, without any key material.
function pushStatus() {
  const ready = pushConfigured();
  return { phoneAlerts: ready ? 'ready' : 'off', ...(ready ? { keySource: (envKeys() && configuredFor === envKeys().publicKey) ? 'environment' : 'database' } : { reason: lastProblem || (process.env.PUSH_AUTO_KEYS === 'false' ? 'auto_keys_disabled' : 'not_loaded_yet') }) };
}

function publicKey() {
  if (!pushConfigured()) return null;
  const env = envKeys();
  return env && configuredFor === env.publicKey ? env.publicKey : keys?.publicKey || null;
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
async function sendPush(userIds, { title, body = '', url = '/', tag = 'salbarkain', badge = null, actions = [] } = {}) {
  if (!pushConfigured()) return { sent: 0 };
  const ids = [...new Set((Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean).map(String))];
  if (!ids.length) return { sent: 0 };
  let sent = 0;
  try {
    const subscriptions = await PushSubscription.find({ userId: { $in: ids } }).select('userId endpoint keys').limit(5000).lean();
    const badgeFor = typeof badge === 'function' ? badge : () => badge;
    await Promise.all(subscriptions.map(async (subscription) => {
      const safeActions = (Array.isArray(actions) ? actions : []).filter((a) => a && typeof a.action === 'string' && typeof a.title === 'string' && typeof a.url === 'string' && a.url.startsWith('/')).slice(0, 3);
      const payload = JSON.stringify({ title, body, url, tag, badge: await badgeFor(String(subscription.userId)), ...(safeActions.length ? { actions: safeActions } : {}) });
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

module.exports = { loadPushKeys, pushConfigured, pushStatus, publicKey, validSubscription, sendPush };
