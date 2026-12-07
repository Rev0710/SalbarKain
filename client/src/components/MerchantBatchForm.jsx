import { useEffect, useState } from 'react';
import imageCompression from 'browser-image-compression';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { serverNow } from '../utils/serverClock.js';

const ALLERGENS = ['None / Allergen-Free', 'Shrimp / Seafood', 'Peanuts / Tree Nuts', 'Dairy', 'Eggs', 'Gluten / Wheat', 'Pork (Non-Halal)'];
function localDateTime(value) { const offset = value.getTimezoneOffset() * 60000; return new Date(value.getTime() - offset).toISOString().slice(0, 16); }

function validPreviewUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  if (value.startsWith('blob:')) return true;
  if (/^data:image\/(?:jpeg|png|webp);base64,/i.test(value)) return true;
  if (!safeImageUrl(value)) return false;
  try {
    const url = new URL(value, window.location.origin);
    return ['http:', 'https:'].includes(url.protocol) && (value.startsWith('/') || Boolean(url.hostname));
  } catch { return false; }
}

function closingCutoff(time = '20:30') {
  const [hours, minutes] = time.split(':').map(Number);
  const date = new Date(serverNow()); date.setHours(hours || 0, minutes || 0, 0, 0);
  if (date.getTime() < serverNow() + 15 * 60 * 1000) date.setDate(date.getDate() + 1);
  return localDateTime(date);
}

// Most packs one buyer may reserve per pickup, unless the store changes it.
const DEFAULT_MAX_PER_BUYER = 5;

