import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../utils/api.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { announceInboxChange, clockTime, dayLabel, money, orderStatusLabel, orderStatusTone, paymentLabel } from '../utils/inbox.js';

const POLL_MS = 5000;

function Avatar({ src, name, className = '' }) {
  const url = safeImageUrl(src);
  return url ? <img className={`chat-avatar ${className}`} src={url} alt="" /> : <span className={`chat-avatar ${className}`} aria-hidden="true">{(name || '?').trim().charAt(0).toUpperCase()}</span>;
}

function SendIcon() {
  return <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M3 10 17 3l-4 14-3.2-5.8Z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /><path d="m9.8 11.2 3.4-3.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>;
}

function quickReplies(order, side) {
  if (!order) return [];
  const ended = ['expired', 'cancelled'].includes(order.status);
  if (side === 'merchant') {
    return ended
      ? ['We can still hand it over today. Please come before closing.', 'Sorry, the food is no longer available.']
      : ['Your order is ready for pickup.', 'We’re holding it for you until closing.', ...(order.paymentMethod === 'online' ? ['We received your payment. Thank you!'] : [])];
  }
  const paid = order.paymentMethod === 'online' && ['proof_submitted', 'payment_confirmed', 'proof_rejected'].includes(order.paymentStatus);
  const paidLine = paid ? `I paid ${money(order.total)} online${order.paymentReference ? `, reference ${order.paymentReference}` : ''}.` : null;
  return ended
    ? [...(paidLine ? [`${paidLine} I missed the pickup time. Can I still get my order?`] : []), 'Is the food still available?']
    : ['I’m on my way.', 'I’m running a bit late. Can you hold my order?', ...(paidLine ? [paidLine] : [])];
}

