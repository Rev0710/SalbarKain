import { useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { ILOILO_LOCALITIES } from '../utils/iloiloPlaces.js';
import { serverNow } from '../utils/serverClock.js';
import { artSrc } from './EditorialKit.jsx';

function normalizedMunicipality(value = '') {
  const text = String(value || '').trim().replace(/\s+/g, ' ');
  if (!text || /^unspecified$/i.test(text) || /^iloilo province$/i.test(text)) return '';
  if (/^other iloilo municipality$/i.test(text)) return 'Other Iloilo Municipality';
  const normalized = text.toLowerCase()
    .replace(/^(municipality|city)\s+of\s+/, '')
    .replace(/\s+municipality$/, '')
    .trim();
  if (normalized === 'iloilo' || normalized === 'iloilo city') return 'Iloilo City';
  const baseline = ILOILO_LOCALITIES.find(name => name.toLowerCase() === normalized);
  if (baseline) return baseline;
  return normalized.replace(/\b\w/g, character => character.toUpperCase());
}

function canonicalMunicipality(value = '') {
  return normalizedMunicipality(value);
}

function cleanLocationPart(value = '') {
  return String(value).replace(/\bunspecified\b/gi, '').replace(/[\s,·-]+/g, ' ').trim();
}

function partnerLocation(store) {
  const barangay = cleanLocationPart(store.barangay);
  const municipality = cleanLocationPart(store.municipality);
  if (barangay && municipality) return [barangay, canonicalMunicipality(municipality)].join(' · ');
  return cleanLocationPart(store.address) || 'Iloilo Province';
}

function fromBatches(batches) {
  const stores = new Map();
  for (const batch of batches) {
    const merchant = batch.merchantId;
    if (!merchant?._id) continue;
    const id = String(merchant._id);
    const current = stores.get(id) || {
      _id: id,
      storeName: merchant.storeName || 'Verified food partner',
      address: merchant.address || '',
      barangay: merchant.barangay || '',
      municipality: merchant.municipality || '',
      location: merchant.location,
      storefrontPhotoUrl: merchant.storefrontPhotoUrl || '',
      closingTime: merchant.defaultClosingTime || '',
      openingTime: merchant.defaultOpeningTime || '',
      verificationStatus: 'verified',
      activeBatchCount: 0,
      activePackCount: 0,
      closesAt: null,
    };
    current.activeBatchCount += 1;
    current.activePackCount += Math.max(0, Number(batch.remainingQty) || 0);
    if (!current.closesAt || new Date(batch.expiresAt) < new Date(current.closesAt)) current.closesAt = batch.expiresAt;
    stores.set(id, current);
  }
  return [...stores.values()];
}

// "20:30" -> "8:30 PM" (store hours are saved in Philippine time).
function formatClock(value) {
  if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) return '';
  const [hours, minutes] = value.split(':').map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`;
}

// What a buyer should know about a store with nothing posted right now.
function idleStatus(store) {
  const closes = formatClock(store.closingTime);
  const opens = formatClock(store.openingTime);
  if (store.openNow === true) return closes ? `Open now · closes ${closes} · No food posted yet` : 'Open now · No food posted yet';
  if (store.openNow === false) return opens ? `Closed · opens ${opens}` : 'Closed now';
  return closes ? `No food posted right now · usually closes ${closes}` : 'No food posted right now';
}

function formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export default function IloiloPartnerPanel({ partners, fallbackBatches, loading, error, selectedMunicipality, onMunicipalityChange, onNavigate, userCoords, distanceKmFromGeoJson, formatDistance }) {
  const directory = useMemo(() => {
    const listed = Array.isArray(partners) ? partners : [];
    const fallback = fromBatches(Array.isArray(fallbackBatches) ? fallbackBatches : []);
    const merged = new Map(listed.map((store) => [String(store._id), store]));
    for (const store of fallback) if (!merged.has(String(store._id))) merged.set(String(store._id), store);
    return [...merged.values()];
  }, [partners, fallbackBatches]);
  // Town filters come from the stores themselves: a town appears as soon as one
  // verified store is located there, ordered by how many stores it has.
  const municipalities = useMemo(() => {
    const counts = new Map();
    for (const store of directory) {
      const town = normalizedMunicipality(store?.municipality);
      if (town) counts.set(town, (counts.get(town) || 0) + 1);
    }
    const towns = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en', { sensitivity: 'base' }))
      .map(([town]) => town);
    return ['All Iloilo', ...towns];
  }, [directory]);
  // If the chosen town no longer has stores (for example a store moved), go back to all.
  useEffect(() => {
    if (!loading && selectedMunicipality && !municipalities.includes(selectedMunicipality)) onMunicipalityChange?.('All Iloilo');
  }, [loading, municipalities, selectedMunicipality, onMunicipalityChange]);
  const filtered = useMemo(() => {
    const matching = directory.filter((store) => selectedMunicipality === 'All Iloilo' || canonicalMunicipality(store.municipality) === selectedMunicipality);
    if (!userCoords) return matching;
    return matching.map(store => ({ ...store, distanceKm: distanceKmFromGeoJson(userCoords, store.location) }))
      .sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
  }, [directory, selectedMunicipality, userCoords, distanceKmFromGeoJson]);
  const storesIn = municipality => directory.filter(store => municipality === 'All Iloilo' || canonicalMunicipality(store.municipality) === municipality).length;
  const activeBatchesIn = municipality => {
    const batches = Array.isArray(fallbackBatches) ? fallbackBatches : [];
    return batches.filter(batch => municipality === 'All Iloilo' || canonicalMunicipality(batch?.merchantId?.municipality) === municipality).length;
  };
  return <aside className="partner-hub-shell" aria-label="Iloilo surplus hubs and pickup radar">
    <div className="partner-hub-header">
      <div><p className="eyebrow">Verified stores</p><h2>Stores near you</h2><p className="partner-hub-subtitle">Every store here passed a business check. A green dot on a town means food is posted there now.</p></div>
    </div>
    <div className="partner-municipality-row" role="group" aria-label="Filter partners by municipality">
      {municipalities.map((town) => <button key={town} type="button" className={`partner-municipality-pill ${selectedMunicipality === town ? 'active' : ''}`} aria-pressed={selectedMunicipality === town} aria-label={`${town}, ${storesIn(town)} verified ${storesIn(town) === 1 ? 'store' : 'stores'}, ${activeBatchesIn(town)} with food posted now`} title={`${storesIn(town)} ${storesIn(town) === 1 ? 'store' : 'stores'} · ${activeBatchesIn(town)} live ${activeBatchesIn(town) === 1 ? 'listing' : 'listings'}`} onClick={() => onMunicipalityChange(town)}>{town === 'All Iloilo' ? 'All' : town}{activeBatchesIn(town) > 0 && <i className="partner-municipality-dot" aria-hidden="true" />}<span>{storesIn(town)}</span></button>)}
    </div>
    <div className="partner-radar-list" aria-live="polite">
      {loading && <p className="partner-radar-note" role="status">Loading verified food partners…</p>}
      {error && !directory.length && <p className="partner-radar-note" role="status">Partner locations could not load just now. Try refreshing the marketplace.</p>}
      {!loading && !filtered.length && <div className="partner-radar-empty"><h3>No verified stores here yet</h3><p>Bakeries, eateries and groceries appear here once they pass the business check.</p></div>}
      {filtered.map((store) => {
        const activePacks = Math.max(0, Number(store.activePackCount) || 0);
        const activeBatchCount = Math.max(0, Number(store.activeBatchCount) || 0);
        const closesAt = store.closesAt ? new Date(store.closesAt) : null;
        const urgent = activeBatchCount > 0 && closesAt && closesAt.getTime() - serverNow() <= 45 * 60 * 1000;
        const photo = safeImageUrl(store.storefrontPhotoUrl);
        const name = store.storeName || 'Verified food partner';
        const live = activeBatchCount > 0;
        const status = live ? `${activePacks} ${activePacks === 1 ? 'pack' : 'packs'} left` : store.openNow === false ? 'Closed now' : 'No food yet';
        const idleSide = Number.isFinite(store.distanceKm) ? ['away', formatDistance(store.distanceKm)] : formatClock(store.closingTime) ? ['closes', formatClock(store.closingTime)] : null;
        return <article className={`partner-store-row ${live ? 'is-live' : ''}`} key={store._id}>
          <div className="partner-store-media">
            {photo
              ? <img className="partner-store-photo" src={photo} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />
              : <img className="partner-store-art" src={artSrc('store', true)} alt="" loading="lazy" />}
            <span className={`partner-store-chip ${urgent ? 'urgent' : live ? 'live' : ''}`}>
              {live
                ? <><i className="partner-store-chip-dot" aria-hidden="true" />{urgent ? 'Closing soon' : 'Food now'}</>
                : <><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.4 6.6 11.4 12.5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>Verified</>}
            </span>
            <button type="button" className="partner-navigate" onClick={() => onNavigate?.(store)} aria-label={`Show ${name} on the map`} title="Show on map">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.4" /></svg>
            </button>
          </div>
          <div className="partner-store-body">
            <div className="partner-store-main">
              <h3 title={name}>{/^[a-f0-9]{24}$/i.test(String(store._id)) ? <Link className="partner-store-link" to={`/stores/${store._id}`} aria-label={`${name}: see all food from this store`}>{name}</Link> : name}</h3>
              <p className="partner-store-location">{partnerLocation(store)}<span aria-hidden="true"> · </span><span className={`partner-store-status ${urgent ? 'urgent' : live ? 'available' : 'upcoming'}`} title={live ? undefined : idleStatus(store)}>{status}</span></p>
            </div>
            <p className="partner-store-side">{live
              ? <><span>until</span><strong>{formatTime(store.closesAt) || 'soon'}</strong></>
              : idleSide && <><span>{idleSide[0]}</span><strong>{idleSide[1]}</strong></>}</p>
          </div>
        </article>;
      })}
      {!loading && !error && <p className="partner-radar-footnote">Store hours come from each store. Check a batch’s pickup cutoff before you travel.</p>}
    </div>
  </aside>;
}
