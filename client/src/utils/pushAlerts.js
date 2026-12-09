import { api } from './api.js';

// Phone alerts (Web Push). Works in Chrome, Edge and Firefox, and on iPhone
// only after the app is added to the Home Screen (iOS 16.4+).
export function pushSupported() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function isInstalledApp() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

export function isIos() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function keyBytes(base64) {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

async function registration() {
  // The app's service worker; it may still be installing on a first visit.
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) => setTimeout(() => reject(new Error('NO_SERVICE_WORKER')), 8000)),
  ]);
}

export async function currentSubscription() {
  if (!pushSupported()) return null;
  try { return await (await registration()).pushManager.getSubscription(); } catch { return null; }
}

// Asks the browser for permission and saves this device to the account.
export async function turnOnPhoneAlerts(publicKey) {
  if (!pushSupported()) throw new Error(isIos() && !isInstalledApp() ? 'On iPhone, add SalbarKain to your Home Screen first (Share → Add to Home Screen), then turn alerts on from the app.' : 'This browser can’t show phone alerts.');
  if (!publicKey) throw new Error('Phone alerts aren’t set up on the server yet.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error(permission === 'denied' ? 'Alerts are blocked for SalbarKain. Allow notifications in your browser or phone settings, then try again.' : 'Alerts were not turned on.');
  const reg = await registration();
  let subscription = await reg.pushManager.getSubscription();
  if (!subscription) subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  await api.post('/push/subscribe', { subscription: subscription.toJSON() });
  return subscription;
}

// `token`: pass the account's token when signing out, since the app clears its own first.
export async function turnOffPhoneAlerts(token) {
  const subscription = await currentSubscription();
  if (!subscription) return;
  const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
  try { await api.post('/push/unsubscribe', { endpoint: subscription.endpoint }, { headers }); } finally { await subscription.unsubscribe().catch(() => {}); }
}

// The number on the installed app's icon (Chrome/Edge desktop, Android where the
// launcher supports it, iPhone Home Screen apps).
export function setIconBadge(count) {
  try {
    if (!('setAppBadge' in navigator)) return;
    if (count > 0) void navigator.setAppBadge(count).catch(() => {});
    else void navigator.clearAppBadge().catch(() => {});
  } catch { /* not supported */ }
}
