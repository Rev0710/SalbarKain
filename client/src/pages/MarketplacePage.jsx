import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../utils/api.js';
import BatchCard from '../components/BatchCard.jsx';
import ReportModal, { ReportThanks } from '../components/ReportModal.jsx';
import IloiloPartnerPanel from '../components/IloiloPartnerPanel.jsx';
import { QRCodeSVG } from 'qrcode.react';
import './ResidentMarket.css';

import { BatchSkeletons } from '../components/LoadingSkeletons.jsx';
import { getDeviceToken, getGuestProfile } from '../utils/identity.js';
import { getEffectiveUnitPrice, isFlashDropActive } from '../utils/pricing.js';
import { serverNow } from '../utils/serverClock.js';
import usePullToRefresh from '../utils/usePullToRefresh.js';
import PullIndicator from '../components/PullIndicator.jsx';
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

// Hour of day in Iloilo (Asia/Manila), whatever the device's time zone.
function manilaHour(at) {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', hourCycle: 'h23' }).format(new Date(at)));
  return Number.isFinite(hour) ? hour : new Date(at).getHours();
}

function greetingFor(at, name) {
  const hour = manilaHour(at);
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = String(name || '').trim().split(/\s+/)[0];
  return first ? `${part}, ${first.charAt(0).toUpperCase()}${first.slice(1)}` : part;
}

// What to say when nothing is posted: when stores usually post, relative to now.
function dropWindowNote(at) {
  const hour = manilaHour(at);
  if (hour >= 19 && hour < 21) return { title: 'Drop time is now', body: 'Stores usually post their surplus between 7 and 9 PM. New food tends to appear any minute, and this list checks for it every 30 seconds.' };
  if (hour >= 21) return { title: 'Tonight’s drops are done', body: 'Stores usually post between 7 and 9 PM. Check back tomorrow evening, or browse the stores near you in the meantime.' };
  const hoursLeft = 19 - hour;
  return { title: 'Nothing posted yet today', body: `Stores usually post their surplus between 7 and 9 PM, near closing time. That’s ${hoursLeft <= 1 ? 'within the hour' : `in about ${hoursLeft} hours`}.` };
}

function formatDistance(km) {
  if (!Number.isFinite(km) || km < 0) return '';
  if (km < 1) return `${Math.max(1, Math.round(km * 1000))} m away`;
  return `${km.toFixed(1)} km away`;
}

const CATEGORY_LABELS = { All: 'All food', 'Surprise Magic Bayong': 'Magic Bayong', 'Last-Hour Flash Drop': 'Flash Drop', 'Free for NGOs': 'NGO donations' };

function SearchIcon() {
  return <svg className="rs-search-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.8" /><path d="M16 16l4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>;
}

