import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../utils/api.js';
import { announceInboxChange, chatLink, timeAgo } from '../utils/inbox.js';
import AlertSettings from './AlertSettings.jsx';
import { getDeviceToken } from '../utils/identity.js';

const TYPE_ICON = {
  message: 'M4 5h12v8H8l-4 3Z',
  order_new: 'M5 7h10l-1 9H6Z M8 7a2 2 0 0 1 4 0',
  payment_proof: 'M5 3h10v14l-2-1.2-1.7 1.2-1.3-1.2-1.3 1.2L7 16l-2 1Z M7.5 7h5 M7.5 10h5',
  payment_confirmed: 'm5 10.5 3 3 7-7',
  payment_rejected: 'M10 5v6 M10 14.5v.5',
  order_cancelled: 'M6 6l8 8 M14 6l-8 8',
  order_expired: 'M10 5v5l3 2 M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z',
  new_listing: 'M4 9h12l-1.2 7.5H5.2Z M7 9a3 3 0 0 1 6 0 M10 3v2',
  report_update: 'M5 17V3.5 M5 4h9l-2 3 2 3H5',
  admin_message: 'M3.5 5h13v8.5H8l-3.5 3v-3h-1Z M7 9h6',
  account_standing: 'M10 2.5 16 5v4.5c0 3.8-2.6 6.5-6 8-3.4-1.5-6-4.2-6-8V5Z M10 7v3.5 M10 13v.5',
};

// The bell in the header: notifications, plus a shortcut into Messages.
export default function NotificationBell({ unreadNotifications = 0, unreadMessages = 0, compact = false, role = 'user' }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [clock, setClock] = useState(() => Date.now());
  // Stores, buyers and NGOs can follow the reports they sent.
  const canReport = ['merchant', 'user', 'ngo'].includes(role);
  const reportsLink = role === 'merchant' ? '/workspace?tab=reports' : '/my-reports';
  const [reportCounts, setReportCounts] = useState(null);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  // On phones the bell also carries unread messages, since there is no separate Messages icon.
  const badge = compact ? unreadNotifications + unreadMessages : unreadNotifications;

  const loadReportCounts = useCallback(async () => {
    if (!canReport) return;
    try {
      const { data } = await api.get('/reports/mine', { params: role === 'merchant' ? {} : { deviceToken: getDeviceToken() } });
      setReportCounts(data?.data?.counts || null);
    } catch { setReportCounts(null); }
  }, [canReport]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/notifications');
      setItems(Array.isArray(data?.data?.notifications) ? data.data.notifications : []);
      setError('');
      setClock(Date.now());
    } catch (err) {
      setError(err.response?.data?.message || 'Notifications could not load.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    void load();
    void loadReportCounts();
    const onPointer = event => { if (!rootRef.current?.contains(event.target)) setOpen(false); };
    const onKey = event => { if (event.key === 'Escape') { setOpen(false); buttonRef.current?.focus(); } };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onPointer); document.removeEventListener('keydown', onKey); };
  }, [open, load, loadReportCounts]);

  async function openItem(item) {
    setOpen(false);
    if (!item.read) {
      setItems(current => current.map(row => (row.id === item.id ? { ...row, read: true } : row)));
      try { await api.patch('/notifications/read', { ids: [item.id] }); } catch { /* the next poll corrects the count */ }
      announceInboxChange();
    }
    if (item.orderId) navigate(chatLink(item.orderId));
    else if (item.link) navigate(item.link);
  }

  async function markAllRead() {
    setItems(current => current.map(row => ({ ...row, read: true })));
    try { await api.patch('/notifications/read', { all: true }); } catch { /* the next poll corrects the count */ }
    announceInboxChange();
  }

  const hasUnread = items.some(item => !item.read);
  const label = `Notifications${badge > 0 ? `, ${badge} unread` : ''}`;

  return <div className={`notify${compact ? ' is-compact' : ''}`} ref={rootRef}>
    <button ref={buttonRef} type="button" className="header-icon-button" aria-label={label} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(value => !value)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10a6 6 0 0 1 12 0c0 4.5 1.6 6 2 6.5H4c.4-.5 2-2 2-6.5Z M10 19.5a2 2 0 0 0 4 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" /></svg>
      {badge > 0 && <span className="header-icon-badge" aria-hidden="true">{badge > 9 ? '9+' : badge}</span>}
    </button>
    {open && <div className="notify-panel" role="region" aria-label="Notifications">
      <div className="notify-head"><h2>Notifications</h2>{hasUnread && <button type="button" className="text-button" onClick={markAllRead}>Mark all as read</button>}</div>
      <button type="button" className="notify-messages" onClick={() => { setOpen(false); navigate('/messages'); }}>
        <span>Messages</span>{unreadMessages > 0 ? <strong>{unreadMessages} unread</strong> : <em>Open</em>}
      </button>
      {canReport && <button type="button" className="notify-messages notify-reports" onClick={() => { setOpen(false); navigate(reportsLink); }}>
        <span>My reports</span>{reportCounts?.unseen > 0 ? <strong>{reportCounts.unseen} new {reportCounts.unseen === 1 ? 'answer' : 'answers'}</strong> : reportCounts?.open > 0 ? <em>{reportCounts.open} waiting</em> : <em>Open</em>}
      </button>}
      {loading && !items.length ? <p className="notify-empty">Loading…</p>
        : error ? <p className="notify-empty" role="alert">{error}</p>
        : items.length === 0 ? <p className="notify-empty">No notifications yet. Orders, payments, messages, report updates and new food from stores will show up here.</p>
        : <ul className="notify-list">{items.map(item => <li key={item.id}>
          <button type="button" className={`notify-item is-${item.type}${item.read ? '' : ' is-unread'}`} onClick={() => openItem(item)}>
            <span className="notify-icon" aria-hidden="true"><svg viewBox="0 0 20 20"><path d={TYPE_ICON[item.type] || TYPE_ICON.message} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
            <span className="notify-copy">
              <span className="notify-title">{item.title}{item.count > 1 && !/\d/.test(item.title) ? ` (${item.count})` : ''}</span>
              <span className="notify-body">{item.body}</span>
              <time dateTime={item.createdAt}>{timeAgo(item.createdAt, clock)}</time>
            </span>
            {!item.read && <span className="notify-dot" aria-label="Unread" />}
          </button>
        </li>)}</ul>}
      <AlertSettings role={role} />
    </div>}
  </div>;
}

export function MessagesLink({ unread = 0, current = false }) {
  const navigate = useNavigate();
  return <a href="/messages" className={`header-icon-button${current ? ' is-current' : ''}`} aria-label={`Messages${unread > 0 ? `, ${unread} unread` : ''}`} aria-current={current ? 'page' : undefined} onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); navigate('/messages'); }}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5h16v11H10l-5 4v-4H4Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /><path d="M8 10h8M8 13h5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
    {unread > 0 && <span className="header-icon-badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
  </a>;
}
