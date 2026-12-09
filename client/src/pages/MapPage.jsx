import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../utils/api.js';
import { serverNow } from '../utils/serverClock.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { directionsUrl } from '../utils/directions.js';
import BatchMap from '../components/BatchMap.jsx';
import './ResidentMarket.css';

// Resident map page: every verified store and the food posted right now.
// The map fills the page; round controls float on it, and a row of store
// cards sits over its bottom edge. Tapping a card (or a live pin) flies the
// map to that store and highlights its card.

function toLatLng(value) {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [first, second] = value.map(Number);
  if (![first, second].every(Number.isFinite)) return null;
  return Math.abs(first) <= 90 && Math.abs(second) > 90 ? [first, second] : [second, first];
}

function distanceKm(from, to) {
  const a = toLatLng(from); const b = toLatLng(to);
  if (!a || !b) return null;
  const rad = degrees => degrees * Math.PI / 180;
  const dLat = rad(b[0] - a[0]); const dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

const formatTime = value => new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const formatDistance = km => (km == null ? '' : km < 1 ? `${Math.max(1, Math.round(km * 1000))} m` : `${km.toFixed(1)} km`);

function Icon({ name }) {
  const paths = {
    back: <path d="M14.5 6l-6 6 6 6" />,
    plus: <path d="M12 5v14M5 12h14" />,
    minus: <path d="M5 12h14" />,
    locate: <><circle cx="12" cy="12" r="3.2" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21" /><circle cx="12" cy="12" r="7" /></>,
    route: <><path d="M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" /><path d="M8 17h6.5a3.5 3.5 0 0 0 0-7h-5a3.5 3.5 0 0 1 0-7H16" /></>,
  };
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

export default function MapPage({ session }) {
  const location = useLocation();
  const routeFocusId = location.state?.partnerId ? String(location.state.partnerId) : '';
  const [batches, setBatches] = useState([]);
  const [partners, setPartners] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState(routeFocusId);
  const [focus, setFocus] = useState(null);
  const [userCoords, setUserCoords] = useState(null);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState('');
  const mapRef = useRef(null);
  const railRef = useRef(null);
  const viewerIsVerifiedNgo = session?.role === 'ngo' && (session?.verificationStatus === 'verified' || session?.verified === true);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const [batchResult, partnerResult] = await Promise.allSettled([
        api.get('/batches', { params: { limit: 100 }, signal: controller.signal }),
        api.get('/batches/partners', { signal: controller.signal }),
      ]);
      if (controller.signal.aborted) return;
      if (batchResult.status === 'fulfilled') setBatches(Array.isArray(batchResult.value.data?.data?.batches) ? batchResult.value.data.data.batches : []);
      if (partnerResult.status === 'fulfilled') setPartners(Array.isArray(partnerResult.value.data?.data?.partners) ? partnerResult.value.data.data.partners : []);
      setError(batchResult.status === 'rejected' && partnerResult.status === 'rejected' ? 'Stores could not load just now. Check your connection and try again.' : '');
      setLoading(false);
    };
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, []);

  // Same rule as the food list: residents only see food they can reserve now.
  const viewable = useMemo(() => {
    const now = serverNow();
    return batches.filter(batch => viewerIsVerifiedNgo || (!batch.isDonationOnly && !batch.reservedForNgoId
      && !(batch.ngoPriorityUntil && new Date(batch.ngoPriorityUntil).getTime() > now)));
  }, [batches, viewerIsVerifiedNgo]);

  // One card per store: live stores first (soonest cutoff first), then the rest,
  // nearest first once the resident has shared their location.
  const stores = useMemo(() => {
    const byId = new Map(partners.map(partner => [String(partner._id), { ...partner, packs: 0, batchCount: 0, closesAt: null }]));
    for (const batch of viewable) {
      const merchant = batch.merchantId;
      if (!merchant?._id) continue;
      const id = String(merchant._id);
      const store = byId.get(id) || { ...merchant, packs: 0, batchCount: 0, closesAt: null };
      store.packs += Math.max(0, Number(batch.remainingQty) || 0);
      store.batchCount += 1;
      if (!store.closesAt || new Date(batch.expiresAt) < new Date(store.closesAt)) store.closesAt = batch.expiresAt;
      byId.set(id, store);
    }
    return [...byId.values()]
      .map(store => ({ ...store, distance: userCoords ? distanceKm(userCoords, store.location?.coordinates) : null }))
      .sort((a, b) => (b.batchCount > 0) - (a.batchCount > 0)
        || (a.distance ?? Infinity) - (b.distance ?? Infinity)
        || (a.closesAt && b.closesAt ? new Date(a.closesAt) - new Date(b.closesAt) : 0)
        || String(a.storeName).localeCompare(String(b.storeName)));
  }, [partners, viewable, userCoords]);
  const liveCount = stores.filter(store => store.batchCount > 0).length;
  const selected = stores.find(store => String(store._id) === selectedId) || null;

  // A store chosen on the home page: fly there once the stores have loaded.
  useEffect(() => {
    if (!routeFocusId || focus) return;
    const store = stores.find(item => String(item._id) === routeFocusId);
    if (store) setFocus(store);
  }, [routeFocusId, stores, focus]);

  // Keep the highlighted card in view in the rail.
  useEffect(() => {
    if (!selectedId) return;
    railRef.current?.querySelector(`[data-store="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [selectedId]);

  const chooseStore = useCallback(store => { setSelectedId(String(store._id)); setFocus({ ...store }); }, []);
  const choosePin = useCallback(batch => { if (batch.merchantId?._id) setSelectedId(String(batch.merchantId._id)); }, []);

  function locateMe() {
    if (locating) return;
    setLocateError('');
    if (!navigator.geolocation?.getCurrentPosition) { setLocateError('Location isn’t available in this browser.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(position => {
      const coords = [Number(position.coords.longitude), Number(position.coords.latitude)];
      setUserCoords(coords);
      setFocus({ _id: 'you', location: { coordinates: coords } });
      setLocating(false);
    }, () => { setLocateError('Allow location for this site in your browser settings, then try again.'); setLocating(false); }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  }

  const handleReady = useCallback(map => { mapRef.current = map; }, []);
  const zoom = step => { const map = mapRef.current; if (map) (step > 0 ? map.zoomIn() : map.zoomOut()); };

  return <main className="market-shell rs rs-map-page" id="main-content">
    <section className="rs-map-stage" aria-label="Map of stores and food">
      <BatchMap batches={viewable} partners={partners} focusedPartner={focus} userCoords={userCoords} onSelect={choosePin} onReady={handleReady} className="rs-map-canvas" />

      <header className="rs-map-float rs-map-float-top">
        <Link to="/" className="rs-map-button" aria-label="Back to food list"><Icon name="back" /></Link>
        <div className="rs-map-titlecard">
          <h1 className="rs-map-title">{selected?.storeName || 'Food near you'}</h1>
          <p className="rs-map-sub" aria-live="polite">{loading ? 'Loading stores…' : error || (liveCount
            ? `${liveCount} with food now · ${stores.length} ${stores.length === 1 ? 'store' : 'stores'}`
            : `${stores.length} ${stores.length === 1 ? 'store' : 'stores'} · no food posted yet`)}</p>
        </div>
      </header>

      <div className="rs-map-float rs-map-controls">
        <div className="rs-map-zoom" role="group" aria-label="Zoom">
          <button type="button" onClick={() => zoom(1)} aria-label="Zoom in"><Icon name="plus" /></button>
          <button type="button" onClick={() => zoom(-1)} aria-label="Zoom out"><Icon name="minus" /></button>
        </div>
        <button type="button" className={`rs-map-button ${userCoords ? 'is-on' : ''}`} onClick={locateMe} disabled={locating} aria-label={locating ? 'Finding your location' : 'Show my location'}><span className={locating ? 'rs-spin' : ''}><Icon name="locate" /></span></button>
      </div>
      {locateError && <p className="rs-map-toast" role="status">{locateError}</p>}

      <div className="rs-map-float rs-map-rail-wrap">
        <ul className="rs-map-rail" ref={railRef} aria-label="Stores">
          {stores.map(store => {
            const id = String(store._id);
            const live = store.batchCount > 0;
            const photo = safeImageUrl(store.storefrontPhotoUrl);
            const latLng = toLatLng(store.location?.coordinates);
            const href = latLng ? directionsUrl(latLng[0], latLng[1]) : '';
            return <li key={id} data-store={id} className={`rs-store-card ${live ? 'is-live' : ''} ${selectedId === id ? 'is-selected' : ''}`}>
              <button type="button" className="rs-store-card-main" onClick={() => chooseStore(store)} aria-pressed={selectedId === id} aria-label={`Show ${store.storeName || 'store'} on the map`}>
                <span className="rs-store-avatar" aria-hidden="true">{photo ? <img src={photo} alt="" loading="lazy" /> : String(store.storeName || 'S').trim().charAt(0).toUpperCase()}</span>
                <span className="rs-store-text">
                  <strong>{store.storeName || 'Verified store'}</strong>
                  <span className={`rs-store-status ${live ? 'is-live' : ''}`}>{live
                    ? `${store.packs} ${store.packs === 1 ? 'pack' : 'packs'} · until ${formatTime(store.closesAt)}`
                    : 'No food right now'}</span>
                  <span className="rs-store-place">{[store.barangay, store.municipality].filter(value => value && !/unspecified/i.test(value)).join(', ') || 'Iloilo'}{store.distance != null && ` · ${formatDistance(store.distance)}`}</span>
                </span>
              </button>
              {href && <a className="rs-store-route" href={href} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${store.storeName || 'this store'} (opens Google Maps)`}><Icon name="route" /></a>}
            </li>;
          })}
          {!loading && !stores.length && <li className="rs-store-card is-empty"><span className="rs-store-text"><strong>No verified stores yet</strong><span className="rs-store-place">Stores appear here once they pass the business check.</span></span></li>}
        </ul>
      </div>
    </section>
  </main>;
}
