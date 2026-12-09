import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../utils/api.js';
import BatchCard from '../components/BatchCard.jsx';
import ReportModal from '../components/ReportModal.jsx';
import IloiloPartnerPanel from '../components/IloiloPartnerPanel.jsx';
import BatchMap from '../components/BatchMap.jsx';

import { BatchSkeletons } from '../components/LoadingSkeletons.jsx';
import { getDeviceToken, getGuestProfile } from '../utils/identity.js';
import { getEffectiveUnitPrice, isFlashDropActive } from '../utils/pricing.js';
import { serverNow } from '../utils/serverClock.js';
import usePullToRefresh from '../utils/usePullToRefresh.js';
import { MARKET_REFRESHED_EVENT } from '../utils/events.js';

const FILTERS = ['All', 'Under ₱30', 'Surprise Magic Bayong', 'Last-Hour Flash Drop', 'Free for NGOs'];
function matchesMunicipality(value = '', selected = 'All Iloilo') {
  if (selected === 'All Iloilo') return true;
  const raw = String(value).trim().toLowerCase();
  const normalized = raw.replace(/^(municipality|city)\s+of\s+/, '').replace(/\s+municipality$/, '').trim();
  if (selected === 'Iloilo City') return raw === 'city of iloilo' || normalized === 'iloilo' || normalized === 'iloilo city';
  return normalized === selected.toLowerCase();
}

function distanceKmFromGeoJson(fromCoords, location) {
  const toCoords = location?.coordinates;
  if (!Array.isArray(fromCoords) || fromCoords.length !== 2 || !Array.isArray(toCoords) || toCoords.length !== 2) return null;
  const normalize = (pair) => {
    const [first, second] = pair.map(Number);
    if (![first, second].every(Number.isFinite)) return null;
    return Math.abs(first) <= 90 && Math.abs(second) > 90 ? [second, first] : [first, second];
  };
  const [fromLng, fromLat] = normalize(fromCoords) || [];
  const [toLng, toLat] = normalize(toCoords) || [];
  if (![fromLng, fromLat, toLng, toLat].every(Number.isFinite)) return null;
  const radians = degrees => degrees * (Math.PI / 180);
  const latitudeDelta = radians(toLat - fromLat);
  const longitudeDelta = radians(toLng - fromLng);
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(fromLat)) * Math.cos(radians(toLat)) * Math.sin(longitudeDelta / 2) ** 2;
  const boundedA = Math.min(1, Math.max(0, a));
  return 6371 * 2 * Math.atan2(Math.sqrt(boundedA), Math.sqrt(1 - boundedA));
}

function formatDistance(km) {
  if (!Number.isFinite(km) || km < 0) return '';
  if (km < 1) return `${Math.max(1, Math.round(km * 1000))} m away`;
  return `${km.toFixed(1)} km away`;
}

// The circle that drops in under the header while pulling, then spins.
function PullIndicator({ distance, phase, threshold }) {
  const progress = Math.min(1, distance / threshold);
  return <>
    <div className={`pull-indicator is-${phase}`} style={{ '--pull': `${distance}px`, '--pull-progress': progress }} aria-hidden="true">
      <svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v5h-5" /></svg>
    </div>
    <p className="sr-only" role="status" aria-live="polite">{phase === 'refreshing' ? 'Updating listings' : ''}</p>
  </>;
}

