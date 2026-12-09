import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../utils/api.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import ChatThread from '../components/ChatThread.jsx';
import './ResidentMarket.css';
import { canUseMessages, chatLink, money, orderStatusLabel, orderStatusTone, timeAgo } from '../utils/inbox.js';

const LIST_POLL_MS = 15_000;

function ThreadAvatar({ src, name }) {
  const url = safeImageUrl(src);
  return url ? <img className="chat-avatar" src={url} alt="" /> : <span className="chat-avatar" aria-hidden="true">{(name || '?').trim().charAt(0).toUpperCase()}</span>;
}

function preview(thread) {
  if (!thread.lastMessagePreview) return thread.canSend ? 'No messages yet. Tap to message the store.' : 'No messages';
  if (thread.lastFrom === 'me') return `You: ${thread.lastMessagePreview}`;
  return thread.lastMessagePreview;
}

export default function MessagesPage({ session, onSignIn, onBrowse }) {
  const [params, setParams] = useSearchParams();
  const selected = params.get('order') || '';
  const side = session?.role === 'merchant' ? 'merchant' : 'customer';
  const [threads, setThreads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [clock, setClock] = useState(() => Date.now());
  const allowed = canUseMessages(session);

  const loadThreads = useCallback(async () => {
    if (!allowed || document.visibilityState === 'hidden') return;
    try {
      const { data } = await api.get('/messages/threads');
      setThreads(Array.isArray(data?.data?.threads) ? data.data.threads : []);
      setError('');
      setClock(Date.now());
    } catch (err) {
      setError(err.response?.data?.message || 'Your messages could not load. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [allowed]);

  useEffect(() => {
    void loadThreads();
    const timer = window.setInterval(loadThreads, LIST_POLL_MS);
    return () => window.clearInterval(timer);
  }, [loadThreads]);

  const visible = useMemo(() => filter === 'unread' ? threads.filter(thread => thread.unread > 0 || thread.orderId === selected) : threads, [threads, filter, selected]);
  const unreadTotal = threads.reduce((sum, thread) => sum + (thread.unread > 0 ? 1 : 0), 0);
  const open = orderId => { setParams(orderId ? { order: orderId } : {}); };

  if (!session) return <main className="messages-shell"><section className="messages-gate"><h1>Messages</h1><p>Sign in to message the stores you reserved food from.</p><button type="button" className="primary-button" onClick={onSignIn}>Sign in</button></section></main>;
  if (!allowed) return <main className="messages-shell"><section className="messages-gate"><h1>Messages</h1><p>{session.role === 'merchant' ? 'Messages open once the SalbarKain team verifies your store.' : 'Messages are for residents, NGOs and stores.'}</p></section></main>;

  return <main className={`messages-shell${selected ? ' has-thread' : ''}`}>
    <div className="messages-layout">
      <aside className="messages-list" aria-labelledby="messages-title">
        <header className="messages-list-head">
          <div><h1 id="messages-title">Messages</h1><p>{side === 'merchant' ? 'Chats with buyers about their orders.' : 'Message a store about any order from the last 14 days.'}</p></div>
          <div className="messages-filter" role="group" aria-label="Show">
            <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
            <button type="button" aria-pressed={filter === 'unread'} onClick={() => setFilter('unread')}>Unread{unreadTotal > 0 && <span>{unreadTotal}</span>}</button>
          </div>
        </header>
        {loading ? <ul className="messages-items" aria-busy="true">{[0, 1, 2].map(key => <li key={key} className="messages-skeleton"><span /><div><span /><span /></div></li>)}</ul>
          : error ? <div className="messages-empty" role="alert"><p>{error}</p><button type="button" className="secondary-button" onClick={() => { setLoading(true); void loadThreads(); }}>Try again</button></div>
          : visible.length === 0 ? <div className="messages-empty">
            {filter === 'unread' ? <p>You’re all caught up.</p> : side === 'merchant'
              ? <><p><strong>No messages yet</strong></p><p>Buyers who reserve with an account can message you here. To write to a buyer first, use <em>Message</em> on a pickup in your workspace.</p></>
              : <><p><strong>No orders in the last 14 days</strong></p><p>When you reserve food, you can message the store here about your order.</p>{onBrowse && <button type="button" className="secondary-button" onClick={onBrowse}>Find food to rescue</button>}</>}
          </div>
          : <ul className="messages-items">{visible.map(thread => <li key={thread.orderId}>
            <a href={chatLink(thread.orderId)} className={`messages-item${thread.orderId === selected ? ' is-selected' : ''}${thread.unread > 0 ? ' is-unread' : ''}`} aria-current={thread.orderId === selected ? 'true' : undefined} onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); open(thread.orderId); }}>
              <ThreadAvatar src={thread.photoUrl} name={thread.counterpartName} />
              <span className="messages-item-copy">
                <span className="messages-item-top"><strong>{thread.counterpartName}</strong><time dateTime={thread.lastMessageAt || thread.orderedAt}>{timeAgo(thread.lastMessageAt || thread.orderedAt, clock)}</time></span>
                <span className="messages-item-order">{thread.quantity}× {thread.itemName} · {money(thread.total)} <span className={`chat-status is-${orderStatusTone(thread)}`}>{orderStatusLabel(thread)}</span></span>
                <span className="messages-item-preview">{preview(thread)}</span>
              </span>
              {thread.unread > 0 && <span className="messages-item-badge" aria-label={`${thread.unread} unread`}>{thread.unread > 9 ? '9+' : thread.unread}</span>}
            </a>
          </li>)}</ul>}
      </aside>
      <div className="messages-pane">
        {selected ? <ChatThread key={selected} orderId={selected} side={side} onBack={() => open('')} onActivity={loadThreads} />
          : <div className="messages-placeholder"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="M8 10h32v22H20l-8 7v-7H8Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /><path d="M16 19h16M16 25h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg><p>Choose a conversation to read it here.</p></div>}
      </div>
    </div>
  </main>;
}
