import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../utils/api.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { Link } from 'react-router-dom';
import { chatLink } from '../utils/inbox.js';
import Pager, { usePaged } from './Pager.jsx';

const money = value => `₱${Number(value || 0).toFixed(2)}`;
const when = value => (value ? new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

const FILTERS = [
  { id: 'check', label: 'To check', match: p => p.status === 'pending' && p.paymentStatus === 'proof_submitted' },
  { id: 'confirmed', label: 'Confirmed', match: p => p.paymentStatus === 'payment_confirmed' && !p.cancelledAfterPayment },
  { id: 'rejected', label: 'Not received', match: p => p.paymentStatus === 'proof_rejected' && !p.cancelledAfterPayment },
  { id: 'refund', label: 'Cancelled or missed after payment', match: p => p.cancelledAfterPayment },
];

export function paymentStatusLabel(payment) {
  if (payment.cancelledAfterPayment) return { text: payment.status === 'expired' ? 'Missed pickup after paying' : 'Cancelled after paying', tone: 'refund' };
  if (payment.status === 'completed') return { text: 'Picked up', tone: 'done' };
  if (payment.paymentStatus === 'payment_confirmed') return { text: 'Payment confirmed', tone: 'ok' };
  if (payment.paymentStatus === 'proof_rejected') return { text: 'Marked not received', tone: 'warn' };
  return { text: 'Receipt to check', tone: 'check' };
}

// Full-size receipt with the decision buttons. Used by the Payments tab and the pickup list.
export function ReceiptViewer({ payment, onClose, onReviewed }) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const receipt = safeImageUrl(payment.paymentProofUrl);
  const reviewable = payment.status === 'pending' && ['proof_submitted', 'proof_rejected', 'payment_confirmed'].includes(payment.paymentStatus);

  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  async function review(decision) {
    if (decision === 'reject' && note.trim().length < 3) { setError('Tell the buyer what is wrong, e.g. “No GCash payment from this name.”'); return; }
    setBusy(decision); setError('');
    try {
      const { data } = await api.patch(`/claims/merchant-payments/${encodeURIComponent(payment.id)}/review`, { decision, ...(decision === 'reject' ? { note: note.trim() } : {}) });
      onReviewed?.(data.data.payment);
      onClose();
    } catch (err) { setError(err.response?.data?.message || 'The payment could not be updated. Try again.'); }
    finally { setBusy(''); }
  }

  const status = paymentStatusLabel(payment);
  return <div className="overlay receipt-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="dialog receipt-dialog" role="dialog" aria-modal="true" aria-labelledby="receipt-title">
      <button type="button" className="close-button" aria-label="Close receipt" disabled={Boolean(busy)} onClick={onClose}>×</button>
      <p className="eyebrow">Online payment</p>
      <h2 id="receipt-title">{payment.buyerName} · {money(payment.total)}</h2>
      <p className="receipt-meta">{payment.quantity} × {payment.itemName}{payment.paymentReference ? ` · Ref ${payment.paymentReference}` : ''}{payment.paymentSubmittedAt ? ` · Sent ${when(payment.paymentSubmittedAt)}` : ''}</p>
      <span className={`payment-pill is-${status.tone}`}>{status.text}</span>
      <div className="receipt-image">{receipt ? <a href={receipt} target="_blank" rel="noreferrer"><img src={receipt} alt={`Payment receipt from ${payment.buyerName}`} /></a> : <p>No receipt image.</p>}</div>
      <p className="receipt-help">Open your {`GCash / Maya / bank`} app and check that {money(payment.total)} arrived{payment.paymentReference ? ` with reference ${payment.paymentReference}` : ''} before you confirm.</p>
      {payment.paymentStatus === 'proof_rejected' && payment.paymentReviewNote && <p className="receipt-note">Your note to the buyer: “{payment.paymentReviewNote}”</p>}
      {payment.cancelledAfterPayment && <p className="receipt-refund">The buyer {payment.status === 'expired' ? 'missed the pickup' : 'cancelled'} after paying. SalbarKain does not refund; if they ask you for a refund, it is your decision.</p>}
      {reviewable && (rejecting
        ? <div className="receipt-reject">
          <label className="field-label">Note to the buyer<input className="field-input" type="text" maxLength="200" autoFocus value={note} onChange={event => setNote(event.target.value)} placeholder="e.g. No GCash payment from this name" /></label>
          <div className="receipt-actions"><button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={() => { setRejecting(false); setError(''); }}>Back</button><button type="button" className="receipt-reject-button" disabled={Boolean(busy)} onClick={() => void review('reject')}>{busy === 'reject' ? 'Saving…' : 'Mark as not received'}</button></div>
        </div>
        : <div className="receipt-actions">
          {payment.paymentStatus !== 'proof_rejected' && <button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={() => setRejecting(true)}>Not received</button>}
          {payment.paymentStatus !== 'payment_confirmed' && <button type="button" className="primary-button" disabled={Boolean(busy)} onClick={() => void review('confirm')}>{busy === 'confirm' ? 'Confirming…' : 'Payment received'}</button>}
        </div>)}
      {error && <p className="form-error" role="alert">{error}</p>}
      {payment.canMessage && <Link className="receipt-message-link" to={chatLink(payment.id)} onClick={() => onClose()}>Message {payment.buyerName}</Link>}
    </section>
  </div>;
}

