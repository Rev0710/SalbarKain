import { useEffect, useMemo } from 'react';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { ILOILO_LOCALITIES } from '../utils/iloiloPlaces.js';
import { serverNow } from '../utils/serverClock.js';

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
      <div><p className="eyebrow">Iloilo surplus hubs</p><h2>Partner storefronts &amp; barangay radar</h2><p className="partner-hub-subtitle">Verified food partners across Iloilo City and nearby municipalities.</p></div>
    </div>
    <div className="partner-municipality-row" role="group" aria-label="Filter partners by municipality">
      {municipalities.map((town) => <button key={town} type="button" className={`partner-municipality-pill ${selectedMunicipality === town ? 'active' : ''}`} aria-pressed={selectedMunicipality === town} aria-label={`${town}, ${storesIn(town)} verified ${storesIn(town) === 1 ? 'store' : 'stores'}, ${activeBatchesIn(town)} with food posted now`} title={`${storesIn(town)} ${storesIn(town) === 1 ? 'store' : 'stores'} · ${activeBatchesIn(town)} live ${activeBatchesIn(town) === 1 ? 'listing' : 'listings'}`} onClick={() => onMunicipalityChange(town)}>{town}{activeBatchesIn(town) > 0 && <i className="partner-municipality-dot" aria-hidden="true" />}<span>{storesIn(town)}</span></button>)}
    </div>
    <div className="partner-radar-list" aria-live="polite">
      {loading && <p className="partner-radar-note" role="status">Loading verified food partners…</p>}
      {error && !directory.length && <p className="partner-radar-note" role="status">Partner locations could not load just now. Try refreshing the marketplace.</p>}
      {!loading && !filtered.length && <div className="partner-radar-empty"><h3>No verified partners in this filter yet</h3><p>Verified local bakeries, eateries, groceries, and shelters will appear here.</p></div>}
      {filtered.map((store) => {
        const activePacks = Math.max(0, Number(store.activePackCount) || 0);
        const activeBatchCount = Math.max(0, Number(store.activeBatchCount) || 0);
        const closesAt = store.closesAt ? new Date(store.closesAt) : null;
        const urgent = activeBatchCount > 0 && closesAt && closesAt.getTime() - serverNow() <= 45 * 60 * 1000;
        return <article className="partner-store-row" key={store._id}>
          <div className="partner-store-main">
            <div className="partner-store-name-line">{safeImageUrl(store.storefrontPhotoUrl) && <img className="partner-store-avatar" src={safeImageUrl(store.storefrontPhotoUrl)} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; event.currentTarget.nextElementSibling.hidden = false; }} />}<span className="partner-store-avatar partner-store-avatar-fallback" aria-hidden="true" hidden={Boolean(safeImageUrl(store.storefrontPhotoUrl))}>{(store.storeName || 'S').trim().charAt(0).toUpperCase()}</span><h3 title={store.storeName}>{store.storeName || 'Verified food partner'}</h3><span className="partner-verified" title="KYB verified">✓ Verified</span></div>
            <p className="partner-store-location">{partnerLocation(store)}{Number.isFinite(store.distanceKm) && <span className="partner-distance"> · {formatDistance(store.distanceKm)}</span>}</p>
            <p className={`partner-store-status ${urgent ? 'urgent' : activeBatchCount ? 'available' : 'upcoming'}`}>
              {activeBatchCount > 0 ? `${activePacks} ${activePacks === 1 ? 'pack' : 'packs'} active · Pickup until ${formatTime(store.closesAt) || 'soon'}` : idleStatus(store)}
            </p>
          </div>
          <button type="button" className="partner-navigate" onClick={() => onNavigate?.(store)} aria-label={`Show ${store.storeName || 'partner store'} on the Iloilo map`}>Show on map <span aria-hidden="true">⌖</span></button>
        </article>;
      })}
      {!loading && !error && <p className="partner-radar-footnote">Numbers show verified stores in each area; a green dot means food is posted there now. Store hours are set by each store, so check a batch’s pickup cutoff before travelling.</p>}
    </div>
  </aside>;
}
