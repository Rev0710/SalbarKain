import { useEffect, useRef, useState } from 'react';

// Messages arrive as "Title — body" (alerts) or a single sentence.
function splitMessage(message) {
  const text = String(message || '');
  const at = text.indexOf(' — ');
  if (at > 0 && at < 90) return { title: text.slice(0, at), body: text.slice(at + 3) };
  return { title: '', body: text };
}

function kindOf(message) {
  if (/could not|couldn't|failed|error|unavailable|expired|sold out|no longer/i.test(message)) return 'warning';
  if (/ends in \d+ min|before the timer|pickup window|timer ends/i.test(message)) return 'reminder';
  if (/message|replied|wrote/i.test(message)) return 'message';
  return 'success';
}

function KindIcon({ kind }) {
  const common = { viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  if (kind === 'warning') return <svg {...common}><path d="M12 9v4" /><path d="M12 17h.01" /><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /></svg>;
  if (kind === 'reminder') return <svg {...common}><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2" /><path d="M9 2h6" /></svg>;
  if (kind === 'message') return <svg {...common}><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" /></svg>;
  return <svg {...common}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
}

export default function Toast({ message, onDismiss }) {
  const [leaving, setLeaving] = useState(false);
  const [paused, setPaused] = useState(false);
  const dismissRef = useRef(onDismiss);

  useEffect(() => { dismissRef.current = onDismiss; }, [onDismiss]);

  // Longer messages stay up longer; hovering or focusing the toast holds it.
  useEffect(() => {
    if (!message || paused) return undefined;
    setLeaving(false);
    const visibleMs = Math.min(10000, Math.max(5000, String(message).length * 60));
    const leaveTimer = window.setTimeout(() => setLeaving(true), visibleMs - 350);
    const dismissTimer = window.setTimeout(() => dismissRef.current?.(), visibleMs);
    return () => {
      window.clearTimeout(leaveTimer);
      window.clearTimeout(dismissTimer);
    };
  }, [message, paused]);

  if (!message) return null;
  const kind = kindOf(message);
  const { title, body } = splitMessage(message);

  return <aside
    className={`app-toast is-${kind} ${leaving ? 'is-leaving' : 'is-visible'}`}
    role={kind === 'warning' || kind === 'reminder' ? 'alert' : 'status'}
    aria-live={kind === 'warning' || kind === 'reminder' ? 'assertive' : 'polite'}
    onMouseEnter={() => setPaused(true)}
    onMouseLeave={() => setPaused(false)}
    onFocus={() => setPaused(true)}
    onBlur={() => setPaused(false)}
  >
    <span className="app-toast-icon" aria-hidden="true"><KindIcon kind={kind} /></span>
    <span className="app-toast-copy">
      {title && <strong className="app-toast-title">{title}</strong>}
      <span className="app-toast-body">{body}</span>
    </span>
    <button type="button" className="app-toast-close" onClick={onDismiss} aria-label="Dismiss notification">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
    </button>
  </aside>;
}
