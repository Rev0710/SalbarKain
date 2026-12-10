import { useEffect, useRef, useState } from 'react';
import imageCompression from 'browser-image-compression';

const REPORT_TYPES = [
  {
    value: 'spoilage',
    title: 'Spoiled / Expired / Unsafe Food',
    description: 'The food smells off, is past its safe time, or has an allergen problem.',
  },
  {
    value: 'general',
    title: 'Misleading Listing / Store Closed',
    description: 'The price or quantity is wrong, or the store was closed during pickup time.',
  },
];

export default function ReportModal({ isOpen, batch, isLoading = false, error = '', onSubmit, onCancel }) {
  const [type, setType] = useState('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState(null);
  const [compressing, setCompressing] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const firstOptionRef = useRef(null);
  const cancelRef = useRef(onCancel);
  const loadingRef = useRef(isLoading);
  cancelRef.current = onCancel;
  loadingRef.current = isLoading;
  useEffect(() => {
    if (isOpen) { setType(''); setNote(''); setPhoto(null); setPhotoError(''); }
  }, [isOpen, batch?._id]);
  useEffect(() => {
    if (!isOpen) return undefined;
    firstOptionRef.current?.focus();
    const onKeyDown = event => {
      if (event.key === 'Escape' && !loadingRef.current) cancelRef.current?.();
      if (event.key === 'Tab') {
        const controls = Array.from(document.querySelectorAll('.report-modal button:not(:disabled), .report-modal textarea, .report-modal input:not(:disabled)'));
        if (!controls.length) return;
        const first = controls[0]; const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);
  if (!isOpen || !batch) return null;

  const storeName = batch.merchantId?.storeName || batch.storeName || 'Local food partner';
  async function submitReport() {
    if (!type || isLoading || compressing) return;
    let photoProof = null;
    if (photo) {
      try {
        setCompressing(true);
        photoProof = await imageCompression(photo, { maxSizeMB: 0.7, maxWidthOrHeight: 1280, useWebWorker: true });
      } catch { setPhotoError('That photo could not be prepared. Try another image or submit without it.'); return; }
      finally { setCompressing(false); }
    }
    onSubmit?.({ type, note: note.trim(), photoProof });
  }
  return <div className="overlay report-modal-overlay" role="presentation" onMouseDown={event => event.target === event.currentTarget && !isLoading && onCancel?.()}>
    <section className="dialog report-modal" role="dialog" aria-modal="true" aria-labelledby="report-modal-title" aria-describedby="report-modal-subtitle">
      <p className="eyebrow">Community food safety</p>
      <h2 id="report-modal-title">Report Food Listing</h2>
      <p id="report-modal-subtitle" className="report-modal-subtitle">{batch.itemName || 'Surplus listing'} · {storeName}</p>
      <fieldset className="report-type-options">
        <legend className="sr-only">Choose a report reason</legend>
        {REPORT_TYPES.map((option, index) => <button ref={index === 0 ? firstOptionRef : null} key={option.value} type="button" className={`report-type-card ${type === option.value ? `selected-${option.value}` : ''}`} aria-pressed={type === option.value} onClick={() => setType(option.value)}>
          <span className="report-type-radio" aria-hidden="true">{type === option.value ? '✓' : ''}</span>
          <span><strong>{option.title}</strong><small>{option.description}</small></span>
        </button>)}
      </fieldset>
      <label className="field-label report-note-label">Optional note<textarea className="field-input" value={note} onChange={event => setNote(event.target.value)} maxLength={140} rows={3} placeholder="Add brief details for the review team (optional)" /><small>{note.length}/140 characters</small></label>
      <label className="field-label">Attach Photo Proof (optional)<input className="field-input" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { setPhoto(event.target.files?.[0] || null); setPhotoError(''); }} /><small>JPG, PNG or WebP · up to 5 MB</small></label>
      {photo && <p className="form-note">Selected: {photo.name}</p>}{photoError && <p className="form-error" role="alert">{photoError}</p>}
      <p className="form-note report-modal-review-note">The SalbarKain team checks every report before any action is taken.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="report-modal-actions">
        <button type="button" className="secondary-button" onClick={onCancel} disabled={isLoading}>Cancel</button>
        <button type="button" className="report-submit-button" disabled={!type || isLoading || compressing} onClick={() => void submitReport()}>{compressing ? 'Preparing photo…' : isLoading ? 'Sending report…' : 'Submit Report'}</button>
      </div>
    </section>
  </div>;
}

// Shown after the report form closes: the reporter hears straight away that the
// team has it. Also shown if they try to report the same listing again.
export const REPORT_THANKS = 'Thank you for reporting. We will review your report as soon as possible. Sorry for the inconvenience.';
export function ReportThanks({ open, itemName = '', alreadyReported = false, listingHidden = false, onClose }) {
  const doneRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    doneRef.current?.focus();
    const onKeyDown = event => { if (event.key === 'Escape' || event.key === 'Tab') { if (event.key === 'Escape') closeRef.current?.(); else { event.preventDefault(); doneRef.current?.focus(); } } };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);
  if (!open) return null;
  return <div className="overlay confirm-modal-overlay" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose?.()}>
    <section className="dialog confirm-modal report-thanks" role="alertdialog" aria-modal="true" aria-labelledby="report-thanks-title" aria-describedby="report-thanks-text">
      <span className="confirm-modal-mark" aria-hidden="true">✓</span>
      <h2 id="report-thanks-title">{alreadyReported ? 'You already reported this listing' : 'Thank you for reporting'}</h2>
      <p id="report-thanks-text">{alreadyReported
        ? `Thank you. Your report${itemName ? ` about ${itemName}` : ''} is with the SalbarKain team. We will review it as soon as possible. Sorry for the inconvenience.`
        : `We will review your report${itemName ? ` about ${itemName}` : ''} as soon as possible. Sorry for the inconvenience.`}</p>
      {listingHidden && <p className="report-thanks-extra">The listing is hidden while we check it.</p>}
      <div className="confirm-modal-actions"><button ref={doneRef} type="button" className="primary-button" onClick={onClose}>Done</button></div>
    </section>
  </div>;
}
