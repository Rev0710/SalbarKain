import { useCallback, useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { formatTimeLeft } from '../utils/time.js';
import { api } from '../utils/api.js';
import { getDeviceToken } from '../utils/identity.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { useNavigate } from 'react-router-dom';
import { chatLink } from '../utils/inbox.js';
import PassMap from './PassMap.jsx';

const ACTIVE_PASS_KEY = 'salbarkain_active_claim';
const LEGACY_PASS_KEY = 'salbarkain:pickupPass';
const TERMINAL_STATUSES = new Set(['completed', 'recalled', 'expired', 'cancelled']);

function rankFor(rescues) {
  return rescues >= 50 ? 'Master Salbar Champion' : rescues >= 10 ? 'Eco-Warrior' : rescues >= 1 ? 'Rookie Food Saver' : 'New Food Saver';
}

// Step 1 for online payment: the store's own QR and account, and the amount.
// 11-digit PH numbers read better in groups: 0962 705 0824.
function groupNumber(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return /^09\d{9}$/.test(digits) ? `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}` : String(value || '');
}

function OnlinePayment({ payment, amount, storeName }) {
  const qr = safeImageUrl(payment.qrUrl);
  const [copied, setCopied] = useState(false);
  const total = `₱${amount.toFixed(2)}`;
  async function copyNumber() {
    try { await navigator.clipboard.writeText(String(payment.accountNumber).replace(/\s/g, '')); setCopied(true); window.setTimeout(() => setCopied(false), 1800); } catch { setCopied(false); }
  }
  return <section className="pay-card" aria-labelledby="pass-payment-title">
    <header className="pay-card-head">
      <span className="pay-step" aria-hidden="true">1</span>
      <div className="pay-card-heading"><p className="pay-card-kicker">Step 1 of 2</p><h3 id="pass-payment-title">Pay {storeName}</h3></div>
      <p className="pay-amount"><span>Amount</span><strong>{total}</strong></p>
    </header>
    <div className="pay-card-body">
      {qr && <a className="pay-qr" href={qr} target="_blank" rel="noreferrer" aria-label={`Open ${storeName}'s ${payment.provider} QR code full size`}>
        <img src={qr} alt={`${storeName} ${payment.provider} payment QR code`} />
        <span>Tap to enlarge</span>
      </a>}
      <dl className="pay-details">
        <div><dt>Pay with</dt><dd>{payment.provider}</dd></div>
        <div><dt>Account name</dt><dd>{payment.accountName}</dd></div>
        {payment.accountNumber && <div><dt>Number</dt><dd className="pay-number"><span>{groupNumber(payment.accountNumber)}</span><button type="button" className="pay-copy" onClick={copyNumber} aria-live="polite">{copied ? 'Copied' : 'Copy'}</button></dd></div>}
      </dl>
    </div>
    <ol className="pay-howto">
      <li><span>Open {payment.provider} and scan the QR, or tap it to save the image.</span></li>
      <li><span>Send exactly <strong>{total}</strong> to {payment.accountName}.</span></li>
      <li><span>Screenshot the receipt for step 2.</span></li>
    </ol>
    <p className="pay-refund" role="note"><strong>No refunds through SalbarKain.</strong> Cancelling or missing the pickup after paying won’t refund you. Any refund is up to the store.</p>
  </section>;
}

const PROOF_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// Shrink a receipt screenshot before upload so it goes through on slow mobile data.
async function shrinkReceipt(file) {
  try {
    const { default: imageCompression } = await import('browser-image-compression');
    const smaller = await imageCompression(file, { maxSizeMB: 0.8, maxWidthOrHeight: 1600, useWebWorker: true });
    return new File([smaller], file.name.replace(/\.[^.]+$/, '') + (smaller.type === 'image/png' ? '.png' : smaller.type === 'image/webp' ? '.webp' : '.jpg'), { type: smaller.type || file.type });
  } catch { return file; }
}

// Step 2: upload the receipt. That unlocks the pickup QR and code.
function PaymentProofForm({ qrToken, canPayAtStore, onSettled }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!file) { setPreview(''); return undefined; }
    const url = URL.createObjectURL(file); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function choose(event) {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (!chosen) return;
    if (!PROOF_TYPES.includes(chosen.type)) { setError('Choose a screenshot or photo (JPG, PNG or WebP) of your payment receipt.'); return; }
    if (chosen.size > 15 * 1024 * 1024) { setError('That image is too large. Take a screenshot of the receipt instead.'); return; }
    setError(''); setFile(chosen);
  }
  async function submit(event) {
    event.preventDefault();
    if (!file) { setError('Attach a screenshot of your payment receipt first.'); return; }
    setBusy('upload'); setError('');
    try {
      const body = new FormData();
      body.append('deviceToken', getDeviceToken());
      body.append('reference', reference.trim());
      body.append('proof', await shrinkReceipt(file));
      const { data } = await api.post(`/claims/${encodeURIComponent(qrToken)}/payment-proof`, body, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60000 });
      onSettled(data.data);
    } catch (err) {
      setError(err.response?.data?.message || (navigator.onLine ? 'The receipt could not be uploaded. Try again.' : 'You are offline. Reconnect, then upload the receipt.'));
      if (['PAYMENT_WINDOW_ENDED', 'CLAIM_NOT_PENDING'].includes(err.response?.data?.code)) onSettled({ status: 'expired' });
    } finally { setBusy(''); }
  }
  async function payAtStore() {
    setBusy('store'); setError('');
    try {
      const { data } = await api.patch(`/claims/${encodeURIComponent(qrToken)}/pay-at-store`, { deviceToken: getDeviceToken() });
      onSettled(data.data);
    } catch (err) { setError(err.response?.data?.message || 'Could not switch to paying at the store. Try again.'); }
    finally { setBusy(''); }
  }

  return <form className="pass-proof" onSubmit={submit} aria-labelledby="pass-proof-title">
    <header className="pay-card-head">
      <span className="pay-step" aria-hidden="true">2</span>
      <div className="pay-card-heading"><p className="pay-card-kicker">Step 2 of 2</p><h3 id="pass-proof-title">Upload your receipt</h3></div>
    </header>
    <p className="pass-proof-intro">Your pickup QR and code appear as soon as the receipt is uploaded.</p>
    <label className={`pass-proof-drop${preview ? ' has-file' : ''}`}>
      {preview ? <img src={preview} alt="Your payment receipt" /> : <span>Choose receipt screenshot</span>}
      <input className="sr-only" type="file" accept={PROOF_TYPES.join(',')} onChange={choose} disabled={Boolean(busy)} />
    </label>
    {preview && <p className="pass-proof-hint">Tap the image to choose a different one.</p>}
    <label className="pass-proof-reference"><span className="pass-proof-label">Reference number <em>Optional</em></span><input className="field-input" type="text" inputMode="numeric" maxLength="40" value={reference} onChange={event => setReference(event.target.value.replace(/[^A-Za-z0-9 -]/g, ''))} placeholder="e.g. 1029 384 756" /></label>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button type="submit" className="primary-button w-full" disabled={Boolean(busy) || !file}>{busy === 'upload' ? 'Uploading receipt…' : 'Upload receipt & get pickup code'}</button>
    {canPayAtStore && <button type="button" className="secondary-button w-full" disabled={Boolean(busy)} onClick={payAtStore}>{busy === 'store' ? 'Switching…' : 'Pay at the store instead'}</button>}
  </form>;
}