export default function MerchantBatchForm({ onCreated, onNotice, disabled = false, restockBatch = null, previewUrl = '', storeProfile = null, ngos = [] }) {
  const [itemName, setItemName] = useState(''); const [quantity, setQuantity] = useState(''); const [maxPerBuyer, setMaxPerBuyer] = useState(String(DEFAULT_MAX_PER_BUYER)); const [price, setPrice] = useState(''); const [donation, setDonation] = useState(false); const [donateToNgoId, setDonateToNgoId] = useState('');
  const [storageType, setStorageType] = useState('room_temp_baked'); const [consumeWithin, setConsumeWithin] = useState('tonight'); const [allergens, setAllergens] = useState(['None / Allergen-Free']); const [ngoPriorityEnabled, setNgoPriorityEnabled] = useState(false);
  const [flashDrop, setFlashDrop] = useState(false); const [magicBayong, setMagicBayong] = useState(false); const [originalPrice, setOriginalPrice] = useState(''); const [retailValue, setRetailValue] = useState(''); const [freshnessAttested, setFreshnessAttested] = useState(false);
  const [keyIngredients, setKeyIngredients] = useState('');
  const [expiresAt, setExpiresAt] = useState(() => closingCutoff()); const [expiryEdited, setExpiryEdited] = useState(false);
  const [safeUntil, setSafeUntil] = useState(() => localDateTime(new Date(serverNow() + 4 * 60 * 60 * 1000)));
  const [photo, setPhoto] = useState(null); const [existingPhotoUrl, setExistingPhotoUrl] = useState(''); const [preview, setPreview] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (restockBatch) return;
    setAllergens(storeProfile?.defaultAllergens?.length ? storeProfile.defaultAllergens : ['None / Allergen-Free']);
    if (storeProfile?.defaultClosingTime && !expiryEdited) {
      const cutoff = closingCutoff(storeProfile.defaultClosingTime);
      setExpiresAt(cutoff);
      setSafeUntil(localDateTime(new Date(new Date(cutoff).getTime() + 2 * 60 * 60 * 1000)));
    }
  }, [storeProfile, restockBatch, expiryEdited]);

  useEffect(() => {
    if (!restockBatch) return;
    setMaxPerBuyer(String(restockBatch.maxPerBuyer || DEFAULT_MAX_PER_BUYER));
    setItemName(restockBatch.itemName || ''); setPrice(restockBatch.price == null ? '' : String(restockBatch.price)); setDonation(Boolean(restockBatch.isDonationOnly));
    setStorageType(restockBatch.storageType || 'room_temp_baked'); setConsumeWithin(restockBatch.consumeWithin || 'tonight'); setAllergens(restockBatch.allergens?.length ? restockBatch.allergens : ['None / Allergen-Free']);
    const nextCutoff = closingCutoff(storeProfile?.defaultClosingTime || '20:30'); setExpiresAt(nextCutoff); setSafeUntil(localDateTime(new Date(new Date(nextCutoff).getTime() + 2 * 60 * 60 * 1000)));
    setNgoPriorityEnabled(false); setPhoto(null); setExistingPhotoUrl(safeImageUrl(restockBatch.photoUrl) || ''); setError(''); setExpiryEdited(false);
    setFlashDrop(false); setMagicBayong(false); setOriginalPrice(''); setRetailValue(''); setFreshnessAttested(false); setKeyIngredients(restockBatch.keyIngredients || '');
  }, [restockBatch]);

  useEffect(() => {
    if (!photo) { setPreview((validPreviewUrl(previewUrl) ? previewUrl : '') || (validPreviewUrl(restockBatch?.photoUrl) ? restockBatch.photoUrl : '')); return undefined; }
    const url = URL.createObjectURL(photo); setPreview(url); return () => URL.revokeObjectURL(url);
  }, [photo, restockBatch?.photoUrl, previewUrl]);

  function choosePhoto(event) {
    const file = event.target.files?.[0]; setError('');
    if (!file) { setPhoto(null); return; }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setPhoto(null); event.target.value = ''; setError('Choose a JPG, PNG, or WebP photo.'); return; }
    if (file.size > 5 * 1024 * 1024) { setPhoto(null); event.target.value = ''; setError('Choose a photo smaller than 5 MB.'); return; }
    setPhoto(file);
  }

  function toggleAllergen(tag) {
    setAllergens(current => {
      if (tag === 'None / Allergen-Free') return ['None / Allergen-Free'];
      const withoutNone = current.filter(value => value !== 'None / Allergen-Free');
      return withoutNone.includes(tag) ? withoutNone.filter(value => value !== tag) : [...withoutNone, tag];
    });
  }

  async function submit(event) {
    event.preventDefault(); const formElement = event.currentTarget; setBusy(true); setError('');
    try {
      if (new Date(expiresAt).getTime() <= serverNow()) throw new Error('Choose a pickup cutoff later than now.');
      if (new Date(expiresAt).getTime() < serverNow() + 15 * 60 * 1000) throw new Error('Pickup cutoff must be at least 15 minutes from now.');
      if (new Date(safeUntil).getTime() < new Date(expiresAt).getTime()) throw new Error('Safe until must be at or after the pickup cutoff.');
      if (!freshnessAttested) throw new Error('Confirm this food was prepared or baked today and is safe for consumption.');
      if (!allergens.length) throw new Error('Choose an allergen tag, including “None / Allergen-Free” if appropriate.');
      if (!donation && (!Number.isFinite(Number(price)) || Number(price) < 0)) throw new Error('Enter a valid discounted price.');
      if (originalPrice && Number(originalPrice) < Number(price)) throw new Error('Original price must be at least the discounted price.');
      if (magicBayong && (!Number.isFinite(Number(retailValue)) || Number(retailValue) <= Number(price))) throw new Error('Estimated retail value must be higher than the Bayong price.');
      const perBuyer = Number(maxPerBuyer);
      if (!donation && (!Number.isInteger(perBuyer) || perBuyer < 1)) throw new Error('Set how many packs one buyer can reserve (1 or more).');
      if (!donation && perBuyer > Number(quantity)) throw new Error(`The limit per buyer can’t be more than the ${quantity} portions in this batch.`);
      const body = new FormData();
      if (photo) { const compressed = await imageCompression(photo, { maxSizeMB: 1, maxWidthOrHeight: 1600, useWebWorker: true }); body.append('photo', compressed, compressed.name || 'surplus.jpg'); }
      else if (/^https?:\/\//i.test(existingPhotoUrl)) body.append('existingPhotoUrl', existingPhotoUrl);
      if (restockBatch) {
        body.append('restockBatchId', restockBatch._id);
      }
      body.append('itemName', itemName.trim()); body.append('quantity', quantity); if (!donation) body.append('maxPerBuyer', String(perBuyer)); body.append('price', donation ? '0' : price); body.append('isDonationOnly', String(donation)); if (donation && donateToNgoId) body.append('donateToNgoId', donateToNgoId); body.append('expiresAt', new Date(expiresAt).toISOString());
      body.append('storageType', storageType); body.append('consumeWithin', consumeWithin); body.append('allergens', JSON.stringify(allergens)); body.append('ngoPriorityEnabled', String(ngoPriorityEnabled));
      body.append('safeUntil', new Date(safeUntil).toISOString()); body.append('freshnessAttested', String(freshnessAttested)); body.append('isFlashDropEnabled', String(flashDrop)); body.append('isMagicBayong', String(magicBayong)); body.append('originalPrice', originalPrice); body.append('retailValue', magicBayong ? retailValue : ''); body.append('keyIngredients', keyIngredients);
      await onCreated(body);
      setItemName(''); setQuantity(''); setMaxPerBuyer(String(DEFAULT_MAX_PER_BUYER)); setPrice(''); setDonation(false); setDonateToNgoId(''); setStorageType('room_temp_baked'); setConsumeWithin('tonight'); setAllergens(storeProfile?.defaultAllergens?.length ? storeProfile.defaultAllergens : ['None / Allergen-Free']); setNgoPriorityEnabled(false); setFlashDrop(false); setMagicBayong(false); setOriginalPrice(''); setRetailValue(''); setFreshnessAttested(false); setKeyIngredients(''); const nextCutoff = closingCutoff(storeProfile?.defaultClosingTime || '20:30'); setExpiresAt(nextCutoff); setSafeUntil(localDateTime(new Date(new Date(nextCutoff).getTime() + 2 * 60 * 60 * 1000))); setExpiryEdited(false); setPhoto(null); setExistingPhotoUrl(''); formElement.reset();
    } catch (err) {
      const message = err.response?.data?.message || err.message || 'Could not post this batch.';
      setError(message); onNotice?.(message);
    } finally { setBusy(false); }
  }

  return <section className="panel"><div className="form-heading-row"><div><h2>{restockBatch ? 'Repost previous batch' : 'Post surplus in 30 seconds'}</h2><p className="panel-subtitle">Add tonight’s quantity and cutoff. Food safety tags help buyers choose safely.</p></div></div><form className="form-stack" onSubmit={submit}>
    <fieldset className="form-stack contents" disabled={disabled}>
      <label className="field-label">Item name<input className="field-input" required maxLength="120" value={itemName} onChange={e => setItemName(e.target.value)} placeholder="e.g. Pandesal pack" /></label>
      <div className="field-row"><label className="field-label">Portions<input className="field-input" type="number" min="1" max="10000" step="1" required value={quantity} onChange={e => setQuantity(e.target.value)} /></label><label className="field-label">Discounted price (₱)<input className="field-input" type="number" min="0" step="0.01" required={!donation} disabled={donation} value={donation ? '0' : price} onChange={e => setPrice(e.target.value)} /></label></div>
      {!donation && <label className="field-label">Limit per buyer<input className="field-input" type="number" inputMode="numeric" min="1" max={Number(quantity) > 0 ? quantity : 10000} step="1" required value={maxPerBuyer} onChange={e => setMaxPerBuyer(e.target.value)} aria-describedby="per-buyer-note" /><span className="form-note" id="per-buyer-note">Most packs one person can reserve in a single pickup{Number(quantity) > 0 ? `, up to all ${quantity}` : ''}. Verified NGOs are not limited.</span></label>}
      {!donation && <label className="field-label">Original price for savings tracking (₱)<input className="field-input" type="number" min={price || 0} step="0.01" value={originalPrice} onChange={e => setOriginalPrice(e.target.value)} placeholder="Optional" /></label>}
      <label className="checkbox-row"><input type="checkbox" checked={donation} onChange={e => { setDonation(e.target.checked); if (e.target.checked) { setNgoPriorityEnabled(false); setFlashDrop(false); setMagicBayong(false); } else setDonateToNgoId(''); }} /> Donate this batch to verified NGOs</label>
      {donation && <label className="field-label">Who receives it?<select className="field-select" value={donateToNgoId} onChange={e => setDonateToNgoId(e.target.value)}><option value="">Any verified NGO (first to claim)</option>{ngos.map(ngo => <option key={ngo.id} value={ngo.id} disabled={ngo.activePasses >= 3}>{ngo.organizationName} · {[ngo.barangay, ngo.municipality].filter(Boolean).join(', ')}{Number.isFinite(ngo.distanceKm) ? ` · ${ngo.distanceKm} km` : ''}{ngo.activePasses >= 3 ? ' · at pickup limit' : ''}</option>)}</select><span className="form-note">{donateToNgoId ? 'Held for this NGO for 30 minutes (or until your cutoff), then open to every verified NGO.' : 'Every verified NGO sees it and the first to claim picks it up.'}</span></label>}
      <label className="checkbox-row"><input type="checkbox" checked={flashDrop} disabled={donation} onChange={e => setFlashDrop(e.target.checked)} /> Auto-discount in final 30 minutes</label>
      <p className="form-note">Price drops by 50% for buyers. Verified NGOs can claim remaining flash portions free.</p>
      <label className="checkbox-row"><input type="checkbox" checked={magicBayong} disabled={donation} onChange={e => setMagicBayong(e.target.checked)} /> List as Surprise Magic Bayong (mixed end-of-night leftovers)</label>
      {magicBayong && <label className="field-label">Estimated retail value (₱)<input className="field-input" type="number" min="0.01" step="0.01" required value={retailValue} onChange={e => setRetailValue(e.target.value)} placeholder="e.g. 75" /></label>}
      <div className="field-row"><label className="field-label">Storage type<select className="field-select" required value={storageType} onChange={e => setStorageType(e.target.value)}><option value="room_temp_baked">Room Temp / Baked Goods</option><option value="refrigerated_cooked">Refrigerated / Cooked Meal</option></select></label><label className="field-label">Consume within<select className="field-select" required value={consumeWithin} onChange={e => setConsumeWithin(e.target.value)}><option value="2_hours">2 Hours</option><option value="tonight">Tonight</option><option value="24_hours">24 Hours</option></select></label></div>
      <fieldset className="allergen-picker"><legend>Allergens and food safety tags</legend><div>{ALLERGENS.map(tag => <button key={tag} type="button" aria-pressed={allergens.includes(tag)} className={`allergen-choice ${allergens.includes(tag) ? 'selected' : ''}`} onClick={() => toggleAllergen(tag)}>{tag}</button>)}</div></fieldset>
      <label className="field-label">Key ingredients <span className="form-note">Optional · 100 characters max</span><input className="field-input" maxLength="100" value={keyIngredients} onChange={e => setKeyIngredients(e.target.value)} placeholder="e.g. flour, egg, milk, shrimp" /></label>
      <label className="checkbox-row"><input type="checkbox" checked={ngoPriorityEnabled} disabled={donation} onChange={e => setNgoPriorityEnabled(e.target.checked)} /> Give verified NGOs a 15-minute priority window</label>
      <p className="form-note">During the first 15 minutes, only verified NGO partners can claim. Any remaining portions then open to other buyers. Free donation-only batches always remain NGO-only.</p>
      <label className="field-label">Pickup cutoff<input className="field-input" type="datetime-local" required min={localDateTime(new Date())} value={expiresAt} onChange={e => { setExpiryEdited(true); setExpiresAt(e.target.value); }} />{storeProfile?.defaultClosingTime && <span className="form-note">Prefilled from your {storeProfile.defaultClosingTime} closing time. The cutoff can’t be later than closing.</span>}</label>
      <label className="field-label">Food safe until<input className="field-input" type="datetime-local" required min={expiresAt} value={safeUntil} onChange={e => setSafeUntil(e.target.value)} /><span className="form-note">Must be at or after pickup cutoff.</span></label>
      <label className="safety-acknowledgement"><input type="checkbox" checked={freshnessAttested} onChange={e => setFreshnessAttested(e.target.checked)} required /><span>Prepared/Baked Today — Safe for Consumption</span></label>
      <label className="photo-drop">{restockBatch ? 'Saved batch photo · select a new photo to replace it' : 'Batch photo · optional, JPG/PNG/WebP'}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={choosePhoto} />{validPreviewUrl(preview) && <img key={preview} className="photo-preview" src={preview} alt="Preview of selected surplus batch" onError={event => { event.currentTarget.style.display = 'none'; }} />}</label>
      {error && <p className="alert-banner" role="alert">{error}</p>}
      <button className="primary-button w-full" disabled={busy}>{busy ? 'Compressing and posting…' : restockBatch ? 'Repost batch' : 'Post surplus batch'}</button>
    </fieldset>
  </form></section>;
}
