import { useEffect, useRef, useState } from 'react';
import imageCompression from 'browser-image-compression';
import { api } from '../../utils/api.js';

// A store tells the SalbarKain team that something in the app isn't working.
const REASONS = [
  ['bug', 'Something is broken'], ['scanner', 'QR scanner'], ['payments', 'Payments'], ['listings', 'Posting or editing food'],
  ['notifications', 'Alerts and messages'], ['account', 'Account or sign-in'], ['other', 'Something else'],
];
const THANKS = 'Thank you for reporting. We will review your report as soon as possible. Sorry for the inconvenience.';

export default function ReportProblemDialog({ open, page = '', onClose, onSent }) {
  const [reason, setReason] = useState('bug'); const [note, setNote] = useState(''); const [shot, setShot] = useState(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [sent, setSent] = useState(false);
  const firstField = useRef(null); const doneButton = useRef(null); const closeRef = useRef(onClose); closeRef.current = onClose;
  const busyRef = useRef(busy); busyRef.current = busy;

  useEffect(() => {
    if (!open) return undefined;
    setReason('bug'); setNote(''); setShot(null); setError(''); setSent(false);
    const previous = document.activeElement;
    window.setTimeout(() => firstField.current?.focus(), 0);
    const onKey = event => {
      if (event.key === 'Escape' && !busyRef.current) closeRef.current?.();
      if (event.key === 'Tab') {
        const controls = [...document.querySelectorAll('.pw-problem-dialog :is(button, select, textarea, input):not(:disabled)')];
        if (!controls.length) return;
        const first = controls[0]; const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [open]);
  useEffect(() => { if (sent) doneButton.current?.focus(); }, [sent]);

  if (!open) return null;
  const tooShort = note.trim().length < 10;

  async function submit(event) {
    event.preventDefault();
    if (tooShort || busy) return;
    setBusy(true); setError('');
    try {
      const body = new FormData();
      body.append('reason', reason); body.append('note', note.trim()); body.append('page', page);
      if (shot) {
        const small = await imageCompression(shot, { maxSizeMB: 0.7, maxWidthOrHeight: 1600, useWebWorker: true }).catch(() => shot);
        body.append('screenshot', small, small.name || 'screenshot.jpg');
      }
      await api.post('/reports/system', body, { headers: { 'Content-Type': 'multipart/form-data' } });
      setSent(true); onSent?.();
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Your report could not be sent. Check your connection and try again.');
    } finally { setBusy(false); }
  }

  return <div className="overlay pw-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="dialog pw-problem-dialog" role="dialog" aria-modal="true" aria-labelledby="pw-problem-title" aria-describedby="pw-problem-intro">
      {sent ? <div className="pw-problem-sent" role="status">
        <span className="pw-problem-check" aria-hidden="true">✓</span>
        <h2 id="pw-problem-title">Report sent</h2>
        <p id="pw-problem-intro">{THANKS}</p>
        <p className="form-note">You’ll find the team’s answer under Store › Account standing, and we’ll notify you.</p>
        <button ref={doneButton} type="button" className="primary-button" onClick={onClose}>Done</button>
      </div> : <form onSubmit={submit} noValidate>
        <h2 id="pw-problem-title">Report a problem</h2>
        <p id="pw-problem-intro" className="pw-problem-intro">Tell the SalbarKain team what isn’t working. This goes to the admin team, not to buyers.</p>
        <label className="field-label">What is it about?<select ref={firstField} className="field-select field-input" value={reason} onChange={event => setReason(event.target.value)}>{REASONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="field-label">What happened?<textarea className="field-input" rows={5} maxLength={600} required aria-describedby="pw-problem-count" value={note} onChange={event => setNote(event.target.value)} placeholder="What were you doing, and what did you see? For example: the scanner showed a black screen after I tapped Start camera." /><small id="pw-problem-count" className="form-note">{tooShort ? `At least 10 characters (${note.trim().length}/10)` : `${note.trim().length}/600`}</small></label>
        <label className="field-label"><span>Screenshot <span className="pw-optional">(optional)</span></span><input className="field-input" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setShot(event.target.files?.[0] || null)} /><small className="form-note">JPG, PNG or WebP, up to 5 MB.</small></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="pw-problem-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="primary-button" disabled={busy || tooShort}>{busy ? 'Sending…' : 'Send report'}</button></div>
      </form>}
    </section>
  </div>;
}