export default function QrPassModal({ pass, onClose, onStatusChange, onPassChange, canMessage = false, initialAction = '' }) {
  const navigate = useNavigate();
  // Online payment progress: 'awaiting_proof' hides the pickup QR and code until
  // the receipt is uploaded; the deadline is the payment window until then.
  const [payment, setPayment] = useState(() => ({ method: pass.paymentMethod || 'store', status: pass.paymentStatus || 'not_required', deadline: pass.pickupDeadline, reference: pass.paymentReference || '', note: pass.paymentReviewNote || '' }));
  const [time, setTime] = useState(() => formatTimeLeft(pass.pickupDeadline));
  const [claimStatus, setClaimStatus] = useState(pass.status || 'pending');
  // The pickup QR stays hidden while a receipt is needed: before the first one,
  // or after the store marked the payment "not received".
  const paymentRejected = payment.status === 'proof_rejected';
  const awaitingProof = payment.status === 'awaiting_proof' || paymentRejected;
  const paidOnline = ['proof_submitted', 'payment_confirmed', 'proof_rejected'].includes(payment.status);
  const paymentRef = useRef(payment);
  paymentRef.current = payment;
  const [impact, setImpact] = useState(() => { try { return JSON.parse(localStorage.getItem('salbarkain:myImpact') || 'null'); } catch { return null; } });
  const [celebrationRank, setCelebrationRank] = useState('Rookie Food Saver');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [rating, setRating] = useState(0);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [reviewSubmitted, setReviewSubmitted] = useState(false);
  const handledTerminal = useRef(false);
  // Running late: "On my way", "Need more time" (15 min, once) and "Can't make it".
  const [extension, setExtension] = useState(() => pass.extension || null);
  const [lateBusy, setLateBusy] = useState('');
  const [lateMessage, setLateMessage] = useState('');
  const [lateError, setLateError] = useState('');
  const [batchId, setBatchId] = useState(() => String(pass.batchId || pass.batch?._id || ''));
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  const terminal = TERMINAL_STATUSES.has(claimStatus);

  const refreshImpact = useCallback(async () => {
    let guest = {};
    try { guest = JSON.parse(localStorage.getItem('salbarkain_guest') || '{}'); } catch { guest = {}; }
    const phone = guest.phone || localStorage.getItem('salbarkain:buyerPhone');
    if (!phone || !navigator.onLine) return null;
    try {
      const { data } = await api.get('/claims/my-impact', { params: { phone, deviceToken: guest.deviceToken || getDeviceToken() } });
      const nextImpact = data?.data || null;
      if (nextImpact) {
        setImpact(nextImpact);
        localStorage.setItem('salbarkain:myImpact', JSON.stringify(nextImpact));
        setCelebrationRank(nextImpact.tier || rankFor(Number(nextImpact.rescues) || 0));
      }
      return nextImpact;
    } catch { return null; }
  }, []);

  useEffect(() => {
    if (claimStatus !== 'pending') return undefined;
    setTime(formatTimeLeft(payment.deadline));
    const timer = window.setInterval(() => setTime(formatTimeLeft(payment.deadline)), 1000);
    return () => window.clearInterval(timer);
  }, [claimStatus, payment.deadline]);

  useEffect(() => {
    if (claimStatus !== 'pending' || !pass.qrToken) return undefined;
    let alive = true;
    async function pollStatus() {
      try {
        const { data } = await api.get(`/claims/${encodeURIComponent(pass.qrToken)}/status`);
        const status = data?.data?.status;
        if (alive && typeof status === 'string' && status !== claimStatus) setClaimStatus(status);
        // Keep the payment step in sync (e.g. proof sent from another tab, or the window ran out).
        const paymentStatus = data?.data?.paymentStatus;
        if (alive && paymentStatus && status === 'pending') updatePayment({ status: paymentStatus, note: data.data.paymentReviewNote || '', ...(data.data.pickupDeadline ? { deadline: data.data.pickupDeadline } : {}) });
        if (alive && data?.data?.extension) setExtension(data.data.extension);
        if (alive && data?.data?.batchId) setBatchId(data.data.batchId);
      } catch { /* Keep the pass visible if the network is temporarily unavailable. */ }
    }
    void pollStatus();
    const timer = window.setInterval(pollStatus, 3000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [claimStatus, pass.qrToken]);

  useEffect(() => {
    if (!terminal || handledTerminal.current) return;
    handledTerminal.current = true;
    try {
      const storedPass = JSON.parse(localStorage.getItem(ACTIVE_PASS_KEY) || 'null');
      if (!storedPass?.qrToken || storedPass.qrToken === pass.qrToken) {
        localStorage.removeItem(ACTIVE_PASS_KEY);
        localStorage.removeItem(LEGACY_PASS_KEY);
      }
    } catch { /* Preserve a newer pass if local storage has an invalid value. */ }
    onStatusChangeRef.current?.({ status: claimStatus, qrToken: pass.qrToken });
    if (claimStatus === 'completed') {
      window.dispatchEvent(new Event('salbarkain:rescue-completed'));
      let previousRescues = Number(impact?.rescues) || 0;
      try {
        const cached = JSON.parse(localStorage.getItem('salbarkain:myImpact') || 'null');
        previousRescues = Number(cached?.rescues) || previousRescues;
      } catch { /* Use the in-memory impact total. */ }
      setCelebrationRank(rankFor(previousRescues + 1));
      void refreshImpact();
    }
  }, [claimStatus, impact?.rescues, refreshImpact, terminal]);

  useEffect(() => { void refreshImpact(); }, [refreshImpact]);

  const batch = pass.batch || {};
  const coords = pass.coordinates || batch.merchantId?.location?.coordinates;
  const directions = coords?.length === 2 ? `https://www.google.com/maps/dir/?api=1&destination=${coords[1]},${coords[0]}&travelmode=walking` : `https://www.openstreetmap.org/search?query=${encodeURIComponent(pass.storeAddress || batch.merchantId?.address || pass.storeName || 'Food partner')}`;
  const itemName = batch.isMagicBayong ? 'Surprise Magic Bayong' : batch.itemName || pass.itemName || 'Surplus batch';
  const quantity = Number(pass.quantity || pass.qty || 1);
  const storeName = batch.merchantId?.storeName || pass.storeName || 'Food partner';
  const totalPrice = Number(pass.totalPrice ?? (Number(pass.priceAtClaim || 0) * quantity));
  const displayToken = String(pass.qrToken || '').trim().toUpperCase();

  async function askMoreTime() {
    if (lateBusy) return;
    setLateBusy('extend'); setLateError(''); setLateMessage('');
    try {
      const { data } = await api.post(`/claims/${encodeURIComponent(pass.qrToken)}/extend`, { deviceToken: getDeviceToken() });
      if (data?.data?.pickupDeadline) updatePayment({ deadline: data.data.pickupDeadline });
      if (data?.data?.extension) setExtension(data.data.extension);
      setLateMessage(data?.message || 'You have 15 more minutes.');
    } catch (error) {
      setLateError(error.response?.data?.message || 'More time could not be added. Message the store instead.');
      if (error.response?.data?.code === 'ALREADY_EXTENDED') setExtension(current => ({ ...(current || {}), canExtend: false, buyerExtended: true }));
    } finally { setLateBusy(''); }
  }
  async function tellOnMyWay() {
    if (lateBusy) return;
    setLateBusy('onway'); setLateError(''); setLateMessage('');
    try {
      const { data } = await api.post(`/claims/${encodeURIComponent(pass.qrToken)}/on-my-way`, { deviceToken: getDeviceToken() });
      if (data?.data?.extension) setExtension(data.data.extension);
      setLateMessage(data?.message || 'The store knows you are on the way.');
    } catch (error) {
      setLateError(error.response?.data?.message || 'The store could not be told. Try again or message them.');
    } finally { setLateBusy(''); }
  }

  // Opened from a reminder's button: do what was tapped (cancelling still asks first).
  const startedAction = useRef(false);
  useEffect(() => {
    if (startedAction.current || !initialAction || claimStatus !== 'pending') return;
    startedAction.current = true;
    if (initialAction === 'extend') void askMoreTime();
    else if (initialAction === 'onway') void tellOnMyWay();
    else if (initialAction === 'cancel') setConfirmCancel(true);
  }, [initialAction, claimStatus]);

  async function copyPickupCode() {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(displayToken);
      else {
        const helper = document.createElement('textarea');
        helper.value = displayToken;
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.select();
        document.execCommand('copy');
        helper.remove();
      }
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch { setCopiedCode(false); }
  }

  function updatePayment(changes) {
    const current = paymentRef.current;
    const next = { ...current, ...changes };
    if (next.status === current.status && next.deadline === current.deadline && next.method === current.method && next.reference === current.reference && next.note === current.note) return;
    paymentRef.current = next;
    setPayment(next);
    // Save on the device so the pass reopens at the right step, even offline.
    const saved = { ...pass, paymentMethod: next.method, paymentStatus: next.status, pickupDeadline: next.deadline, paymentReference: next.reference, paymentReviewNote: next.note };
    try {
      const stored = JSON.parse(localStorage.getItem(ACTIVE_PASS_KEY) || 'null');
      if (stored?.qrToken === pass.qrToken) localStorage.setItem(ACTIVE_PASS_KEY, JSON.stringify({ ...stored, ...saved }));
    } catch { /* the in-memory pass still works */ }
    onPassChange?.(saved);
  }
  function paymentSettled(result) {
    if (result?.status && result.status !== 'pending') { setClaimStatus(result.status); return; }
    updatePayment({ method: result.paymentMethod || payment.method, status: result.paymentStatus || 'proof_submitted', deadline: result.pickupDeadline || payment.deadline, reference: result.paymentReference ?? payment.reference, note: '' });
  }

  async function cancelReservation() {
    setCancelBusy(true);
    setCancelError('');
    try {
      // After paying online the buyer confirmed the no-refund warning in the dialog.
      await api.patch(`/claims/${encodeURIComponent(pass.qrToken)}/cancel`, { deviceToken: getDeviceToken(), ...(paidOnline ? { acknowledgeNoRefund: true } : {}) });
      localStorage.removeItem(ACTIVE_PASS_KEY);
      localStorage.removeItem(LEGACY_PASS_KEY);
      onClose({ cancelled: true, status: 'cancelled' });
    } catch (error) {
      setCancelError(error.response?.data?.message || 'The pickup pass could not be cancelled. Reconnect and try again.');
      setConfirmCancel(false);
    } finally { setCancelBusy(false); }
  }

  async function submitReview(event) {
    event.preventDefault();
    if (!rating || reviewBusy) return;
    setReviewBusy(true); setReviewError('');
    try {
      await api.post(`/claims/${encodeURIComponent(pass.qrToken)}/review`, { rating, reviewComment, deviceToken: getDeviceToken() });
      setReviewSubmitted(true);
      window.setTimeout(() => onClose({ status: 'completed', reviewed: true }), 1100);
    } catch (error) {
      setReviewError(error.response?.data?.message || 'Your rating could not be saved. Please try again.');
    } finally { setReviewBusy(false); }
  }

  const isCompleted = claimStatus === 'completed';
  const terminalTitle = isCompleted ? 'Picked up. Enjoy!' : claimStatus === 'expired' ? 'Pickup pass expired' : claimStatus === 'recalled' ? 'Pickup pass recalled' : 'Reservation cancelled';
  const terminalCopy = isCompleted
    ? `You rescued ${quantity} ${quantity === 1 ? 'pack' : 'packs'} of ${itemName}!`
    : claimStatus === 'expired' ? 'This pickup window has ended and the food went back on sale. If there are packs left, you can reserve it again.'
      : claimStatus === 'recalled' ? 'This pickup pass is no longer valid. Please check the marketplace for updates.'
        : 'This reservation is no longer active. You can claim another batch when you are ready.';

  return <div className="overlay rs-overlay" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose(terminal ? { status: claimStatus } : undefined)}>
    <section className={`dialog w-full max-w-md text-center ${isCompleted ? 'pass-complete-dialog' : ''}`} role="dialog" aria-modal="true" aria-labelledby="pass-title">
      {terminal ? <>
        <div className={`pass-result-icon ${isCompleted ? 'success' : ''}`} aria-hidden="true">{isCompleted ? '✓' : claimStatus === 'expired' ? '⌛' : '•'}</div>
        <p className="eyebrow">{isCompleted ? 'Community rescue complete' : 'Pickup pass update'}</p>
        <h2 id="pass-title" className="pass-result-title">{terminalTitle}</h2>
        <p className="pass-result-copy">{terminalCopy}</p>
        {isCompleted && <>
          <div className="pass-impact pass-impact-complete"><strong>{celebrationRank || impact?.tier || 'Rookie Food Saver'}</strong><span>{Number(impact?.rescues || 0)} completed rescues · {Number(impact?.foodKg || 0).toFixed(1)} kg food saved</span></div>
          {reviewSubmitted ? <p className="review-thank-you" role="status">Thank you for rating! Your feedback helps the Iloilo food rescue community.</p> : <form className="pass-rating-form" onSubmit={submitReview}>
            <div><p className="pass-rating-prompt">How was the food and pickup?</p><div className="pass-rating-stars" role="group" aria-label="Rate this verified pickup">
              {[1, 2, 3, 4, 5].map(value => <button key={value} type="button" aria-label={`${value} star${value === 1 ? '' : 's'}`} aria-pressed={value <= rating} onClick={() => setRating(value)}>★</button>)}
            </div><p className="pass-rating-sentiment" aria-live="polite">{rating ? ['', 'Needs work', 'Fair', 'Good', 'Very good', 'Fresh & Great!'][rating] : 'Tap a star to rate'}</p></div>
            <label className="sr-only" htmlFor="pickup-review-comment">Optional review comment</label><textarea id="pickup-review-comment" maxLength={240} rows={3} value={reviewComment} onChange={event => setReviewComment(event.target.value)} placeholder="How was the food quality & counter pickup? (Optional)" />
            {reviewError && <p className="review-error" role="alert">{reviewError}</p>}
            <div className="pass-rating-actions"><button className="pass-rating-submit" type="submit" disabled={!rating || reviewBusy}>{reviewBusy ? 'Sending…' : 'Send rating'}</button><button className="pass-rating-skip" type="button" onClick={() => onClose({ status: claimStatus, completed: true })}>Skip</button></div>
          </form>}
        </>}
        {!isCompleted && claimStatus === 'expired' && batchId && <button type="button" className="primary-button mt-5 w-full" onClick={() => onClose({ status: claimStatus, reserveAgain: batchId })}>Reserve again</button>}
        {!isCompleted && <button type="button" className={`${claimStatus === 'expired' && batchId ? 'secondary-button mt-3' : 'primary-button mt-5'} w-full`} onClick={() => onClose({ status: claimStatus })}>Done</button>}
      </> : <>
        <button className="close-button" onClick={() => onClose()} aria-label="Close">×</button>
        <p className="eyebrow">{paymentRejected ? 'Payment not found by the store' : awaitingProof ? 'Pay online to confirm your reservation' : 'Your digital pickup pass'}</p>
        <h2 id="pass-title" className="mt-2 text-2xl font-semibold">{paymentRejected ? 'Send a new receipt or pay at the store' : awaitingProof ? 'Pay first, then get your pickup code' : 'Show this QR at pickup'}</h2>
        <p className="pass-countdown-label">{!awaitingProof || paymentRejected ? 'Time left to pick up' : 'Time left to pay and upload your receipt'}</p>
        <p className={`pass-countdown ${time === '00:00' ? 'expired' : ''}`} role="timer" aria-label={awaitingProof ? 'Time left to pay' : 'Time remaining'}>{time}</p>
        {awaitingProof ? <>
          {paymentRejected && <div className="pass-rejected" role="alert"><p><strong>{storeName} could not find your payment.</strong></p>{payment.note && <p>Store’s note: “{payment.note}”</p>}<p>Check that you paid the right account and amount, then upload the correct receipt, or pay at the store when you pick up.</p></div>}
          {pass.payment && <OnlinePayment payment={pass.payment} amount={totalPrice} storeName={storeName} />}
          <PaymentProofForm qrToken={pass.qrToken} canPayAtStore={pass.canPayAtStore !== false} onSettled={paymentSettled} />
          {!paymentRejected && <p className="pass-proof-footnote">If no receipt arrives before the timer ends, the reservation is released so others can buy the food.</p>}
        </> : <>
        <div className="pass-qr"><QRCodeSVG value={displayToken} size={190} level="M" includeMargin /></div>
        <div className="pickup-code-block"><span>Or read this code to the store</span><div><code>{displayToken}</code><button type="button" className="secondary-button compact" onClick={copyPickupCode}>{copiedCode ? 'Copied' : 'Copy code'}</button></div></div>
        <PassMap coordinates={coords} storeName={storeName} />
        <div className="rs-pass-store">
          <span className="rs-pass-avatar" aria-hidden="true">{String(storeName || 'S').trim().charAt(0).toUpperCase()}</span>
          <div className="rs-pass-store-text"><strong>{storeName}</strong><span>{quantity} × {itemName}</span></div>
          {canMessage && pass.id && <button type="button" className="rs-round-button" onClick={() => { onClose?.(); navigate(chatLink(pass.id)); }} aria-label={`Message ${storeName}`}><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3.5 4.5h13v9h-8l-4 3v-3h-1Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg></button>}
          {(pass.storeContactNumber || batch.merchantId?.contactNumber) && <a className="rs-round-button" href={`tel:${pass.storeContactNumber || batch.merchantId.contactNumber}`} aria-label={`Call ${storeName}`}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="M6.5 4h3l1.5 4-2 1.3a11 11 0 0 0 5.7 5.7L16 13l4 1.5v3a2 2 0 0 1-2.2 2A16 16 0 0 1 4.5 6.2 2 2 0 0 1 6.5 4z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg></a>}
        </div>
        <ul className="rs-pass-steps">
          <li><span className="rs-pass-step-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.8" /><path d="M12 8v4.5l3 1.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg></span><div><span>Pick up before</span><strong>{pass.pickupDeadline ? new Date(pass.pickupDeadline).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'the store’s cutoff'}</strong></div></li>
          {(pass.storeAddress || batch.merchantId?.address) && <li><span className="rs-pass-step-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /><circle cx="12" cy="10" r="2.3" stroke="currentColor" strokeWidth="1.8" /></svg></span><div><span>Pickup address</span><strong>{pass.storeAddress || batch.merchantId.address}</strong></div></li>}
        </ul>
        {(pass.pickupInstructions || batch.merchantId?.pickupInstructions) && <p className="pickup-instructions-note">Pickup instructions: {pass.pickupInstructions || batch.merchantId.pickupInstructions}</p>}
        </>}
        {!awaitingProof && (payment.method === 'online' && payment.status === 'proof_submitted'
          ? <p className="pass-paid-note" role="status"><span aria-hidden="true">✓</span> Payment receipt sent{payment.reference ? ` · Ref ${payment.reference}` : ''}. The store is checking it; you can pick up before the timer ends.</p>
          : !awaitingProof && payment.status === 'payment_confirmed'
          ? <p className="pass-paid-note is-confirmed" role="status"><span aria-hidden="true">✓</span> {storeName} confirmed your payment{payment.reference ? ` · Ref ${payment.reference}` : ''}. Show this QR at pickup.</p>
          : <p className="rs-pass-paynote">{totalPrice > 0 ? `Pay ₱${totalPrice.toFixed(2)} at the store counter when you pick up. ` : 'Free pickup. '}Pickup before the timer ends.</p>)}
        {!awaitingProof && paidOnline && <p className="no-refund-inline is-compact"><strong>Paid online, no refunds through SalbarKain.</strong> Pick up before the timer ends; a missed pickup is not refunded.</p>}
        {!awaitingProof && <div className="pass-late" role="group" aria-labelledby="pass-late-title">
          <p id="pass-late-title" className="pass-late-title">Running late?</p>
          <div className="pass-late-actions">
            <button type="button" className="pass-late-button" disabled={Boolean(lateBusy) || extension?.onMyWay} onClick={() => void tellOnMyWay()}>{lateBusy === 'onway' ? 'Telling the store…' : extension?.onMyWay ? 'Store knows you’re coming' : 'On my way'}</button>
            <button type="button" className="pass-late-button is-primary" disabled={Boolean(lateBusy) || extension?.canExtend === false} onClick={() => void askMoreTime()}>{lateBusy === 'extend' ? 'Adding time…' : extension?.buyerExtended ? 'Extra time used' : 'Need more time (+15 min)'}</button>
            <button type="button" className="pass-late-button is-danger" disabled={Boolean(lateBusy) || cancelBusy} onClick={() => { setCancelError(''); setConfirmCancel(true); }}>Can’t make it</button>
          </div>
          {lateMessage && <p className="pass-late-note" role="status">{lateMessage}</p>}
          {lateError && <p className="pass-late-note is-error" role="alert">{lateError}</p>}
          {!lateMessage && !lateError && <p className="pass-late-hint">{extension?.buyerExtended ? 'Need even more time? Message the store; they can give you extra minutes.' : 'You can add 15 minutes once. Can’t make it puts the food back on sale for someone else.'}</p>}
        </div>}
        {impact && <div className="pass-impact"><strong>{impact.tier || 'New Food Saver'}</strong><span>{Number(impact.rescues || 0)} completed rescues · ₱{Number(impact.moneySaved || 0).toFixed(2)} saved · {Number(impact.co2eKg || 0).toFixed(2)} kg CO₂e diverted</span></div>}
        <p className="offline-pass-note">Saved on this device and available offline.</p>
        <a className="primary-button mt-5 w-full" href={directions} target="_blank" rel="noreferrer">Open walking directions</a>
        {cancelError && <p className="form-error mt-3" role="alert">{cancelError}</p>}
        {confirmCancel ? <div className={`cancel-pass-confirm${paidOnline ? ' is-paid' : ''}`} role="group" aria-label="Confirm pickup cancellation">{paidOnline
          ? <><p className="no-refund-warning"><strong>You already paid online. Cancelling will NOT refund your payment through SalbarKain.</strong></p><p>The food goes back on sale and this pass stops working. If you want a refund, you must ask {storeName} directly{(pass.storeContactNumber || batch.merchantId?.contactNumber) ? ` (${pass.storeContactNumber || batch.merchantId?.contactNumber})` : ''}; it is up to the store.</p></>
          : <p>Cancel this reservation? The portions will return to the marketplace and this QR pass will stop working.</p>}<div><button type="button" className="secondary-button" disabled={cancelBusy} onClick={() => setConfirmCancel(false)}>Keep pass</button><button type="button" className="cancel-pass-button" disabled={cancelBusy} onClick={cancelReservation}>{cancelBusy ? 'Cancelling…' : paidOnline ? 'Cancel without refund' : 'Yes, cancel reservation'}</button></div></div> : <button type="button" className="cancel-pass-button mt-3 w-full" disabled={time === '00:00' || cancelBusy} onClick={() => setConfirmCancel(true)}>Cancel pickup reservation</button>}
        {time === '00:00' && <p className="mt-2 text-xs text-muted" role="status">Checking whether this pickup pass has expired…</p>}
      </>}
    </section>
  </div>;
}
