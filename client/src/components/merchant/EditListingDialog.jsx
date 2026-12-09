import { useEffect, useRef, useState } from 'react';
import { api } from '../../utils/api.js';

// datetime-local wants local time without a zone: "2026-12-09T20:30".
function toLocalInput(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// Change a live listing without reposting it: name, price, quantity, limit per
// buyer and pickup cutoff. Packs already reserved stay counted.
export default function EditListingDialog({ batch, onClose, onSaved }) {
  const reserved = Math.max(0, Number(batch.quantity) - Number(batch.remainingQty));
  const [itemName, setItemName] = useState(batch.itemName || '');
  const [price, setPrice] = useState(String(batch.price ?? ''));
  const [quantity, setQuantity] = useState(String(batch.quantity ?? ''));
  const [maxPerBuyer, setMaxPerBuyer] = useState(String(batch.maxPerBuyer || Math.min(5, Number(batch.quantity) || 5)));
  const [cutoff, setCutoff] = useState(toLocalInput(batch.expiresAt));
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const dialogRef = useRef(null); const firstRef = useRef(null);

  useEffect(() => {
    firstRef.current?.focus();
    const onKey = (event) => { if (event.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  async function save(event) {
    event.preventDefault();
    setError('');
    const changes = {};
    if (itemName.trim() !== batch.itemName) changes.itemName = itemName.trim();
    if (!batch.isDonationOnly && Number(price) !== Number(batch.price)) changes.price = price.trim();
    if (Number(quantity) !== Number(batch.quantity)) changes.quantity = Number(quantity);
    if (Number(maxPerBuyer) !== Number(batch.maxPerBuyer || 5)) changes.maxPerBuyer = Number(maxPerBuyer);
    if (cutoff && cutoff !== toLocalInput(batch.expiresAt)) changes.expiresAt = new Date(cutoff).toISOString();
    if (!Object.keys(changes).length) { onClose(); return; }
    if (changes.quantity !== undefined && changes.quantity < Math.max(1, reserved)) { setError(`Quantity can’t be lower than ${Math.max(1, reserved)}${reserved ? ` (${reserved} already reserved or collected)` : ''}.`); return; }
    if (Number(maxPerBuyer) > Number(quantity)) { setError('The limit per buyer can’t be more than the quantity.'); return; }
    setBusy(true);
    try {
      const { data } = await api.patch(`/batches/${encodeURIComponent(batch._id)}`, changes);
      onSaved(data.data.batch);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Your changes could not be saved. Try again.');
    } finally { setBusy(false); }
  }

  const minCutoff = toLocalInput(Date.now() + 16 * 60 * 1000);
  const maxCutoff = batch.safeUntil ? toLocalInput(batch.safeUntil) : undefined;

  return <div className="overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <form ref={dialogRef} className="dialog edit-listing" role="dialog" aria-modal="true" aria-labelledby="edit-listing-title" onSubmit={save}>
      <h2 id="edit-listing-title">Edit listing</h2>
      <p className="panel-subtitle">Changes show on the marketplace right away. People who already reserved keep their price and packs.</p>
      <label className="field-label">Item name<input ref={firstRef} className="field-input" required maxLength={120} value={itemName} onChange={event => setItemName(event.target.value)} /></label>
      <div className="field-row">
        <label className="field-label">Quantity<input className="field-input" type="number" inputMode="numeric" min={Math.max(1, reserved)} max="10000" step="1" required value={quantity} onChange={event => setQuantity(event.target.value)} aria-describedby="edit-qty-note" /></label>
        <label className="field-label">Limit per buyer<input className="field-input" type="number" inputMode="numeric" min="1" max={Number(quantity) > 0 ? quantity : 10000} step="1" required value={maxPerBuyer} onChange={event => setMaxPerBuyer(event.target.value)} /></label>
      </div>
      <p className="form-note" id="edit-qty-note">{reserved > 0 ? `${reserved} of ${batch.quantity} ${reserved === 1 ? 'pack is' : 'packs are'} already reserved or collected, so the quantity can’t go below ${reserved}.` : 'No packs reserved yet.'}</p>
      {!batch.isDonationOnly && <label className="field-label">Price per pack (₱)<input className="field-input" type="number" inputMode="decimal" min="0" step="0.01" max={batch.originalPrice ?? undefined} required value={price} onChange={event => setPrice(event.target.value)} /></label>}
      <label className="field-label">Pickup cutoff<input className="field-input" type="datetime-local" required min={minCutoff} max={maxCutoff} value={cutoff} onChange={event => setCutoff(event.target.value)} />
        {maxCutoff && <span className="form-note">No later than the food-safety time you set when posting.</span>}</label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="edit-listing-actions">
        <button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
      </div>
    </form>
  </div>;
}
