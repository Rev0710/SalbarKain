import { useId, useState } from 'react';
import './MyReports.css';

// Messages between a store and the SalbarKain team about one report, with a
// reply box for the store. The team's messages sit on the left, the store's on
// the right, like a chat.
const when = value => (value ? new Date(value).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const MAX = 500;

export default function ReportThread({ messages = [], canReply = false, onReply, replyLabel = 'Reply to the team', title = 'Messages with the SalbarKain team' }) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  const fieldId = useId();
  if (!messages.length && !canReply) return null;
  const lastFromTeam = messages.length && (messages[messages.length - 1].from || 'team') === 'team';

  async function send(event) {
    event.preventDefault();
    const text = body.replace(/\s+/g, ' ').trim();
    if (text.length < 3) { setError('Write at least 3 characters.'); return; }
    setBusy(true); setError('');
    try {
      await onReply(text);
      setBody(''); setOpen(false); setSent('Reply sent. The team will see it in their reports list.');
    } catch (requestError) {
      setError(requestError?.response?.data?.message || 'Your reply could not be sent. Check your connection and try again.');
    } finally { setBusy(false); }
  }

  return <div className="rt">
    {messages.length > 0 && <>
      <p className="rt-title">{title}</p>
      <ol className="rt-list">{messages.map((message, index) => {
        const mine = message.from === 'store';
        return <li key={`${message.sentAt}-${index}`} className={mine ? 'is-mine' : 'is-team'}>
          <span className="rt-who">{mine ? 'You' : message.fromName || 'SalbarKain team'}</span>
          <p>{message.body}</p>
          <time dateTime={message.sentAt}>{when(message.sentAt)}</time>
        </li>;
      })}</ol>
    </>}
    {sent && !open && <p className="rt-sent" role="status">{sent}</p>}
    {canReply && onReply && (open
      ? <form className="rt-form" onSubmit={send}>
        <label htmlFor={fieldId}>{replyLabel}</label>
        <textarea id={fieldId} rows={3} maxLength={MAX} value={body} onChange={event => { setBody(event.target.value); setError(''); }} placeholder="Explain what happened, or answer the team’s question." autoFocus />
        <div className="rt-form-foot">
          <small aria-live="polite">{body.length}/{MAX}</small>
          {error && <span className="rt-error" role="alert">{error}</span>}
          <span className="rt-actions">
            <button type="button" className="text-button" onClick={() => { setOpen(false); setError(''); }} disabled={busy}>Cancel</button>
            <button type="submit" className="primary-button compact" disabled={busy || body.trim().length < 3}>{busy ? 'Sending…' : 'Send reply'}</button>
          </span>
        </div>
      </form>
      : <button type="button" className={`rt-open ${lastFromTeam ? 'is-due' : ''}`} onClick={() => { setOpen(true); setSent(''); }}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 5 5v6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        {lastFromTeam ? 'Reply to the team' : 'Add a reply'}
      </button>)}
  </div>;
}
