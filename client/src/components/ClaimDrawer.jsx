import { useEffect, useState } from 'react';
import { getDeviceToken, getGuestProfile, saveGuestProfile } from '../utils/identity.js';
import { api } from '../utils/api.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { getEffectiveUnitPrice, isFlashDropActive } from '../utils/pricing.js';
import { serverNow } from '../utils/serverClock.js';
import PhoneInput from './PhoneInput.jsx';
import { isValidLocalMobile, toInternationalMobile, toLocalMobile } from '../utils/phone.js';

// Listings posted before stores could set their own limit allow 5 per buyer.
const DEFAULT_MAX_PER_BUYER = 5;

// Rough travel time in Iloilo traffic: roads are ~1.4× the straight line, at about 18 km/h.
function travelEstimate(from, to) {
  if (!Array.isArray(from) || !Array.isArray(to) || from.length !== 2 || to.length !== 2) return null;
  const [lng1, lat1] = from.map(Number); const [lng2, lat2] = to.map(Number);
  if (![lng1, lat1, lng2, lat2].every(Number.isFinite)) return null;
  const rad = value => value * Math.PI / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  const km = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 1.4;
  return { km, minutes: Math.max(1, Math.round(km / 18 * 60)) };
}

// Where the buyer is, without asking: the location they already shared this
// visit, or the browser's location if they allowed it before.
function useKnownLocation() {
  const [coords, setCoords] = useState(() => {
    try { const saved = JSON.parse(sessionStorage.getItem('salbarkain:lastLocation') || 'null'); return saved && Date.now() - saved.at < 30 * 60 * 1000 ? saved.coords : null; } catch { return null; }
  });
  useEffect(() => {
    if (coords || !navigator.permissions?.query || !navigator.geolocation?.getCurrentPosition) return undefined;
    let alive = true;
    navigator.permissions.query({ name: 'geolocation' }).then(status => {
      if (!alive || status.state !== 'granted') return;
      navigator.geolocation.getCurrentPosition(position => { if (alive) setCoords([position.coords.longitude, position.coords.latitude]); }, () => {}, { maximumAge: 5 * 60 * 1000, timeout: 5000 });
    }).catch(() => {});
    return () => { alive = false; };
  }, [coords]);
  return coords;
}