function ChevronIcon() {
  return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true"><path d="M7 10l5 5 5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function PinIcon() {
  return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /><circle cx="12" cy="10" r="2.3" stroke="currentColor" strokeWidth="1.8" /></svg>;
}

const REPORTED_KEY = 'salbarkain:reportedListings';
function readReportedListings() {
  try { const list = JSON.parse(localStorage.getItem(REPORTED_KEY) || '[]'); return Array.isArray(list) ? list.map(String) : []; } catch { return []; }
}
function rememberReportedListing(id) {
  try { const list = readReportedListings().filter(item => item !== String(id)); list.push(String(id)); localStorage.setItem(REPORTED_KEY, JSON.stringify(list.slice(-200))); } catch { /* private mode: the server still refuses a repeat */ }
}

export default function MarketplacePage({ session, section = 'food', activeClaim = null, onShowPickupPass, onClaim, onPartnerSignIn, onNotice, refreshTrigger = 0 }) {
  // NGO-only food (donations, priority windows) is listed for verified NGOs only.
  const viewerIsVerifiedNgo = session?.role === 'ngo' && (session?.verificationStatus === 'verified' || session?.verified === true);
  const navigate = useNavigate();
  const [batches, setBatches] = useState([]); const [partners, setPartners] = useState([]); const [partnerError, setPartnerError] = useState(''); const [filter, setFilter] = useState('All'); const [municipality, setMunicipality] = useState('All Iloilo'); const [loading, setLoading] = useState(true); const [partnersLoading, setPartnersLoading] = useState(true); const [error, setError] = useState(''); const [selected, setSelected] = useState(null);
  const [now, setNow] = useState(serverNow());
  const [offline, setOffline] = useState(() => !navigator.onLine);
  const [userCoords, setUserCoords] = useState(null);
  const [locationStatus, setLocationStatus] = useState('idle');
  const [reportBatch, setReportBatch] = useState(null);
  const [reportError, setReportError] = useState('');
  const [reportThanks, setReportThanks] = useState(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [query, setQuery] = useState('');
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
        // The reserve drawer uses it to warn when a store is far away.
        try { sessionStorage.setItem('salbarkain:lastLocation', JSON.stringify({ coords: [lng, lat], at: Date.now() })); } catch { /* private mode */ }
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
    const needle = query.trim().toLowerCase();
    const matching = townBatches.filter(batch => {
      if (needle && ![batch.itemName, batch.isMagicBayong ? 'surprise magic bayong' : '', batch.merchantId?.storeName, batch.merchantId?.barangay, batch.merchantId?.municipality].some(value => String(value || '').toLowerCase().includes(needle))) return false;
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
  }, [townBatches, filter, now, userCoords, query]);
  function claim(batch) { const isVerifiedNgo = session?.role === 'ngo' && (session?.verificationStatus === 'verified' || session?.verified === true); const flashActive = isFlashDropActive(batch); const priorityActive = batch.ngoPriorityUntil && new Date(batch.ngoPriorityUntil).getTime() > serverNow(); if ((batch.isDonationOnly || priorityActive) && !isVerifiedNgo) { onNotice(batch.isDonationOnly ? 'NGO Donation Only. This batch is reserved for verified NGO and shelter accounts.' : `Reserved for Verified NGOs until ${new Date(batch.ngoPriorityUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`); if (batch.isDonationOnly && !session) onPartnerSignIn(); return; } onClaim({ ...batch, verifiedNgo: isVerifiedNgo, flashActive, quotePrice: getEffectiveUnitPrice(batch, serverNow(), { verifiedNgo: isVerifiedNgo }) }); }
  // Listings this device already reported: tapping the flag again just says so.
  const openReport = useCallback(batch => {
    if (!batch) return;
    if (readReportedListings().includes(String(batch._id))) { setReportThanks({ itemName: batch.itemName || '', alreadyReported: true }); return; }
    setReportError(''); setReportBatch(batch);
  }, []);
  async function submitReport({ type, note, photoProof }) {
    if (!reportBatch || reportBusy) return;
    const batch = reportBatch;
    setReportBusy(true); setReportError('');
    try {
      const guest = getGuestProfile();
      const body = new FormData();
      body.append('deviceToken', getDeviceToken()); body.append('phone', guest.phone || '');
      body.append('reason', type); body.append('note', note || '');
      if (photoProof) body.append('photoProof', photoProof, photoProof.name || 'report-proof.jpg');
      const { data } = await api.patch(`/batches/${batch._id}/report`, body, { headers: { 'Content-Type': 'multipart/form-data' } });
      // Every report goes to the admin team: close the form and thank the reporter straight away.
      rememberReportedListing(batch._id);
      if (data.data?.hidden) setBatches(current => current.filter(item => item._id !== batch._id));
      setReportBatch(null);
      setReportThanks({ itemName: batch.itemName || '', listingHidden: Boolean(data.data?.hidden) });
    } catch (err) {
      const code = err.response?.data?.code;
      if (code === 'ALREADY_REPORTED' || code === 'ALREADY_REPORTED_OR_HIDDEN') {
        // Their earlier report is already with the team, so this is not an error for them.
        rememberReportedListing(batch._id);
        setReportBatch(null);
        setReportThanks({ itemName: batch.itemName || '', alreadyReported: true });
      } else {
        setReportError(err.response?.data?.message || 'This report could not be sent. Check your connection and try again.');
      }
    } finally { setReportBusy(false); }
  }
  // Tapping a pin highlights its card but keeps the map in view, so the pin's popup (with Get directions) stays on screen.
  // "Show on map" on a store opens the map page, flown to that store.
  const navigateToPartner = useCallback(partner => {
    navigate('/map', { state: { partnerId: partner?._id ? String(partner._id) : '' } });
  }, [navigate]);
  const [mobileTab, setMobileTab] = useState('list');
  // /stores opens straight onto the store list (phones use the same switch).
  useEffect(() => { setMobileTab(section === 'stores' ? 'map' : 'list'); }, [section]);
  // A new-food alert opens /?batch=<id>: highlight that listing and scroll to it.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedBatch = searchParams.get('batch');
  // "Reserve again" from an expired pass opens /?batch=<id>&reserve=1.
  const reserveAgain = searchParams.get('reserve') === '1';
  // The store page's flag opens /?batch=<id>&report=1.
  const reportLinked = searchParams.get('report') === '1';
  useEffect(() => {
    if (!linkedBatch || loading) return;
    const found = batches.find(batch => String(batch._id) === linkedBatch);
    const stillOpen = found && Number(found.remainingQty) > 0 && found.status === 'active' && new Date(found.expiresAt).getTime() > Date.now();
    if (found) {
      setSelected(found._id);
      setMobileTab('list');
      window.requestAnimationFrame(() => document.querySelector(`[data-batch="${CSS.escape(found._id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    }
    if (reportLinked && found) openReport(found);
    else if (reserveAgain && stillOpen) claim(found);
    else if (reserveAgain) {
      resetFilters();
      onNotice?.(found ? `${found.itemName} is sold out now. Here’s other food still available near you.` : 'That food is no longer available. Here’s other food still available near you.');
      window.requestAnimationFrame(() => document.querySelector('.rs-food-grid, [data-batch]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } else if (!found) {
      onNotice?.('That listing is no longer available. Here’s what’s still open.');
    }
    setSearchParams(params => { params.delete('batch'); params.delete('reserve'); params.delete('report'); return params; }, { replace: true });
  }, [linkedBatch, loading, batches, onNotice, setSearchParams]);
  function resetFilters() { setFilter('All'); setMunicipality('All Iloilo'); setQuery(''); }
  const filtersActive = filter !== 'All' || municipality !== 'All Iloilo' || Boolean(query.trim());
  const dropNote = dropWindowNote(now);
  const liveStoreCount = useMemo(() => new Set(viewableBatches.map(batch => String(batch.merchantId?._id || batch.merchantId || ''))).size, [viewableBatches]);
  // Phones show one panel at a time; elsewhere the store list sits beside the food.
  function showStores() { setMobileTab('map'); document.querySelector('.partner-hub-shell')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  function postSurplus() { if (session?.role === 'merchant') navigate('/workspace?tab=listings'); else onPartnerSignIn(); }
  return <main className={`market-shell rs ${section === 'stores' ? 'is-stores-page' : 'is-food-page'}`}>
    <PullIndicator {...pull} label="Updating listings" />
    {offline && <div className="alert-banner mb-4" role="alert">You’re offline. Reconnect to refresh batches and make a pickup reservation.</div>}
    <header className="rs-top">
      <div className="rs-top-row">
        <div className={`rs-locate location-${locationStatus}`} aria-live="polite">
          {locationStatus === 'locating'
            ? <button type="button" className="rs-location-chip" disabled><PinIcon /><span>Finding you…</span></button>
            : <button type="button" className="rs-location-chip" onClick={locateMe} aria-label={locationStatus === 'active' ? 'Update your location' : 'Use my location to sort food by distance'}>
              <PinIcon /><span><strong>{locationStatus === 'active' ? 'Near you' : 'Iloilo'}</strong>{locationStatus === 'active' ? ' · sorted by distance' : ' · sort by distance'}</span><ChevronIcon />
            </button>}
        </div>
        <label className={`rs-category-select ${filter !== 'All' ? 'is-active' : ''}`}>
          <span className="sr-only">Food category</span>
          <select value={filter} onChange={event => setFilter(event.target.value)}>
            {(viewerIsVerifiedNgo ? FILTERS : FILTERS.filter(label => label !== 'Free for NGOs')).map(label => <option key={label} value={label}>{CATEGORY_LABELS[label] || label}</option>)}
          </select>
          <ChevronIcon />
        </label>
      </div>
      <h1 className="rs-greeting">{greetingFor(now, session?.name)}</h1>
      <p className="rs-lede" aria-live="polite">{loading ? 'Checking what nearby stores have left…' : viewableBatches.length
        ? `${viewableBatches.length} ${viewableBatches.length === 1 ? 'batch' : 'batches'} from ${liveStoreCount} ${liveStoreCount === 1 ? 'store' : 'stores'} ready to reserve.`
        : 'Reserve surplus from verified stores, then pick it up before the store’s cutoff.'}</p>
      <label className="rs-search">
        <SearchIcon />
        <span className="sr-only">Search food or stores</span>
        <input id="rs-search-input" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="What would you like to rescue?" autoComplete="off" enterKeyHint="search" />
        {query && <button type="button" className="rs-search-clear" onClick={() => setQuery('')} aria-label="Clear search">×</button>}
      </label>
    </header>
    {locationStatus === 'denied' && <div className="location-denied-notice" role="status"><span>We couldn’t get your location. Allow location for this site in your browser settings, then try again.</span><button type="button" onClick={locateMe}>Try again</button></div>}
    <div className="rs-list-head">
      <h2 className="rs-section-title">{query.trim() ? `Results for “${query.trim()}”` : 'Available now'}</h2>
      <div className="mobile-market-tabs" role="group" aria-label="Marketplace view"><button type="button" aria-pressed={mobileTab === 'list'} className={mobileTab === 'list' ? 'active' : ''} onClick={() => setMobileTab('list')}>Food <span>{visible.length}</span></button><button type="button" aria-pressed={mobileTab === 'map'} className={mobileTab === 'map' ? 'active' : ''} onClick={() => setMobileTab('map')}>Stores <span>{partners.length || ''}</span></button></div>
    </div>
    <div className="market-grid"><section className={`batch-list ${mobileTab === 'map' ? 'mobile-market-hidden' : ''}`} aria-label="Available surplus batches">{loading && <BatchSkeletons />}{error && <div className="empty-state" role="alert"><h2>Marketplace paused</h2><p>{error}</p><button className="secondary-button mt-4" onClick={() => void refreshMarketplace()}>Try again</button></div>}{!loading && !error && visible.length === 0 && (filtersActive
        ? <section className="evening-empty-state rs-empty" aria-labelledby="evening-empty-title"><p className="eyebrow">{query.trim() ? 'Search' : filter !== 'All' ? CATEGORY_LABELS[filter] || filter : municipality}</p><h2 id="evening-empty-title">{query.trim() ? 'No food matches your search' : 'Nothing matches this filter right now'}</h2><p>{viewableBatches.length ? `There ${viewableBatches.length === 1 ? 'is 1 batch' : `are ${viewableBatches.length} batches`} available with no filter.` : 'No store has food posted at the moment.'}</p><div className="evening-empty-actions"><button type="button" className="primary-button" onClick={resetFilters}>Show all food</button></div></section>
        : <section className="evening-empty-state rs-empty" aria-labelledby="evening-empty-title"><p className="eyebrow">Typical drop window · 7–9 PM</p><h2 id="evening-empty-title">{dropNote.title}</h2><p>{dropNote.body}</p><div className="evening-empty-actions">{session?.role === 'user'
          ? <button type="button" className="secondary-button rs-phone-only" onClick={showStores}>See stores near you</button>
          : <><button type="button" className="secondary-button rs-phone-only" onClick={showStores}>See stores near you</button><button type="button" className="text-button" onClick={postSurplus}>Merchant? Post a batch</button></>}</div></section>)}{visible.map(batch => <div key={batch._id} data-batch={batch._id} className={selected === batch._id ? 'ring-2 ring-forest rounded-lg' : ''}><BatchCard batch={batch} isNgo={session?.role === 'ngo' && (session?.verificationStatus === 'verified' || session?.verified === true)} distanceLabel={formatDistance(batch.distanceKm)} onClaim={claim} onSignIn={onPartnerSignIn} onReport={openReport} /></div>)}</section><div className={mobileTab === 'list' ? 'mobile-market-hidden' : ''}><IloiloPartnerPanel partners={partners} fallbackBatches={viewableBatches} loading={partnersLoading} error={partnerError} selectedMunicipality={municipality} onMunicipalityChange={setMunicipality} onNavigate={navigateToPartner} userCoords={userCoords} distanceKmFromGeoJson={distanceKmFromGeoJson} formatDistance={formatDistance} /></div></div>
    {activeClaim && (() => {
      const packs = Number(activeClaim.quantity ?? activeClaim.qty) || 1;
      const needsPayment = activeClaim.paymentStatus === 'awaiting_proof' || activeClaim.paymentStatus === 'proof_rejected';
      const until = activeClaim.pickupDeadline ? new Date(activeClaim.pickupDeadline).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
      const token = String(activeClaim.qrToken || '').trim().toUpperCase();
      return <section className="rs-active-pickup" aria-label="Your current pickup">
        <span className="rs-active-qr" aria-hidden="true">{token && !needsPayment ? <QRCodeSVG value={token} size={40} level="L" /> : <QrGlyph />}</span>
        <div className="rs-active-text">
          <p className="rs-active-what">{needsPayment ? 'Finish your payment' : `${packs} pack${packs === 1 ? '' : 's'} reserved`}</p>
          <p className="rs-active-when" title={`${packs} × ${activeClaim.itemName || 'Reserved food'}${activeClaim.storeName ? ` at ${activeClaim.storeName}` : ''}`}>{needsPayment ? `Pay ${activeClaim.storeName || 'the store'} to get your pass` : until ? `Valid until ${until}` : `${activeClaim.itemName || 'Reserved food'}${activeClaim.storeName ? ` · ${activeClaim.storeName}` : ''}`}</p>
        </div>
        <button type="button" className="rs-active-button" onClick={onShowPickupPass}>{needsPayment ? 'Pay now' : 'Show pass'}</button>
      </section>;
    })()}
    <ReportModal isOpen={Boolean(reportBatch)} batch={reportBatch} isLoading={reportBusy} error={reportError} onSubmit={submitReport} onCancel={() => { if (!reportBusy) { setReportBatch(null); setReportError(''); } }} />
    <ReportThanks open={Boolean(reportThanks)} itemName={reportThanks?.itemName} alreadyReported={reportThanks?.alreadyReported} listingHidden={reportThanks?.listingHidden} onClose={() => setReportThanks(null)} />
  </main>;
}

function QrGlyph() {
  return <svg viewBox="0 0 24 24" width="30" height="30" fill="none"><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /><path d="M14 14h2v2h-2zM18 14h2M14 18v2M18 18h2v2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>;
}