// Sent ✓, delivered ✓✓, seen ✓✓ (filled), like Messenger.
function StatusIcon({ status }) {
  if (status === 'sending') return <svg className="chat-tick" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>;
  if (status === 'sent') return <svg className="chat-tick" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="m5.3 8.2 1.8 1.8 3.6-3.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  return <svg className={`chat-tick ${status === 'seen' ? 'is-seen' : ''}`} viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.6" fill={status === 'seen' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.3" /><path d="m5.3 8.2 1.8 1.8 3.6-3.8" fill="none" stroke={status === 'seen' ? '#FFFFFF' : 'currentColor'} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
const STATUS_WORDS = { sending: 'Sending…', sent: 'Sent', delivered: 'Delivered', seen: 'Seen' };

// One order's chat: the order at the top, messages, and the reply box.
export default function ChatThread({ orderId, side, onBack, onActivity }) {
  const [order, setOrder] = useState(null);
  const [messages, setMessages] = useState([]);
  const [canSend, setCanSend] = useState(false);
  const [closedReason, setClosedReason] = useState('');
  const [maxLength, setMaxLength] = useState(1000);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [editWindowMs, setEditWindowMs] = useState(15 * 60 * 1000);
  // The message whose menu is open, the one being edited, and one waiting for "Unsend?".
  const [menuFor, setMenuFor] = useState(null);
  // The menu opens downward when there isn't room above the message (near the top of the chat).
  const [menuDown, setMenuDown] = useState(false);
  const [editing, setEditing] = useState(null);
  const [confirmUnsend, setConfirmUnsend] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  // Stores can give a late buyer 15 more minutes from the chat.
  const [timeBusy, setTimeBusy] = useState(false);
  const [timeNote, setTimeNote] = useState('');
  async function giveMoreTime() {
    if (timeBusy) return;
    setTimeBusy(true); setTimeNote('');
    try {
      const { data } = await api.post(`/claims/merchant/${encodeURIComponent(orderId)}/extend`);
      setTimeNote(data?.message || 'The buyer has 15 more minutes.');
      void load({ incremental: true });
    } catch (error) {
      setTimeNote(error.response?.data?.message || 'More time could not be added. Try again.');
    } finally { setTimeBusy(false); }
  }
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const stickToBottom = useRef(true);
  const lastStamp = useRef(null);
  const onActivityRef = useRef(onActivity);
  useEffect(() => { onActivityRef.current = onActivity; }, [onActivity]);

  const load = useCallback(async ({ incremental = false } = {}) => {
    try {
      const after = incremental && lastStamp.current ? `?after=${encodeURIComponent(lastStamp.current)}` : '';
      const { data } = await api.get(`/messages/orders/${encodeURIComponent(orderId)}${after}`);
      const payload = data?.data || {};
      setOrder(payload.order || null);
      setCanSend(Boolean(payload.canSend));
      setClosedReason(payload.closedReason || '');
      if (payload.maxLength) setMaxLength(payload.maxLength);
      if (payload.editWindowMs) setEditWindowMs(payload.editWindowMs);
      const incoming = Array.isArray(payload.messages) ? payload.messages : [];
      if (incremental) {
        if (incoming.length) {
          // New messages are added; edited, unsent, delivered or seen ones are replaced.
          let added = false;
          setMessages(current => {
            const byId = new Map(incoming.map(m => [m.id, m]));
            const next = current.map(m => (byId.has(m.id) ? { ...m, ...byId.get(m.id) } : m));
            const known = new Set(current.map(m => m.id));
            const fresh = incoming.filter(m => !known.has(m.id));
            added = fresh.length > 0;
            return [...next, ...fresh];
          });
          if (added || incoming.some(m => m.from === 'them')) { onActivityRef.current?.(); announceInboxChange(); }
        }
      } else {
        setMessages(incoming);
        onActivityRef.current?.();
        announceInboxChange();
      }
      if (payload.serverTime) lastStamp.current = payload.serverTime;
      else if (incoming.length) lastStamp.current = incoming[incoming.length - 1].createdAt;
      setLoadError('');
    } catch (error) {
      if (!incremental) setLoadError(error.response?.status === 404 ? 'This chat was not found. It may belong to another account.' : error.response?.data?.message || 'Messages could not load. Check your connection and try again.');
    } finally {
      if (!incremental) setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    setLoading(true); setMessages([]); setOrder(null); setDraft(''); setSendError(''); setEditing(null); setMenuFor(null); setConfirmUnsend(null); lastStamp.current = null; stickToBottom.current = true;
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load({ incremental: true }); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  // Follow new messages only when the reader is already at the bottom.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && stickToBottom.current) list.scrollTop = list.scrollHeight;
  }, [messages, loading]);
  function trackScroll() {
    const list = listRef.current;
    if (list) stickToBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  }

  function resizeInput() {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
  }
  useLayoutEffect(resizeInput, [draft]);

  async function saveEdit(text = draft) {
    const body = text.trim();
    if (!editing || !body || actionBusy) return;
    if (body.length > maxLength) { setSendError(`Keep messages to ${maxLength} characters.`); return; }
    setActionBusy(true); setSendError('');
    try {
      const { data } = await api.patch(`/messages/orders/${encodeURIComponent(orderId)}/messages/${encodeURIComponent(editing.id)}`, { body });
      const saved = data?.data?.message;
      if (saved) setMessages(current => current.map(m => (m.id === saved.id ? { ...m, ...saved } : m)));
      setEditing(null); setDraft('');
      announceInboxChange();
    } catch (error) {
      setSendError(error.response?.data?.message || 'Your change was not saved. Check your connection and try again.');
    } finally { setActionBusy(false); inputRef.current?.focus(); }
  }

  async function unsend(message) {
    if (!message || actionBusy) return;
    setActionBusy(true); setSendError('');
    try {
      const { data } = await api.delete(`/messages/orders/${encodeURIComponent(orderId)}/messages/${encodeURIComponent(message.id)}`);
      const saved = data?.data?.message;
      setMessages(current => current.map(m => (m.id === message.id ? { ...m, ...(saved || {}), unsent: true, body: '' } : m)));
      if (editing?.id === message.id) { setEditing(null); setDraft(''); }
      announceInboxChange();
    } catch (error) {
      setSendError(error.response?.data?.message || 'The message was not unsent. Try again.');
    } finally { setActionBusy(false); setConfirmUnsend(null); setMenuFor(null); }
  }

  function startEdit(message) {
    setMenuFor(null);
    setEditing(message);
    setDraft(message.body);
    setSendError('');
    window.setTimeout(() => { const input = inputRef.current; if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); } }, 0);
  }
  function cancelEdit() { setEditing(null); setDraft(''); setSendError(''); }

  // Close the message menu with Escape or a tap elsewhere.
  useEffect(() => {
    if (!menuFor && !confirmUnsend) return undefined;
    const onKey = event => { if (event.key === 'Escape') { setMenuFor(null); setConfirmUnsend(null); } };
    const onDown = event => { if (!event.target.closest?.('.chat-msg-menu, .chat-msg-more')) { setMenuFor(null); setConfirmUnsend(null); } };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  }, [menuFor, confirmUnsend]);

  async function send(text = draft) {
    if (editing) { void saveEdit(text); return; }
    const body = text.trim();
    if (!body || sending || !canSend) return;
    if (body.length > maxLength) { setSendError(`Keep messages to ${maxLength} characters.`); return; }
    const tempId = `pending-${Date.now()}`;
    setSending(true); setSendError('');
    stickToBottom.current = true;
    setMessages(current => [...current, { id: tempId, from: 'me', body, createdAt: new Date().toISOString(), pending: true, status: 'sending' }]);
    setDraft('');
    try {
      const { data } = await api.post(`/messages/orders/${encodeURIComponent(orderId)}`, { body });
      const saved = data?.data?.message;
      setMessages(current => current.map(m => (m.id === tempId ? saved : m)).filter((m, index, all) => all.findIndex(x => x.id === m.id) === index));
      onActivityRef.current?.();
      announceInboxChange();
    } catch (error) {
      setMessages(current => current.filter(m => m.id !== tempId));
      setDraft(body);
      setSendError(error.response?.data?.message || 'Your message was not sent. Check your connection and try again.');
      if (error.response?.data?.code === 'CHAT_CLOSED') { setCanSend(false); setClosedReason(error.response.data.message); }
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  function onKeyDown(event) {
    // Enter sends on a keyboard; on phones Enter makes a new line and the button sends.
    if (event.key === 'Escape' && editing) { event.preventDefault(); cancelEdit(); return; }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && window.matchMedia?.('(pointer: fine)').matches) {
      event.preventDefault();
      void send();
    }
  }

  const grouped = useMemo(() => {
    const rows = [];
    let lastDay = '';
    messages.forEach((message, index) => {
      const day = dayLabel(message.createdAt);
      if (day !== lastDay) { rows.push({ kind: 'day', id: `day-${day}-${index}`, label: day }); lastDay = day; }
      const next = messages[index + 1];
      const lastInRun = !next || next.from !== message.from || dayLabel(next.createdAt) !== day || new Date(next.createdAt) - new Date(message.createdAt) > 5 * 60000;
      rows.push({ kind: 'message', ...message, lastInRun });
    });
    // Like Messenger, the delivery status shows under your latest message only.
    const mine = rows.filter(row => row.kind === 'message' && row.from === 'me' && !row.unsent);
    const latestMine = mine[mine.length - 1];
    if (latestMine) latestMine.showStatus = true;
    return rows;
  }, [messages]);
  const now = Date.now();

  const counterpart = order?.counterpart || {};
  const replies = canSend && !draft.trim() ? quickReplies(order, side) : [];
  const nearLimit = draft.length > maxLength - 150;

  if (loading) return <section className="chat-thread" aria-busy="true"><div className="chat-state"><span className="chat-spinner" aria-hidden="true" /><p>Opening chat…</p></div></section>;
  if (loadError) return <section className="chat-thread"><div className="chat-state" role="alert"><p>{loadError}</p>{onBack && <button type="button" className="secondary-button" onClick={onBack}>Back to messages</button>}</div></section>;

  return <section className="chat-thread" aria-labelledby="chat-title">
    <header className="chat-head">
      {onBack && <button type="button" className="chat-back" onClick={onBack} aria-label="Back to all messages"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></button>}
      <Avatar src={counterpart.photoUrl} name={counterpart.name} />
      <div className="chat-head-copy">
        <h2 id="chat-title">{counterpart.name}</h2>
        <p>{side === 'merchant' ? (counterpart.kind === 'ngo' ? 'Verified NGO' : 'Buyer') : 'Food partner'}{counterpart.address ? ` · ${counterpart.address}` : ''}</p>
      </div>
      <div className="chat-head-actions">
        {counterpart.phone && <a className="chat-head-button" href={`tel:${counterpart.phone}`} aria-label={`Call ${counterpart.name}`}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6.6 3.5 8.4 7 6.9 8.5a9.8 9.8 0 0 0 4.6 4.6L13 11.6l3.5 1.8-.6 2.6c-.2.6-.7 1-1.4 1A12.4 12.4 0 0 1 3 5.5c0-.7.4-1.2 1-1.4Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg><span>Call</span></a>}
        {order?.paymentProofUrl && <a className="chat-head-button" href={order.paymentProofUrl} target="_blank" rel="noopener noreferrer" aria-label="View the buyer’s payment receipt (opens in a new tab)"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 2.8h10v14.4l-2-1.2-1.7 1.2-1.3-1.2-1.3 1.2L7 16l-2 1.2Z M7.5 7h5M7.5 10h5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" /></svg><span>Receipt</span></a>}
      </div>
    </header>

    {order && <div className="chat-order">
      <div className="chat-order-main">
        <strong>{order.quantity}× {order.itemName}</strong>
        <span>{money(order.total)} · {paymentLabel(order)}{order.paymentReference ? ` · Ref ${order.paymentReference}` : ''}</span>
      </div>
      <span className={`chat-status is-${orderStatusTone(order)}`}>{orderStatusLabel(order)}</span>
      {side === 'merchant' && order.status === 'pending' && <button type="button" className="chat-give-time" disabled={timeBusy} onClick={() => void giveMoreTime()}>{timeBusy ? 'Adding…' : 'Give 15 more min'}</button>}
    </div>}
    {timeNote && <p className="chat-time-note" role="status">{timeNote}</p>}

    <div className="chat-messages" ref={listRef} onScroll={trackScroll} role="log" aria-live="polite" aria-label={`Messages with ${counterpart.name}`}>
      {grouped.length === 0 && <div className="chat-empty">
        <p><strong>{side === 'merchant' ? `Send ${counterpart.name} a message` : `Message ${counterpart.name}`}</strong></p>
        <p>{side === 'merchant' ? 'They’ll get a notification in their SalbarKain account.' : 'The store gets a notification in their SalbarKain account. Your order details and payment reference are shown to them automatically.'}</p>
      </div>}
      {grouped.map(row => row.kind === 'day'
        ? <p key={row.id} className="chat-day"><span>{row.label}</span></p>
        : row.from === 'system'
          ? <p key={row.id} className="chat-system"><span>{row.body}</span><time dateTime={row.createdAt}>{clockTime(row.createdAt)}</time></p>
          : <div key={row.id} className={`chat-bubble-row is-${row.from}${row.lastInRun || row.showStatus ? ' is-last' : ''}${editing?.id === row.id ? ' is-editing' : ''}`}>
            <div className="chat-bubble-line">
              {row.from === 'me' && !row.pending && !row.unsent && canSend && <div className="chat-msg-tools">
                <button type="button" className="chat-msg-more" aria-haspopup="menu" aria-expanded={menuFor === row.id} aria-label="Message options" onClick={event => { const room = event.currentTarget.getBoundingClientRect().top - (listRef.current?.getBoundingClientRect().top ?? 0); setMenuDown(room < 190); setConfirmUnsend(null); setMenuFor(menuFor === row.id ? null : row.id); }}><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="4.5" cy="10" r="1.6" fill="currentColor" /><circle cx="10" cy="10" r="1.6" fill="currentColor" /><circle cx="15.5" cy="10" r="1.6" fill="currentColor" /></svg></button>
                {menuFor === row.id && <div className={`chat-msg-menu${menuDown ? ' is-down' : ''}`} role="menu">
                  {confirmUnsend === row.id ? <>
                    <p>Unsend for everyone? {counterpart.name || 'They'} will see that a message was unsent.</p>
                    <button type="button" role="menuitem" className="is-danger" disabled={actionBusy} onClick={() => void unsend(row)}>{actionBusy ? 'Unsending…' : 'Unsend'}</button>
                    <button type="button" role="menuitem" onClick={() => setConfirmUnsend(null)}>Keep message</button>
                  </> : <>
                    {now - new Date(row.createdAt).getTime() < editWindowMs && <button type="button" role="menuitem" onClick={() => startEdit(row)}>Edit</button>}
                    <button type="button" role="menuitem" className="is-danger" onClick={() => setConfirmUnsend(row.id)}>Unsend</button>
                  </>}
                </div>}
              </div>}
              {row.unsent
                ? <p className="chat-bubble is-unsent">{row.from === 'me' ? 'You unsent a message' : `${counterpart.name || 'They'} unsent a message`}</p>
                : <p className={`chat-bubble${row.pending ? ' is-pending' : ''}`}>{row.body}</p>}
            </div>
            {(row.lastInRun || row.showStatus || row.editedAt) && <p className="chat-meta">
              {row.editedAt && <span className="chat-edited">Edited</span>}
              {(row.lastInRun || row.showStatus) && <time dateTime={row.createdAt}>{row.pending ? '' : clockTime(row.createdAt)}</time>}
              {row.showStatus && <span className={`chat-status-line is-${row.status || 'sent'}`}><StatusIcon status={row.pending ? 'sending' : row.status || 'sent'} />{row.pending ? STATUS_WORDS.sending : STATUS_WORDS[row.status || 'sent']}</span>}
            </p>}
          </div>)}
    </div>

    {canSend ? <form className="chat-compose" onSubmit={event => { event.preventDefault(); void send(); }}>
      {replies.length > 0 && !editing && <div className="chat-replies" role="group" aria-label="Quick replies">{replies.map(text => <button key={text} type="button" onClick={() => { setDraft(text); inputRef.current?.focus(); }}>{text}</button>)}</div>}
      {sendError && <p className="chat-send-error" role="alert">{sendError}</p>}
      {editing && <div className="chat-editing" role="status"><span><strong>Editing message</strong> · Press Esc to cancel</span><button type="button" className="text-button" onClick={cancelEdit}>Cancel</button></div>}
      <div className="chat-input-row">
        <label className="sr-only" htmlFor="chat-input">Message {counterpart.name}</label>
        <textarea id="chat-input" ref={inputRef} rows={1} value={draft} maxLength={maxLength + 200} placeholder="Write a message…" onChange={event => { setDraft(event.target.value); if (sendError) setSendError(''); }} onKeyDown={onKeyDown} />
        <button type="submit" className="chat-send" disabled={!draft.trim() || sending || actionBusy} aria-label={editing ? 'Save edited message' : 'Send message'}>{editing ? <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4.5 10.5 3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg> : <SendIcon />}</button>
      </div>
      {nearLimit && <p className={`chat-count${draft.length > maxLength ? ' is-over' : ''}`}>{draft.length}/{maxLength}</p>}
    </form> : <div className="chat-closed" role="status"><p>{closedReason || 'This chat is closed.'}</p>{counterpart.phone && <a href={`tel:${counterpart.phone}`}>Call {counterpart.name}</a>}</div>}
  </section>;
}
