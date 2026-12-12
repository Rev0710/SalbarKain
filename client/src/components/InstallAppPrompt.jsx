import { useEffect, useRef, useState } from 'react';
import { useInstallPrompt } from '../utils/installPrompt.js';
import './InstallAppPrompt.css';

// A pop-up that offers to install SalbarKain as an app.
// - Chrome, Edge, Samsung Internet (Android and desktop): one tap opens the
//   browser's own install dialog, which finishes the installation.
// - iPhone and iPad: Safari has no install button for websites, so the pop-up
//   shows the two taps that add it to the Home Screen.
// It waits a moment after the app opens, never shows once installed, and stays
// away for a week after "Not now".

const DISMISS_KEY = 'salbarkain:installPromptDismissedAt';
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;
const SHOW_DELAY_MS = 2500;

function recentlyDismissed() {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < SNOOZE_MS;
  } catch { return false; }
}

function rememberDismissal() {
  try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* private mode: ask again next visit */ }
}

function ShareIcon() {
  return <svg className="iap-inline-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 15V3" /><path d="m7 8 5-5 5 5" /><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
  </svg>;
}

function PlusSquareIcon() {
  return <svg className="iap-inline-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="4" /><path d="M12 8v8" /><path d="M8 12h8" />
  </svg>;
}

function CloseIcon() {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>;
}

export default function InstallAppPrompt({ disabled = false }) {
  const { state, install } = useInstallPrompt();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const primaryRef = useRef(null);
  const offerable = state === 'prompt' || state === 'ios';

  useEffect(() => {
    if (disabled || !offerable || recentlyDismissed()) { setOpen(false); return undefined; }
    const timer = window.setTimeout(() => setOpen(true), SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [disabled, offerable]);

  useEffect(() => {
    if (!open) return undefined;
    primaryRef.current?.focus({ preventScroll: true });
    const onKey = (event) => { if (event.key === 'Escape') dismiss(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  function dismiss() {
    rememberDismissal();
    setOpen(false);
  }

  async function handleInstall() {
    setBusy(true);
    const outcome = await install();
    setBusy(false);
    // Accepted: the browser installs it and the app opens in its own window.
    // Dismissed in the browser's dialog: treat it like "Not now".
    if (outcome !== 'accepted') rememberDismissal();
    setOpen(false);
  }

  if (!open || !offerable) return null;
  const ios = state === 'ios';

  return <div className="iap-layer" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && dismiss()}>
    <section className="iap-card" role="dialog" aria-labelledby="iap-title" aria-describedby="iap-text">
      <span className="iap-grab" aria-hidden="true" />
      <button type="button" className="iap-close" onClick={dismiss} aria-label="Close"><CloseIcon /></button>
      <div className="iap-head">
        <img className="iap-icon" src="/icons/icon-192.png" alt="" width="56" height="56" />
        <div>
          <h2 id="iap-title">Install SalbarKain</h2>
          <p className="iap-sub">Free · No app store needed</p>
        </div>
      </div>
      <p id="iap-text" className="iap-text">Get alerts when food is posted near you, and open your pickup pass faster, even with a weak signal.</p>
      {ios ? <>
        <ol className="iap-steps">
          <li><span className="iap-step-num">1</span><span>Tap <strong>Share</strong> <ShareIcon /> at the bottom of Safari.</span></li>
          <li><span className="iap-step-num">2</span><span>Choose <strong>Add to Home Screen</strong> <PlusSquareIcon />.</span></li>
        </ol>
        <div className="iap-actions is-single">
          <button ref={primaryRef} type="button" className="iap-primary" onClick={dismiss}>Got it</button>
        </div>
      </> : <div className="iap-actions">
        <button type="button" className="iap-secondary" onClick={dismiss}>Not now</button>
        <button ref={primaryRef} type="button" className="iap-primary" onClick={handleInstall} disabled={busy}>{busy ? 'Opening…' : 'Install app'}</button>
      </div>}
    </section>
  </div>;
}