// The store's Payments tab: online payments from the last 14 days.
export default function MerchantPaymentsPanel({ onChanged, refreshKey = 0 }) {
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('check');
  const [open, setOpen] = useState(null);

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) { setLoading(true); setError(''); }
    try {
      const { data } = await api.get('/claims/merchant-payments');
      setPayments(Array.isArray(data?.data?.payments) ? data.data.payments : []);
      setError('');
    } catch (err) { if (!quiet) setError(err.response?.data?.message || 'Payments could not load. Try again.'); }
    finally { if (!quiet) setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Pull-to-refresh on the workspace.
  useEffect(() => { if (refreshKey) void load({ quiet: true }); }, [refreshKey, load]);
  // New receipts arrive while the tab is open.
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load({ quiet: true }); }, 20_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const counts = useMemo(() => Object.fromEntries(FILTERS.map(f => [f.id, payments.filter(f.match).length])), [payments]);
  const shown = useMemo(() => payments.filter(FILTERS.find(f => f.id === filter).match), [payments, filter]);
  const paged = usePaged(shown, 8);
  const toCheckTotal = useMemo(() => payments.filter(FILTERS[0].match).reduce((sum, item) => sum + (Number(item.total) || 0), 0), [payments]);

  function reviewed(updated) {
    setPayments(current => current.map(item => (item.id === updated.id ? updated : item)));
    onChanged?.();
  }

  return <section className="panel merchant-payments" aria-labelledby="merchant-payments-title">
    <div className="merchant-payments-head">
      <div><p className="eyebrow">Online payments</p><h2 id="merchant-payments-title">Payments</h2><p className="panel-subtitle">Check each receipt against your GCash, Maya or bank app. Confirm it, or mark it not received so the buyer can fix it. Records stay here for 14 days.</p></div>
    </div>
    {counts.check > 0 && <p className="merchant-payments-due" role="status"><strong>{counts.check} {counts.check === 1 ? 'receipt' : 'receipts'} to check</strong><span>{money(toCheckTotal)} waiting for your confirmation</span></p>}
    <p className="merchant-payments-policy"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M12 8v5M12 16.5v.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg><span><strong>SalbarKain does not process refunds.</strong> Buyers are told online payments are not refundable through the app. If a buyer asks you for a refund, use the receipts below to decide at your counter.</span></p>
    <div className="payment-filters" role="tablist" aria-label="Filter payments">
      {FILTERS.map(f => <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={filter === f.id ? 'active' : ''} onClick={() => setFilter(f.id)}>{f.label}<span>{counts[f.id]}</span></button>)}
    </div>
    {loading ? <p className="loading-line">Loading payments…</p>
      : error ? <div role="alert"><p className="form-error">{error}</p><button type="button" className="secondary-button mt-3" onClick={() => void load()}>Try again</button></div>
      : !shown.length ? <p className="merchant-payments-empty">{filter === 'check' ? 'No receipts waiting. New ones appear here as buyers upload them.' : 'Nothing here yet.'}</p>
      : <><ul className="payment-list">
        {paged.rows.map(payment => {
          const status = paymentStatusLabel(payment);
          const receipt = safeImageUrl(payment.paymentProofUrl);
          return <li key={payment.id}>
            <button type="button" className="payment-row" onClick={() => setOpen(payment)} aria-label={`Open receipt from ${payment.buyerName}, ${money(payment.total)}`}>
              <span className="payment-thumb">{receipt ? <img src={receipt} alt="" /> : '—'}</span>
              <span className="payment-main"><strong>{payment.buyerName} · {money(payment.total)}</strong><small>{payment.quantity} × {payment.itemName}{payment.paymentReference ? ` · Ref ${payment.paymentReference}` : ''}</small><small>{when(payment.paymentSubmittedAt || payment.createdAt)}</small></span>
              <span className={`payment-pill is-${status.tone}`}>{status.text}</span>
            </button>
          </li>;
        })}
      </ul><Pager paged={paged} label="Payment pages" noun="payments" /></>}
    {open && <ReceiptViewer payment={open} onClose={() => setOpen(null)} onReviewed={reviewed} />}
  </section>;
}
