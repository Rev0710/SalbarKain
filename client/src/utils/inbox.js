import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { setIconBadge } from './pushAlerts.js';

// Fired after anything that changes unread counts (sending, opening a chat,
// reading notifications) so the header badges refresh straight away.
export const INBOX_CHANGED = 'salbarkain:inbox-changed';
export function announceInboxChange() { window.dispatchEvent(new Event(INBOX_CHANGED)); }

export const MESSAGING_ROLES = new Set(['user', 'ngo', 'merchant']);
export function canUseMessages(session) {
  if (!session?.token || !MESSAGING_ROLES.has(session.role)) return false;
  // Stores must be verified to talk to buyers.
  return session.role !== 'merchant' || session.verificationStatus === 'verified' || session.verified === true;
}

export function chatLink(orderId) { return `/messages?order=${encodeURIComponent(orderId)}`; }

const SUMMARY_POLL_MS = 30_000;
const EMPTY = { unreadNotifications: 0, unreadMessages: 0 };

// Unread counts for the header. Polls while the tab is visible, and tells the
// caller about each new notification so it can show a toast.
export function useInboxSummary(session, onNewNotification) {
  const [summary, setSummary] = useState(EMPTY);
  const enabled = canUseMessages(session);
  const lastCount = useRef(null);
  const onNew = useRef(onNewNotification);
  useEffect(() => { onNew.current = onNewNotification; }, [onNewNotification]);

  const refresh = useCallback(async () => {
    if (!enabled || document.visibilityState === 'hidden' || !navigator.onLine) return;
    try {
      const { data } = await api.get('/notifications/summary');
      const next = { unreadNotifications: Number(data?.data?.unreadNotifications) || 0, unreadMessages: Number(data?.data?.unreadMessages) || 0 };
      const previous = lastCount.current;
      lastCount.current = next.unreadNotifications;
      setSummary(next);
      if (previous !== null && next.unreadNotifications > previous && onNew.current) {
        const latest = await api.get('/notifications');
        const first = latest.data?.data?.notifications?.find(item => !item.read);
        if (first) onNew.current(first);
      }
    } catch { /* Keep the last counts while offline or while the server wakes up. */ }
  }, [enabled]);

  useEffect(() => {
    lastCount.current = null;
    if (!enabled) { setSummary(EMPTY); return undefined; }
    void refresh();
    const timer = window.setInterval(refresh, SUMMARY_POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(INBOX_CHANGED, refresh);
    window.addEventListener('online', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener(INBOX_CHANGED, refresh); window.removeEventListener('online', refresh); };
  }, [enabled, refresh, session?.id, session?.email]);

  // Show the unread total in the browser tab, so a store with SalbarKain in a
  // background tab sees new orders and messages.
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\+?\)\s*/, '');
    const total = summary.unreadNotifications + summary.unreadMessages;
    document.title = total > 0 ? `(${total > 99 ? '99+' : total}) ${base}` : base;
    // The same number on the installed app's icon, like a chat app.
    setIconBadge(enabled ? total : 0);
  }, [summary, enabled]);

  return { ...summary, refresh };
}

export function timeAgo(value, now = Date.now()) {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return '';
  const minutes = Math.round((now - time) / 60000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(time).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
}

export function clockTime(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) : '';
}

export function dayLabel(value, now = new Date()) {
  const date = new Date(value);
  const start = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((start(now) - start(date)) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return date.toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' });
}

export function money(value) { return `₱${Number(value || 0).toFixed(2)}`; }

// Plain-language order status for chat headers and lists.
export function orderStatusLabel(order) {
  if (!order) return '';
  if (order.status === 'completed') return 'Picked up';
  if (order.status === 'cancelled') return 'Cancelled';
  if (order.status === 'expired') return 'Pickup time ended';
  if (order.status === 'recalled') return 'Recalled by the store';
  if (order.paymentStatus === 'awaiting_proof') return 'Waiting for payment';
  if (order.paymentStatus === 'proof_submitted') return 'Receipt sent';
  if (order.paymentStatus === 'proof_rejected') return 'Payment not received';
  return 'Ready for pickup';
}

export function orderStatusTone(order) {
  if (!order) return 'neutral';
  if (order.status === 'completed') return 'done';
  if (['cancelled', 'expired', 'recalled'].includes(order.status)) return 'ended';
  if (order.paymentStatus === 'proof_rejected') return 'problem';
  if (['awaiting_proof', 'proof_submitted'].includes(order.paymentStatus)) return 'waiting';
  return 'active';
}

export function paymentLabel(order) {
  if (!order) return '';
  if (order.paymentMethod === 'online') {
    if (order.paymentStatus === 'payment_confirmed') return 'Paid online · confirmed';
    if (order.paymentStatus === 'proof_submitted') return 'Paid online · being checked';
    if (order.paymentStatus === 'proof_rejected') return 'Online payment not found';
    return 'Paying online';
  }
  return Number(order.total) > 0 ? 'Pay at the store' : 'Free pickup';
}