export default function ClaimDrawer({ batch, onClose, onSubmit, verifiedNgo = false, account = null }) {
  const here = useKnownLocation();
  const [name, setName] = useState(() => account?.name || getGuestProfile().name);
  const [phone, setPhone] = useState(() => account?.phone || getGuestProfile().phone);
  const [qty, setQty] = useState(1);
  const [safetyAcknowledged, setSafetyAcknowledged] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(serverNow());
  const [merchantReviews, setMerchantReviews] = useState([]);

  const donationOnly = Boolean(batch.isDonationOnly);
  const isNgo = Boolean(verifiedNgo || batch.verifiedNgo);
  const remaining = Math.max(0, Number(batch.remainingQty) || 0);
  const perBuyerLimit = Number.isInteger(Number(batch?.maxPerBuyer)) && Number(batch.maxPerBuyer) > 0 ? Number(batch.maxPerBuyer) : DEFAULT_MAX_PER_BUYER;
  const maxQty = isNgo ? remaining : Math.min(remaining, perBuyerLimit);
  const flashActive = isFlashDropActive(batch, now);
  const unitPrice = getEffectiveUnitPrice(batch, now, { verifiedNgo: isNgo });
  const orderTotal = Number((unitPrice * qty).toFixed(2));
  const priorityActive = Boolean(batch.ngoPriorityUntil && new Date(batch.ngoPriorityUntil).getTime() > now);
  const ngoReserved = Boolean((donationOnly || priorityActive) && !isNgo);
  const merchant = batch.merchantId || {};
  const merchantName = merchant.storeName || 'Local food partner';
  const merchantLocation = [merchant.barangay, merchant.municipality, 'Iloilo'].filter(value => value && !/^unspecified$/i.test(String(value).trim())).join(', ');
  // How this store accepts payment. Stores that never set it up take payment at the store.
  const payOptions = merchant.paymentOptions || { payAtStore: true, payOnline: false };
  const freePickup = donationOnly || orderTotal === 0;
  const [paymentMethod, setPaymentMethod] = useState(() => (payOptions.payAtStore ? 'store' : 'online'));
  const payingOnline = !freePickup && paymentMethod === 'online';
  // Paying online: the buyer must accept that SalbarKain gives no refunds.
  const [refundAcknowledged, setRefundAcknowledged] = useState(false);

  useEffect(() => {
    function onKeyDown(event) { if (event.key === 'Escape') onClose(); }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(serverNow()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    setQty(current => Math.max(1, Math.min(current, maxQty || 1)));
  }, [maxQty]);
  useEffect(() => {
    const merchantId = merchant._id;
    if (!merchantId) return undefined;
    let alive = true;
    api.get(`/merchants/${encodeURIComponent(merchantId)}/reviews`)
      .then(({ data }) => { if (alive) setMerchantReviews(Array.isArray(data?.data?.reviews) ? data.data.reviews : []); })
      .catch(() => { if (alive) setMerchantReviews([]); });
    return () => { alive = false; };
  }, [merchant._id]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    if (payingOnline && !refundAcknowledged) { setError('Tick the box to confirm you understand online payments are not refundable through SalbarKain.'); setBusy(false); return; }
    const localPhone = toLocalMobile(phone);
    if (!isValidLocalMobile(localPhone)) { setError('Enter your 10-digit mobile number after +63, starting with 9 (e.g. 917 123 4567).'); setBusy(false); return; }
    saveGuestProfile({ name, phone: toInternationalMobile(localPhone) });
    try {
      await onSubmit({ buyerName: name.trim(), phone: toInternationalMobile(localPhone), qty: Number(qty), quantity: Number(qty), safetyAcknowledged, deviceToken: getDeviceToken(), ...(freePickup ? {} : { paymentMethod }), ...(payingOnline ? { refundPolicyAccepted: refundAcknowledged } : {}) });
    } catch (submitError) {
      const code = submitError.response?.data?.code;
      setError(['BATCH_UNAVAILABLE', 'PICKUP_PASS_EXPIRED', 'BATCH_EXPIRED', 'BATCH_RECALLED'].includes(code)
        ? 'This batch just sold out or its safe pickup window ended. Choose another available batch.'
        : submitError.response?.data?.message || 'We could not reserve that batch. Please try again.');
    } finally { setBusy(false); }
  }

  function changeQuantity(next) {
    setQty(Math.max(1, Math.min(maxQty || 1, Number(next) || 1)));
  }

  const storageLabel = ({ room_temp_baked: 'Room Temp / Baked Goods', refrigerated_cooked: 'Refrigerated / Cooked Meal' })[batch.storageType] || 'Ask the store about storage';
  const consumeLabel = ({ '2_hours': '2 Hours', tonight: 'Tonight', '24_hours': '24 Hours' })[batch.consumeWithin] || 'Follow the posted pickup cutoff';
  const storePhotoUrl = safeImageUrl(merchant.storefrontPhotoUrl);
  const wasPrice = Number(batch.originalPrice);
  const discount = !donationOnly && Number.isFinite(wasPrice) && wasPrice > unitPrice ? Math.round((1 - unitPrice / wasPrice) * 100) : 0;
  const cutoffLabel = batch.expiresAt ? new Date(batch.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'the store’s cutoff';

  return <div className="overlay rs-overlay" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose()}>
    <section className="dialog drawer rs-drawer" role="dialog" aria-modal="true" aria-labelledby="claim-title">
      <div className="rs-detail-bar">
        <button type="button" className="rs-round-button" onClick={onClose} aria-label="Close and go back to the food list"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true"><path d="M14.5 6l-6 6 6 6" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
        <p className="rs-detail-bar-title">Pickup details</p>
        <span className="rs-detail-bar-spacer" aria-hidden="true" />
      </div>
      <div className="rs-detail-media">
        <img src={safeImageUrl(batch.photoUrl) || '/demo-images/pandesal.svg'} alt="" onError={event => { event.currentTarget.onerror = null; event.currentTarget.src = '/demo-images/pandesal.svg'; }} />
        {discount > 0 && <span className="rs-card-tag">-{discount}%</span>}
      </div>
      <h2 id="claim-title">{batch.isMagicBayong ? 'Surprise Magic Bayong' : batch.itemName}</h2>
      {batch.isMagicBayong && <p className="form-note">Contents / assortment: {batch.itemName}</p>}
      <ul className="rs-meta rs-detail-meta" aria-label="Details">
        <li><svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.8" /><path d="M12 8v4.5l3 1.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>Until {cutoffLabel}</li>
        <li>{remaining} {remaining === 1 ? 'pack' : 'packs'} left</li>
        <li><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" fill="#F2A83B" /></svg>{Number(merchant.totalReviews) > 0 ? `${Number(merchant.averageRating || 0).toFixed(1)} (${merchant.totalReviews})` : 'New store'}</li>
      </ul>
      <p className="claim-price-line">{donationOnly || (flashActive && isNgo) ? 'Free for verified NGOs' : <>₱{unitPrice.toFixed(2)} <span>per pack</span></>}{flashActive && !donationOnly && <span className="flash-badge ml-2">Flash Drop</span>}</p>
      <div className="claim-store-identity">
        {storePhotoUrl
          ? <><img className="store-logo-avatar" src={storePhotoUrl} alt={`${merchantName} logo`} onError={event => { event.currentTarget.hidden = true; event.currentTarget.nextElementSibling.hidden = false; }} /><span className="store-logo-avatar store-logo-fallback" aria-hidden="true" hidden>{merchantName.trim().charAt(0).toUpperCase()}</span></>
          : <span className="store-logo-avatar store-logo-fallback" aria-hidden="true">{merchantName.trim().charAt(0).toUpperCase()}</span>}
        <div><strong>{merchantName}</strong>{merchantLocation && <span>{merchantLocation}</span>}</div>
      </div>
      {Number(batch.verifiedSpoilageFlags) === 1 && <p className="verified-spoilage-warning" role="status">⚠ 1 Verified Spoilage Report · Under admin review</p>}
      {merchantReviews.length > 0 && <section className="public-merchant-reviews" aria-label="Recent verified buyer reviews"><h3>What buyers say</h3>{merchantReviews.map(review => <article key={review.id}><span className="rs-review-avatar" aria-hidden="true">{String(review.buyerFirstName || 'B').trim().charAt(0).toUpperCase()}</span><div className="rs-review-body"><div><strong>{review.buyerFirstName}</strong><span className="merchant-review-stars" role="img" aria-label={`${review.rating} out of 5 stars`}>{[1, 2, 3, 4, 5].map(star => <i key={star} className={star <= review.rating ? 'is-on' : ''} aria-hidden="true">★</i>)}</span></div>{review.reviewComment && <p>{review.reviewComment}</p>}</div></article>)}</section>}
      {batch.isMagicBayong && <p className="form-note">Mixed end-of-night leftovers · estimated retail value ₱{Number(batch.retailValue || 0).toFixed(2)}</p>}
      {ngoReserved && <p className="priority-note reservation-lock" role="status">{donationOnly ? 'NGO Donation Only' : `Reserved for Verified NGOs until ${new Date(batch.ngoPriorityUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}</p>}
      <section className="food-safety-block" aria-label="Food safety details">
        <h3>About this food</h3><p>{storageLabel} · Consume within {consumeLabel}</p>
        {batch.safeUntil && <p>Safe until {new Date(batch.safeUntil).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>}
        <div className="allergen-tags">{(batch.allergens?.length ? batch.allergens : ['Safety details unavailable']).map(tag => <span key={tag} className="allergen-tag">{tag}</span>)}</div>
        {batch.keyIngredients && <p>Key ingredients: {batch.keyIngredients}</p>}
        {priorityActive && <p className="priority-note">NGO priority is active for the first 15 minutes. This listing opens to other buyers at {new Date(batch.ngoPriorityUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</p>}
      </section>
      {(() => {
        const trip = travelEstimate(here, batch.merchantId?.location?.coordinates);
        if (!trip || trip.minutes < 25) return null;
        const windowMinutes = Math.max(0, Math.min(45, Math.floor((new Date(batch.expiresAt).getTime() - now) / 60000)));
        const tight = trip.minutes >= windowMinutes - 5;
        return <p className={`claim-distance-note${tight ? ' is-tight' : ''}`} role="note"><strong>This store is about {trip.minutes} min away</strong> ({trip.km.toFixed(1)} km by road, in traffic). You’ll have {windowMinutes} min to pick up{tight ? ', so you may not make it in time.' : '.'} You can add 15 minutes once from your pass if you run late.</p>;
      })()}
      <form className="mt-6 grid gap-4" onSubmit={submit}>
        <fieldset className="quantity-stepper" disabled={busy || maxQty < 1}>
          <legend>How many packs? <span>({isNgo ? `${remaining} available` : maxQty < perBuyerLimit ? `${maxQty} left` : `this store allows up to ${perBuyerLimit} per buyer`})</span></legend>
          <div className="quantity-stepper-controls">
            <button type="button" aria-label="Decrease quantity" disabled={qty <= 1} onClick={() => changeQuantity(qty - 1)}>−</button>
            <input aria-label="Pickup quantity" type="number" min="1" max={maxQty} step="1" inputMode="numeric" value={qty} onChange={event => changeQuantity(event.target.value)} />
            <button type="button" aria-label="Increase quantity" disabled={qty >= maxQty} onClick={() => changeQuantity(qty + 1)}>+</button>
          </div>
        </fieldset>
        <label className="field-label">Name for pickup<input className="field-input" autoComplete="name" minLength="2" maxLength="100" required value={name} onChange={event => setName(event.target.value)} /></label>
        <label className="field-label">Mobile number<PhoneInput required value={phone} onChange={setPhone} /></label>
        {!freePickup && !ngoReserved && <fieldset className="claim-payment">
          <legend>How you’ll pay</legend>
          {payOptions.payAtStore && payOptions.payOnline ? <div className="claim-payment-options">
            <label className={`claim-payment-option${paymentMethod === 'store' ? ' is-selected' : ''}`}><input type="radio" name="claim-payment" value="store" checked={paymentMethod === 'store'} onChange={() => setPaymentMethod('store')} /><span><strong>Pay at the store</strong><small>Pay when you pick up.</small></span></label>
            <label className={`claim-payment-option${paymentMethod === 'online' ? ' is-selected' : ''}`}><input type="radio" name="claim-payment" value="online" checked={paymentMethod === 'online'} onChange={() => setPaymentMethod('online')} /><span><strong>Pay online now</strong><small>{payOptions.provider || 'E-wallet'} QR after you reserve.</small></span></label>
          </div> : <p className="claim-payment-single">{payOptions.payOnline
            ? <>This store takes <strong>{payOptions.provider || 'online'}</strong> payment before pickup. Its QR code appears on your pickup pass right after you reserve.</>
            : <>Pay at the store counter when you pick up.</>}</p>}
          {payingOnline && payOptions.payAtStore && <p className="form-note">The store’s QR code appears on your pickup pass right after you reserve. Pay only after that, so you never pay for food that’s gone.</p>}
          {payingOnline && <div className="no-refund-notice" role="note">
            <p><strong>No refunds for online payments.</strong> If you cancel or miss your pickup after paying, SalbarKain cannot refund you. Any refund is up to the store: you would need to visit or contact {merchant.storeName || 'the store'} directly.</p>
            <label className="no-refund-check"><input type="checkbox" checked={refundAcknowledged} onChange={event => setRefundAcknowledged(event.target.checked)} /> <span><strong>I understand</strong> online payments are not refundable through SalbarKain.</span></label>
          </div>}
        </fieldset>}
        <label className="safety-acknowledgement"><input type="checkbox" checked={safetyAcknowledged} onChange={event => setSafetyAcknowledged(event.target.checked)} required /><span>I have reviewed the allergen and storage information.</span></label>
        <p className="form-note">We save these details on this device so next time is faster. You can hold one pickup at a time.</p>
        {error && <p className="alert-banner" role="alert">{error}</p>}
        <div className="rs-claim-footer">
        <div className="order-total-summary" role="status" aria-live="polite">{donationOnly ? 'Free NGO Donation' : orderTotal === 0 ? `Free for verified NGOs (${qty} ${qty === 1 ? 'pack' : 'packs'})` : `Total to pay ${payingOnline ? 'online' : 'at the counter'}: ₱${orderTotal.toFixed(2)} (${qty} ${qty === 1 ? 'pack' : 'packs'})`}</div>
        <button className="primary-button w-full" disabled={busy || !safetyAcknowledged || (payingOnline && !refundAcknowledged) || ngoReserved || maxQty < 1}>{busy ? 'Reserving…' : ngoReserved ? 'Reserved for verified NGOs' : donationOnly ? 'Reserve donation' : payingOnline ? 'Reserve & pay online' : 'Get pickup pass'}</button>
        {!safetyAcknowledged && !ngoReserved && maxQty > 0 && <p className="rs-claim-hint">Tick the allergen check above to continue.</p>}
        </div>
      </form>
    </section>
  </div>;
}
