import { useEffect, useState } from 'react';
import { formatTimeLeft } from '../utils/time.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { getEffectiveUnitPrice, isFlashDropActive } from '../utils/pricing.js';
import { serverNow } from '../utils/serverClock.js';
import '@fontsource/instrument-serif/400.css';

export default function BatchCard({ batch, isNgo, distanceLabel = '', onClaim, onReport }) {
  const [now, setNow] = useState(serverNow());
  const [time, setTime] = useState(() => formatTimeLeft(batch.expiresAt));
  useEffect(() => { const timer = setInterval(() => { setNow(serverNow()); setTime(formatTimeLeft(batch.expiresAt)); }, 1000); return () => clearInterval(timer); }, [batch.expiresAt]);
  const free = Boolean(batch.isDonationOnly);
  const flashActive = isFlashDropActive(batch, now);
  const priorityActive = Boolean(batch.ngoPriorityUntil && new Date(batch.ngoPriorityUntil).getTime() > now);
  // Residents never receive NGO-only listings (the marketplace filters them
  // out), so the priority badge is only an NGO-side reminder.
  const showNgoPriority = Boolean(priorityActive && isNgo);
  const shownPrice = getEffectiveUnitPrice(batch, now, { verifiedNgo: isNgo });
  const remaining = Math.max(0, Number(batch.remainingQty) || 0);
  const disabled = time === '00:00';
  // Under 30 minutes to the pickup cutoff: the countdown turns coral.
  const urgent = new Date(batch.expiresAt).getTime() - now <= 30 * 60 * 1000;
  const barangay = String(batch.merchantId?.barangay || '').replace(/\bunspecified\b/gi, '').trim();
  const municipality = String(batch.merchantId?.municipality || '').replace(/\bunspecified\b/gi, '').trim();
  const merchantLocation = barangay || municipality || 'Iloilo Province';
  const photoUrl = safeImageUrl(batch.photoUrl) || '/demo-images/pandesal.svg';
  const title = batch.isMagicBayong ? 'Surprise Magic Bayong' : batch.itemName;
  const storeName = batch.merchantId?.storeName || 'Local food partner';
  const wasPrice = Number(batch.originalPrice);
  const discount = !free && Number.isFinite(wasPrice) && wasPrice > shownPrice ? Math.round((1 - shownPrice / wasPrice) * 100) : 0;
  const closed = disabled || remaining === 0;
  // The whole card opens the reservation: one invisible button covers it, and
  // the report flag sits above that button so it still gets its own tap.
  return <article className={`batch-card rs-card ${closed ? 'is-closed' : 'is-tappable'}`}>
    {!closed && <button type="button" className="rs-card-tap" onClick={() => onClaim(batch)} aria-label={`Reserve ${title} from ${storeName}`} />}
    <div className="rs-card-media">
      <img className="batch-card-photo" src={photoUrl} alt={title} loading="lazy" onError={event => { event.currentTarget.onerror = null; event.currentTarget.src = '/demo-images/pandesal.svg'; }} />
      <button type="button" className="report-link" onClick={() => onReport(batch)} aria-label={`Report ${title}`} title="Report this listing"><FlagIcon /></button>
      <span className={`rs-stock-pill ${remaining <= 2 ? 'is-low' : ''}`}>{remaining} left</span>
      {discount > 0 && <span className="rs-discount-pill">-{discount}%</span>}
    </div>
    <div className="batch-card-info">
      <div className="batch-item">
        <h2 title={batch.itemName}>{title}</h2>
        <p className="rs-card-store" title={storeName}>{storeName}</p>
        <p className="rs-card-place" title={`${merchantLocation}${distanceLabel ? ` · ${distanceLabel}` : ''}`}>{distanceLabel ? `${distanceLabel} · ${merchantLocation}` : merchantLocation}</p>
      </div>
      {Number(batch.verifiedSpoilageFlags) === 1 && <p className="verified-spoilage-warning" role="status">⚠ 1 verified spoilage report · under admin review</p>}
      {showNgoPriority && <span className="ngo-priority-badge">NGO priority until {new Date(batch.ngoPriorityUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>}
      <div className="rs-card-offer">
        <span className="rs-card-price">{free || (flashActive && isNgo) ? 'Free for NGOs' : <>₱{shownPrice.toFixed(2)}{discount > 0 && <del>₱{wasPrice.toFixed(2)}</del>}</>}</span>
        {!closed && <span className={`rs-pickup-time ${urgent ? 'is-urgent' : ''}`} title="Pick up before this time"><ClockIcon />{new Date(batch.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>}
      </div>
      {closed && <p className="rs-card-closed">Closed</p>}
    </div>
  </article>;
}

function ClockIcon() {
  return <svg viewBox="0 0 24 24" width="14" height="14" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.9" /><path d="M12 7.5V12l3 2" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function FlagIcon() {
  return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true"><path d="M6 20V4.5M6 5h10l-2 3.5L16 12H6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