export default function MarketplacePage({ session, onClaim, onPartnerSignIn, onNotice, refreshTrigger = 0 }) {
  // NGO-only food (donations, priority windows) is listed for verified NGOs only.
  const viewerIsVerifiedNgo = session?.role === 'ngo' && (session?.verificationStatus === 'verified' || session?.verified === true);
  const navigate = useNavigate();
  const [batches, setBatches] = useState([]); const [partners, setPartners] = useState([]); const [partnerError, setPartnerError] = useState(''); const [filter, setFilter] = useState('All'); const [municipality, setMunicipality] = useState('All Iloilo'); const [loading, setLoading] = useState(true); const [partnersLoading, setPartnersLoading] = useState(true); const [error, setError] = useState(''); const [selected, setSelected] = useState(null);
  const [now, setNow] = useState(serverNow());
  const [offline, setOffline] = useState(() => !navigator.onLine);
  const [userCoords, setUserCoords] = useState(null);
  const [locationStatus, setLocationStatus] = useState('idle');
  const [reportBatch, setReportBatch] = useState(null);
  const [focusedPartner, setFocusedPartner] = useState(null);
  const [reportBusy, setReportBusy] = useState(false);
  const hasLoadedBatches = useRef(false);
  const origin = useMemo(() => userCoords ? { lng: userCoords[0], lat: userCoords[1] } : null, [userCoords]);
  const refresh = useCallback(async (signal, point, { quiet = false } = {}) => {
    if (!hasLoadedBatches.current) setLoading(true);
    if (!quiet) setError('');
    try { const params = point ? { lat: point.lat, lng: point.lng, radius: 50000, limit: 100 } : { limit: 100 }; const { data } = await api.get('/batches', { params, signal }); setBatches(Array.isArray(data?.data?.batches) ? data.data.batches : []); hasLoadedBatches.current = true; }
    catch (err) { if (err.code !== 'ERR_CANCELED' && !quiet) setError(err.response?.data?.message || 'The live marketplace is unavailable. Try again shortly.'); }
    finally { hasLoadedBatches.current = true; setLoading(false); }
  }, []);
  // Partner locations. A failed request (e.g. the server waking up) keeps the
  // last good list and retries, instead of showing "0 verified partners".
  const partnersRef = useRef(partners);
  partnersRef.current = partners;
  const loadPartners = useCallback(async (signal, { quiet = false } = {}) => {
    if (!quiet) { setPartnersLoading(true); setPartnerError(''); }
    for (let attempt = 0; attempt < (quiet ? 1 : 3); attempt += 1) {
      try {
        const { data } = await api.get('/batches/partners', { signal });
        setPartners(Array.isArray(data?.data?.partners) ? data.data.partners : []);
        setPartnerError('');
        break;
      } catch (err) {
        if (err.code === 'ERR_CANCELED' || signal?.aborted) return;
        if (attempt === (quiet ? 0 : 2)) { if (!partnersRef.current.length) setPartnerError(err.response?.data?.message || 'Verified partner locations are temporarily unavailable.'); break; }
        await new Promise(resolve => window.setTimeout(resolve, 4000 * (attempt + 1)));
      }
    }
    if (!signal?.aborted) setPartnersLoading(false);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void loadPartners(controller.signal);
    return () => controller.abort();
  }, [refreshTrigger, loadPartners]);
  useEffect(() => { const c = new AbortController(); refresh(c.signal, origin); return () => c.abort(); }, [refresh, refreshTrigger, session?.token, origin]);
  useEffect(() => { const online = () => setOffline(false); const offlineEvent = () => setOffline(true); window.addEventListener('online', online); window.addEventListener('offline', offlineEvent); return () => { window.removeEventListener('online', online); window.removeEventListener('offline', offlineEvent); }; }, []);
  useEffect(() => { const timer = window.setInterval(() => setNow(serverNow()), 15_000); return () => window.clearInterval(timer); }, []);
  // Pick up batches that merchants post or remove without a manual refresh.
  // Quiet: a failed background check never replaces the list with an error.
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      void refresh(undefined, origin, { quiet: true });
      if (!partnersRef.current.length) void loadPartners(undefined, { quiet: true });
    };
    const timer = window.setInterval(check, 30_000);
    document.addEventListener('visibilitychange', check);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [refresh, origin, loadPartners]);

  function locateMe() {
    if (locationStatus === 'locating') return;
    setLocationStatus('locating');
    if (!navigator.geolocation?.getCurrentPosition) {
      setUserCoords(null);
      setLocationStatus('denied');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      position => {
        const lat = Number(position.coords.latitude);
        const lng = Number(position.coords.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          setUserCoords(null);
          setLocationStatus('denied');
          return;
        }
        setUserCoords([lng, lat]);
        setLocationStatus('active');
      },
      () => {
        setUserCoords(null);
        setLocationStatus('denied');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  }
  // Pull down to refresh (touch, wheel or trackpad), plus a quiet refresh every
  // minute while the page is open and whenever the person comes back to it.
  const refreshingRef = useRef(false);
  const lastRefreshAt = useRef(Date.now());
  const refreshMarketplace = useCallback(async ({ quiet = false } = {}) => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    const controller = new AbortController();
    try {
      await Promise.all([refresh(controller.signal, origin, { quiet }), loadPartners(controller.signal, { quiet: true })]);
      lastRefreshAt.current = Date.now();
      window.dispatchEvent(new Event(MARKET_REFRESHED_EVENT));
    } finally {
      refreshingRef.current = false;
    }
  }, [origin, refresh, loadPartners]);
  const pull = usePullToRefresh(refreshMarketplace);
  useEffect(() => {
    const quietRefresh = () => { if (document.visibilityState === 'visible' && navigator.onLine) void refreshMarketplace({ quiet: true }); };
    const timer = window.setInterval(quietRefresh, 60_000);
    const onReturn = () => { if (Date.now() - lastRefreshAt.current > 30_000) quietRefresh(); };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('online', quietRefresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onReturn); window.removeEventListener('online', quietRefresh); };
  }, [refreshMarketplace]);
  // Buyers, merchants and guests only see food they can reserve now. The
  // server already leaves out donations and NGO-priority batches; this second
  // check (on server time) also drops a batch whose priority window started
  // after the list loaded.
  const viewableBatches = useMemo(() => batches.filter(batch => viewerIsVerifiedNgo || (!batch.isDonationOnly && !batch.reservedForNgoId
    && !(batch.ngoPriorityUntil && new Date(batch.ngoPriorityUntil).getTime() > now))), [batches, viewerIsVerifiedNgo, now]);
  const townBatches = useMemo(() => viewableBatches.filter(batch => matchesMunicipality(batch.merchantId?.municipality, municipality)), [viewableBatches, municipality]);
  const visible = useMemo(() => {
    const matching = townBatches.filter(batch => {
      const flashActive = Boolean(batch.isFlashDropEnabled && new Date(batch.expiresAt).getTime() - now <= 30 * 60 * 1000);
      return filter === 'All'
        || (filter === 'Under ₱30' && !batch.isDonationOnly && Number(batch.price) < 30)
        || (filter === 'Surprise Magic Bayong' && batch.isMagicBayong)
        || (filter === 'Last-Hour Flash Drop' && flashActive)
        || (filter === 'Free for NGOs' && batch.isDonationOnly);
    });
    if (!userCoords) return matching;
    return matching.map(batch => ({ ...batch, distanceKm: distanceKmFromGeoJson(userCoords, batch.merchantId?.location) }))
      .sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
  }, [townBatches, filter, now, userCoords]);
  function claim(batch) { const isVerifiedNgo = session?.role === 'ngo' && (session?.verificationStatus === 'verified' || session?.verified === true); const flashActive = isFlashDropActive(batch); const priorityActive = batch.ngoPriorityUntil && new Date(batch.ngoPriorityUntil).getTime() > serverNow(); if ((batch.isDonationOnly || priorityActive) && !isVerifiedNgo) { onNotice(batch.isDonationOnly ? 'NGO Donation Only. This batch is reserved for verified NGO and shelter accounts.' : `Reserved for Verified NGOs until ${new Date(batch.ngoPriorityUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`); if (batch.isDonationOnly && !session) onPartnerSignIn(); return; } onClaim({ ...batch, verifiedNgo: isVerifiedNgo, flashActive, quotePrice: getEffectiveUnitPrice(batch, serverNow(), { verifiedNgo: isVerifiedNgo }) }); }
  async function submitReport({ type, note, photoProof }) {
    if (!reportBatch || reportBusy) return;
    setReportBusy(true);
    try {
      const batch = reportBatch;
      const guest = getGuestProfile();
      const body = new FormData();
      body.append('deviceToken', getDeviceToken()); body.append('phone', guest.phone || '');
      body.append('reason', type); body.append('note', note || '');
      if (photoProof) body.append('photoProof', photoProof, photoProof.name || 'report-proof.jpg');
      const { data } = await api.patch(`/batches/${batch._id}/report`, body, { headers: { 'Content-Type': 'multipart/form-data' } });
      onNotice(data.data.hidden ? 'This listing has been hidden and sent for review.' : type === 'spoilage' ? 'Food safety report recorded.' : 'Thanks. Your report was recorded.');
      if (data.data.hidden) setBatches(current => current.filter(item => item._id !== batch._id));
      setReportBatch(null);
    } catch (err) { onNotice(err.response?.data?.message || 'This listing could not be reported right now.'); }
    finally { setReportBusy(false); }
  }
  // Tapping a pin highlights its card but keeps the map in view, so the pin's popup (with Get directions) stays on screen.
  const selectOnMap = useCallback(batch => { setSelected(batch._id); }, []);
  const navigateToPartner = useCallback(partner => {
    setFocusedPartner(partner || null);
    document.querySelector('.buyer-map-showcase')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);
  const [mobileTab, setMobileTab] = useState('list');
  // A new-food alert opens /?batch=<id>: highlight that listing and scroll to it.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedBatch = searchParams.get('batch');
  useEffect(() => {
    if (!linkedBatch || loading) return;
    const found = batches.find(batch => String(batch._id) === linkedBatch);
    if (found) {
      setSelected(found._id);
      setMobileTab('list');
      window.requestAnimationFrame(() => document.querySelector(`[data-batch="${CSS.escape(found._id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    } else {
      onNotice?.('That listing is no longer available. Here’s what’s still open.');
    }
    setSearchParams(params => { params.delete('batch'); return params; }, { replace: true });
  }, [linkedBatch, loading, batches, onNotice, setSearchParams]);
  function resetFilters() { setFilter('All'); setMunicipality('All Iloilo'); }
  function postSurplus() { if (session?.role === 'merchant') navigate('/workspace'); else onPartnerSignIn(); }
  return <main className="market-shell">
    <PullIndicator {...pull} />
    {offline && <div className="alert-banner mb-4" role="alert">You’re offline. Reconnect to refresh batches and make a pickup reservation.</div>}
    <div className="market-heading">
      <div><p className="eyebrow">Local food rescue · Philippines</p><h1>Good food, Near by.</h1><p>Discover surplus from nearby food partners wherever you are.</p></div>
      <div className={`location-label location-${locationStatus}`} aria-live="polite">
        {locationStatus === 'locating' ? <button type="button" className="location-action locating" disabled><svg className="location-spinner" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray="42 16" /></svg>Locating...</button> : <>
          {locationStatus === 'active' && <span className="live-dot" aria-hidden="true" />}
          <span>{locationStatus === 'active' ? 'Sorted near your location' : 'Sorted by latest'}</span>
          {locationStatus !== 'denied' && <button type="button" className={`location-action ${locationStatus === 'idle' ? 'primary' : ''}`} onClick={locateMe}>{locationStatus === 'idle' ? 'Locate me' : 'Update'}</button>}
        </>}
      </div>
    </div>
    {locationStatus === 'denied' && <div className="location-denied-notice" role="status"><span>Location blocked — enable GPS in browser settings</span><button type="button" onClick={locateMe}>Retry</button></div>}
    <div className="market-filter-toolbar"><div className="filter-row" role="group" aria-label="Filter food batches">{(viewerIsVerifiedNgo ? FILTERS : FILTERS.filter(label => label !== 'Free for NGOs')).map(label => <button key={label} className={`filter-pill ${filter === label ? 'active' : ''}`} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}</div></div>
    <div className="mobile-market-tabs" role="tablist" aria-label="Marketplace view"><button role="tab" aria-selected={mobileTab === 'map'} className={mobileTab === 'map' ? 'active' : ''} onClick={() => setMobileTab('map')}>Partner hubs</button><button role="tab" aria-selected={mobileTab === 'list'} className={mobileTab === 'list' ? 'active' : ''} onClick={() => setMobileTab('list')}>Batches <span>{visible.length}</span></button></div>
    <div className="market-grid"><section className={`batch-list ${mobileTab === 'map' ? 'mobile-market-hidden' : ''}`} aria-label="Available surplus batches">{loading && <BatchSkeletons />}{error && <div className="empty-state" role="alert"><h2>Marketplace paused</h2><p>{error}</p><button className="secondary-button mt-4" onClick={() => void refreshMarketplace()}>Try again</button></div>}{!loading && !error && visible.length === 0 && <section className="evening-empty-state" aria-labelledby="evening-empty-title"><p className="eyebrow">Iloilo evening rescue schedule</p><h2 id="evening-empty-title">No batches match these filters yet</h2><p>Local bakeries and eateries typically post surplus between <strong>7:00 PM and 9:00 PM</strong>, near closing time.</p><div className="evening-schedule-window"><span>Typical drop window</span><strong>7:00–9:00 PM</strong></div><div className="evening-empty-actions"><button type="button" className="secondary-button" onClick={resetFilters}>Reset filters</button><button type="button" className="text-button" onClick={postSurplus}>Merchant? Post a batch</button></div></section>}{visible.map(batch => <div key={batch._id} data-batch={batch._id} className={selected === batch._id ? 'ring-2 ring-forest rounded-lg' : ''}><BatchCard batch={batch} isNgo={session?.role === 'ngo' && (session?.verificationStatus === 'verified' || session?.verified === true)} distanceLabel={formatDistance(batch.distanceKm)} onClaim={claim} onSignIn={onPartnerSignIn} onReport={setReportBatch} /></div>)}</section><div className={mobileTab === 'list' ? 'mobile-market-hidden' : ''}><IloiloPartnerPanel partners={partners} fallbackBatches={viewableBatches} loading={partnersLoading} error={partnerError} selectedMunicipality={municipality} onMunicipalityChange={setMunicipality} onNavigate={navigateToPartner} userCoords={userCoords} distanceKmFromGeoJson={distanceKmFromGeoJson} formatDistance={formatDistance} /></div></div>
    <section className="buyer-map-showcase" aria-labelledby="buyer-map-title">
      <div className="buyer-map-heading">
        <div><p className="eyebrow">Local pickup network</p><h2 id="buyer-map-title">Explore food rescue around Iloilo</h2><p>See active partner locations and surplus batches across Iloilo City and nearby towns.</p></div>
        <div className="buyer-map-summary" aria-label="Marketplace map summary"><span><i className="buyer-map-dot" /> {partners.length ? `${partners.length} verified ${partners.length === 1 ? 'partner' : 'partners'}` : partnersLoading ? 'Loading partners…' : partnerError ? 'Partners unavailable' : '0 verified partners'}</span><span>{viewableBatches.length} active {viewableBatches.length === 1 ? 'batch' : 'batches'}</span></div>
      </div>
      <BatchMap batches={viewableBatches} partners={partners} focusedPartner={focusedPartner} userCoords={userCoords} onSelect={selectOnMap} className="buyer-map-canvas" />
    </section>
    <ReportModal isOpen={Boolean(reportBatch)} batch={reportBatch} isLoading={reportBusy} onSubmit={submitReport} onCancel={() => { if (!reportBusy) setReportBatch(null); }} />
  </main>;
}
