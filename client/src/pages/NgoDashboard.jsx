import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../utils/api.js';
import { getDeviceToken } from '../utils/identity.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { formatTimeLeft } from '../utils/time.js';
import { getEffectiveUnitPrice } from '../utils/pricing.js';
import { InventorySkeletons } from '../components/LoadingSkeletons.jsx';
import WorkspaceMap from '../components/WorkspaceMap.jsx';
import AccountSecurityCard from '../components/AccountSecurityCard.jsx';
import NgoProfilePanel from '../components/NgoProfilePanel.jsx';
import QrPassModal from '../components/QrPassModal.jsx';
import VerificationUploadPanel from '../components/VerificationUploadPanel.jsx';
import { serverNow } from '../utils/serverClock.js';
import { Link, useSearchParams } from 'react-router-dom';
import { chatLink } from '../utils/inbox.js';
import usePullToRefresh from '../utils/usePullToRefresh.js';
import PullIndicator from '../components/PullIndicator.jsx';
import { NGO_TABS, PartnerTabBar, WorkspaceTabs, workspaceTab } from '../components/WorkspaceNav.jsx';
import './PartnerWorkspace.css';

const PASS_KEY = 'salbarkain_ngo_active_claims';
const FINAL_PASS_STATES = new Set(['completed', 'expired', 'recalled', 'cancelled']);
const RELIEF_FILTERS = [
  ['all', 'All food'],
  ['offers', 'Donated to you'],
  ['priority', '15-min NGO priority'],
  ['donation', 'Free bulk donations (₱0)'],
  ['market', 'Marketplace food'],
];

// Relief food: a donation-only batch, or one still in its NGO priority window.
function isRelief(batch, now) {
  return Boolean(batch?.isDonationOnly || (batch?.ngoPriorityUntil && new Date(batch.ngoPriorityUntil).getTime() > now));
}

function validLocation(value) {
  return typeof value === 'string' && value.trim() && !/^unspecified$/i.test(value.trim());
}

function organizationLocation(user) {
  const parts = [validLocation(user?.barangay) ? user.barangay.trim() : '', validLocation(user?.municipality) ? user.municipality.trim() : ''];
  const place = [...new Set(parts.filter(Boolean))].join(', ');
  return place ? `${place}, Iloilo` : 'Iloilo Province';
}

function readActivePasses() {
  try {
    const saved = JSON.parse(localStorage.getItem(PASS_KEY) || '[]');
    if (!Array.isArray(saved)) return [];
    const active = saved.filter(pass => pass?.qrToken && pass.status === 'pending' && new Date(pass.pickupDeadline).getTime() > serverNow());
    localStorage.setItem(PASS_KEY, JSON.stringify(active));
    return active.slice(-3);
  } catch { return []; }
}

function StoreAvatar({ src, name, className = '' }) {
  const [imageFailed, setImageFailed] = useState(false);
  const imageUrl = safeImageUrl(src);
  const initial = String(name || 'S').trim().charAt(0).toUpperCase() || 'S';
  return <span className={`ngo-store-avatar ${className}`} role="img" aria-label={name || 'Food partner'}>
    {imageUrl && !imageFailed ? <img src={imageUrl} alt="" onError={() => setImageFailed(true)} /> : <span aria-hidden="true">{initial}</span>}
  </span>;
}

function BatchPhoto({ batch }) {
  const [imageFailed, setImageFailed] = useState(false);
  const imageUrl = safeImageUrl(batch?.photoUrl);
  return <div className="ngo-batch-photo">
    {imageUrl && !imageFailed ? <img src={imageUrl} alt={batch?.itemName || 'Surplus food'} loading="lazy" onError={() => setImageFailed(true)} /> : <div className="ngo-batch-photo-fallback" aria-label="Food photo unavailable"><span>Food photo</span></div>}
    {batch?.isMagicBayong && <span className="ngo-magic-badge">Surprise Magic Bayong</span>}
  </div>;
}

async function downloadHungerHeroCertificate(organizationName, completedPacks) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  pdf.setFillColor(248, 250, 252); pdf.rect(0, 0, width, height, 'F');
  pdf.setDrawColor(21, 128, 61); pdf.setLineWidth(1.2); pdf.roundedRect(12, 12, width - 24, height - 24, 5, 5, 'S');
  pdf.setTextColor(21, 128, 61); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(12); pdf.text('SALBARKAIN · ILOILO COMMUNITY RELIEF NETWORK', width / 2, 39, { align: 'center' });
  pdf.setTextColor(15, 23, 42); pdf.setFontSize(28); pdf.text('Community Hunger Hero', width / 2, 61, { align: 'center' });
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(14); pdf.text('This recognizes', width / 2, 81, { align: 'center' });
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(22); pdf.text(String(organizationName || 'Verified relief partner'), width / 2, 96, { align: 'center', maxWidth: width - 48 });
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(13); pdf.text(`for completing the rescue of ${completedPacks} food packs for community relief.`, width / 2, 111, { align: 'center' });
  pdf.setTextColor(71, 85, 105); pdf.setFontSize(10); pdf.text(`${(completedPacks * 0.5).toFixed(1)} kg food diverted · ${(completedPacks * 1.25).toFixed(1)} kg CO₂e prevented`, width / 2, 128, { align: 'center' });
  pdf.save('salbarkain-community-hunger-hero.pdf');
}

// A store can donate a batch directly to one NGO; it is held for that NGO
// until reservedUntil, then opens to every verified NGO.
function reservationFor(batch, sessionId, now) {
  const until = batch?.reservedUntil ? new Date(batch.reservedUntil).getTime() : 0;
  const ngo = batch?.reservedForNgoId;
  if (!ngo || !until || until <= now) return null;
  const ngoId = String(ngo._id || ngo);
  return { mine: Boolean(sessionId) && ngoId === String(sessionId), name: ngo.organizationName || 'another NGO', until };
}

function directionsFor(pass) {
  const coordinates = pass?.coordinates || pass?.batch?.merchantId?.location?.coordinates;
  if (Array.isArray(coordinates) && coordinates.length === 2 && coordinates.every(Number.isFinite)) {
    return `https://www.google.com/maps/dir/?api=1&destination=${coordinates[1]},${coordinates[0]}&travelmode=walking`;
  }
  const address = pass?.storeAddress || pass?.batch?.merchantId?.address || pass?.storeName || 'Iloilo food partner';
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}

export default function NgoDashboard({ session, onBrowse, onNotice, onSavePass, onPassStatusChange, onPassesChange, onSessionUpdate }) {
  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [claiming, setClaiming] = useState(null);
  const [passes, setPasses] = useState(readActivePasses);
  const [openPass, setOpenPass] = useState(null);
  const [stats, setStats] = useState({ completedPacks: 0, activePasses: 0 });
  const [statsLoaded, setStatsLoaded] = useState(false);
  const [statsError, setStatsError] = useState(false);
  const [feedFilter, setFeedFilter] = useState('all');
  const [quantities, setQuantities] = useState({});
  const [clock, setClock] = useState(serverNow());
  // Section from the address (/workspace?tab=feed|map|profile); Messages is its own page.
  const [searchParams] = useSearchParams();
  const tab = workspaceTab(NGO_TABS, searchParams.get('tab') || '');
  const verified = session?.verificationStatus === 'verified' || session?.verified === true;
  const completedPacks = Math.max(0, Number(stats.completedPacks) || 0);
  const organizationName = session?.organizationName || 'Community relief partner';

  const reload = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const { data } = await api.get('/batches', { params: { limit: 100 } });
      const rows = Array.isArray(data?.data?.batches) ? data.data.batches : [];
      // Relief food and regular marketplace food share one feed.
      setBatches(rows.filter(batch => Number(batch.remainingQty ?? 1) > 0));
      setError('');
    } catch (err) {
      // A failed background check keeps the current feed on screen.
      if (!silent) setError(err.response?.data?.message || 'Relief batches could not load just now.');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshStats = useCallback(async () => {
    try {
      const { data } = await api.get('/claims/ngo-stats');
      const payload = data?.data || {};
      setStats({ completedPacks: Number(payload.completedPacks ?? payload.rescuedPacks) || 0, activePasses: Number(payload.activePasses) || 0 });
      setStatsLoaded(true);
      setStatsError(false);
    } catch {
      setStatsError(true);
    }
  }, []);

  useEffect(() => { void reload(); void refreshStats(); }, [reload, refreshStats]);
  // The organization's open pickup passes, kept with its account, so they show on
  // every phone or computer the team signs in on.
  const accountId = session?.id;
  const syncAccountPasses = useCallback(async () => {
    if (!accountId || !navigator.onLine) return;
    try {
      const { data } = await api.get('/claims/mine');
      const fromAccount = (Array.isArray(data?.data?.passes) ? data.data.passes : []).map(pass => ({ ...pass, accountId }));
      if (!fromAccount.length) return;
      setPasses(current => {
        const byToken = new Map(current.map(pass => [pass.qrToken, pass]));
        for (const pass of fromAccount) byToken.set(pass.qrToken, { ...(byToken.get(pass.qrToken) || {}), ...pass });
        const merged = [...byToken.values()].filter(pass => pass.status === 'pending' && new Date(pass.pickupDeadline).getTime() > serverNow()).slice(-3);
        const same = merged.length === current.length && merged.every((pass, index) => pass.qrToken === current[index]?.qrToken && pass.status === current[index]?.status);
        return same ? current : merged;
      });
    } catch { /* Offline or the server is waking: keep the passes on this device. */ }
  }, [accountId]);
  useEffect(() => {
    void syncAccountPasses();
    const onVisible = () => { if (document.visibilityState === 'visible') void syncAccountPasses(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [syncAccountPasses]);
  // Pick up donations that merchants post or remove without a manual refresh.
  useEffect(() => {
    const check = () => { if (document.visibilityState === 'visible' && navigator.onLine) void reload({ silent: true }); };
    const timer = window.setInterval(check, 30_000);
    document.addEventListener('visibilitychange', check);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [reload]);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(serverNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  // A new section starts at the top, with focus on its heading.
  const firstSection = useRef(true);
  useEffect(() => {
    if (firstSection.current) { firstSection.current = false; return; }
    window.scrollTo({ top: 0 });
    document.getElementById('pw-section-title')?.focus({ preventScroll: true });
  }, [tab]);
  // Pull down at the top (or keep scrolling up) to refresh, like the buyer side.
  const [refreshKey, setRefreshKey] = useState(0);
  const pull = usePullToRefresh(async () => { setRefreshKey(key => key + 1); await Promise.all([reload({ silent: true }), refreshStats(), syncAccountPasses()]); });
  useEffect(() => {
    localStorage.setItem(PASS_KEY, JSON.stringify(passes));
    onPassesChange?.(passes);
  }, [passes, onPassesChange]);
  const handlePassStatus = useCallback((pass, result) => {
    onPassStatusChange?.({ ...result, qrToken: result?.qrToken || pass?.qrToken });
    if (result?.status === 'completed') void refreshStats();
    if (FINAL_PASS_STATES.has(result?.status)) setPasses(current => current.filter(item => item.qrToken !== pass.qrToken));
  }, [onPassStatusChange, refreshStats]);
  useEffect(() => {
    if (!passes.length) return undefined;
    let alive = true;
    async function verifyPasses() {
      const results = await Promise.all(passes.map(async pass => {
        if (new Date(pass.pickupDeadline).getTime() <= serverNow()) return { pass, status: 'expired' };
        if (!navigator.onLine) return { pass, status: 'pending' };
        try {
          const { data } = await api.get(`/claims/${encodeURIComponent(pass.qrToken)}/status`);
          return { pass, status: data?.data?.status || 'pending' };
        } catch { return { pass, status: 'pending' }; }
      }));
      if (!alive) return;
      for (const result of results) {
        if (FINAL_PASS_STATES.has(result.status)) handlePassStatus(result.pass, { status: result.status, qrToken: result.pass.qrToken });
      }
    }
    void verifyPasses();
    const timer = window.setInterval(verifyPasses, 15_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [passes, handlePassStatus]);

  const sessionId = session?.id || session?._id;
  const visibleBatches = useMemo(() => batches.filter(batch => {
    if (feedFilter === 'offers') return reservationFor(batch, sessionId, clock)?.mine;
    if (feedFilter === 'donation') return batch.isDonationOnly;
    if (feedFilter === 'priority') return batch.ngoPriorityUntil && new Date(batch.ngoPriorityUntil).getTime() > clock;
    if (feedFilter === 'market') return !isRelief(batch, clock);
    return true;
  }).sort((a, b) => {
    const rank = batch => (reservationFor(batch, sessionId, clock)?.mine ? 2 : 0) + (isRelief(batch, clock) ? 1 : 0);
    return rank(b) - rank(a);
  }), [batches, feedFilter, clock, sessionId]);
  const reliefCount = useMemo(() => batches.filter(batch => isRelief(batch, clock)).length, [batches, clock]);
  const offersForMe = useMemo(() => batches.filter(batch => reservationFor(batch, sessionId, clock)?.mine).length, [batches, sessionId, clock]);
  const [decliningId, setDecliningId] = useState('');

  async function declineDonation(batch) {
    setDecliningId(batch._id);
    try {
      await api.post(`/batches/${encodeURIComponent(batch._id)}/decline-donation`);
      onNotice?.('Donation declined. It is now open to other verified NGOs.');
      await reload({ silent: true });
    } catch (err) { onNotice?.(err.response?.data?.message || 'This donation could not be declined.'); }
    finally { setDecliningId(''); }
  }

  function quantityFor(batch) {
    return Math.max(1, Math.min(Number(batch.remainingQty) || 1, Number(quantities[batch._id]) || 1));
  }

  function changeQuantity(batch, delta) {
    const maximum = Math.max(1, Number(batch.remainingQty) || 1);
    setQuantities(current => ({ ...current, [batch._id]: Math.max(1, Math.min(maximum, quantityFor(batch) + delta)) }));
  }

  function startClaim(batch) {
    setClaiming({ batch, quantity: quantityFor(batch) });
  }

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const header = <header className="pw-head ngo-hello">
    <div className="ngo-hello-copy">
      <p className="ngo-hello-place">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.5" /></svg>
        <span>{organizationLocation(session).replace(/, Iloilo$/, '')}</span>
        <span className={`pw-status ${verified ? 'is-ok' : 'is-waiting'}`}>{verified ? 'Verified NGO' : 'Verification pending'}</span>
      </p>
      <h1><span className="ngo-hello-greet">{greeting},</span> {organizationName}</h1>
      <p className="ngo-hello-sub">{verified ? <>{reliefCount} relief {reliefCount === 1 ? 'batch' : 'batches'} · {batches.length - reliefCount} marketplace {batches.length - reliefCount === 1 ? 'listing' : 'listings'} · {passes.length} of 3 passes in use</> : 'Free donations and priority pickups open once your organization is verified.'}</p>
    </div>
  </header>;
  const badges = { feed: offersForMe };

  return <main className="dashboard-shell ngo-dashboard pw">
    <PullIndicator {...pull} label="Updating your workspace" />
    {tab === 'feed' && header}
    <WorkspaceTabs label="NGO workspace" tabs={NGO_TABS} current={tab} badges={badges} />

    {tab === 'profile' ? <section className="pw-section" aria-labelledby="pw-section-title">
      <h2 id="pw-section-title" className="sr-only" tabIndex={-1}>Profile</h2>
      <NgoProfilePanel onSessionUpdate={onSessionUpdate} />
      <AccountSecurityCard email={session?.email} onSessionUpdate={onSessionUpdate} />
    </section> : tab === 'map' ? <section className="pw-section" aria-labelledby="pw-section-title">
      <h2 id="pw-section-title" className="sr-only" tabIndex={-1}>Map</h2>
      <WorkspaceMap role="ngo" refreshKey={refreshKey} />
    </section> : !verified ? <section className="pw-section" aria-labelledby="pw-section-title">
      <div className="pw-section-head"><div><h2 id="pw-section-title" tabIndex={-1}>Feed</h2><p>Free donations and priority pickups open here once your organization is verified.</p></div></div>
      <section className="ngo-pending-panel"><div><h3>Your organization is awaiting verification</h3><p>You can browse the marketplace now. Free donations and priority claims are turned on after the admin review is complete.</p><button type="button" className="ngo-outline-button" onClick={onBrowse}>Browse marketplace</button></div><VerificationUploadPanel /></section>
    </section> : <section className="pw-section" aria-labelledby="pw-section-title">
      <h2 id="pw-section-title" className="sr-only" tabIndex={-1}>Feed</h2>
      <section className="ngo-impact" aria-label="Shelter impact summary">
        <article className="ngo-hero-card">
          <div className="ngo-hero-top">
            <span className="ngo-hero-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10Z" /><path d="M2 21c0-3 1.9-5.4 5.2-6" /></svg></span>
            <div><span className="ngo-hero-kicker">Community Hunger Hero</span><strong>{statsLoaded ? `${Math.min(completedPacks, 100)} of 100 packs` : 'Loading progress'}</strong></div>
            <span className="ngo-hero-pct">{Math.min(100, completedPacks)}%</span>
          </div>
          <div className="ngo-milestone-track" role="progressbar" aria-label="Community Hunger Hero progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.min(100, completedPacks)}><span style={{ width: `${Math.min(100, completedPacks)}%` }} /></div>
          <p className="ngo-hero-note">{completedPacks >= 100 ? 'You reached 100 rescued packs. Thank you.' : `Rescue ${Math.max(0, 100 - completedPacks)} more packs to earn your certificate.`}</p>
          {completedPacks >= 100 && <button type="button" className="ngo-certificate-button" onClick={() => downloadHungerHeroCertificate(organizationName, completedPacks)}>Download certificate</button>}
        </article>
        <div className="ngo-stats">
          <article className="ngo-stat"><span className="ngo-stat-label">Packs rescued</span><strong>{statsLoaded ? completedPacks.toLocaleString('en-PH') : '—'}</strong><small>meals for your community</small></article>
          <article className="ngo-stat"><span className="ngo-stat-label">Food saved</span><strong>{statsLoaded ? `${(completedPacks * 0.5).toFixed(1)} kg` : '—'}</strong><small>kept out of the bin</small></article>
          <article className="ngo-stat"><span className="ngo-stat-label">CO₂e avoided</span><strong>{statsLoaded ? `${(completedPacks * 1.25).toFixed(1)} kg` : '—'}</strong><small>at zero cost to you</small></article>
        </div>
      </section>
      {statsError && <p className="ngo-data-note" role="status">Could not refresh impact totals. {statsLoaded ? 'Showing the last loaded figures.' : 'Please refresh the dashboard.'}</p>}

      {passes.length > 0 && <section className="ngo-routes-section" aria-labelledby="ngo-routes-title">
        <div className="ngo-section-heading"><div><p className="ngo-context-label">Counter pickup route</p><h3 id="ngo-routes-title">Active shelter pickup route <span>({passes.length}/3)</span></h3></div><p>Show each pass when you arrive at the partner store.</p></div>
        <div className="ngo-route-grid">{passes.map(pass => <article key={pass.qrToken} className="ngo-route-card">
          <div className="ngo-route-store"><StoreAvatar src={pass.batch?.merchantId?.storefrontPhotoUrl || pass.storeLogoUrl} name={pass.storeName} className="ngo-route-avatar" /><div className="ngo-route-store-copy"><strong>{pass.storeName || 'Food partner'}</strong><span>{organizationLocation({ barangay: pass.batch?.merchantId?.barangay, municipality: pass.batch?.merchantId?.municipality }).replace(/, Iloilo$/, '')}</span></div><span className="ngo-countdown">{formatTimeLeft(pass.pickupDeadline)}</span></div>
          <div className="ngo-route-item"><strong>{pass.batch?.isMagicBayong ? 'Surprise Magic Bayong' : pass.itemName || 'Surplus batch'}</strong><span className="ngo-quantity-badge">× {Number(pass.quantity || pass.qty || 1)} packs</span></div>
          <div className="ngo-pickup-code"><span>Pickup code</span><code>{String(pass.qrToken).trim().toUpperCase()}</code></div>
          <div className="ngo-route-actions"><button type="button" className="ngo-primary-button" onClick={() => setOpenPass(pass)}>Show QR pass</button><a className="ngo-outline-button" href={directionsFor(pass)} target="_blank" rel="noreferrer">Navigate</a>{pass.id && <Link className="ngo-outline-button" to={chatLink(pass.id)}>Message store</Link>}</div>
        </article>)}</div>
      </section>}

      <section className="ngo-feed-section" aria-labelledby="ngo-feed-title">
        <div className="ngo-feed-heading"><div><div className="ngo-feed-title-row"><h3 id="ngo-feed-title">Food for your shelter</h3><span className="pw-chip"><span className="pw-live-dot" aria-hidden="true" />{batches.length} open now</span></div><p>Donations and NGO priority food come first, then regular marketplace food from Iloilo stores. New drops appear on their own.</p>{offersForMe > 0 && <p className="ngo-offer-banner" role="status"><strong>{offersForMe} {offersForMe === 1 ? 'donation is' : 'donations are'} being held for you.</strong> Claim to get a pickup pass, or decline so other NGOs can collect.</p>}</div></div>
        <div className="ngo-feed-toolbar" role="group" aria-label="Filter food">{RELIEF_FILTERS.map(([value, label]) => <button key={value} type="button" className={`ngo-filter-pill ${feedFilter === value ? 'is-active' : ''}`} aria-pressed={feedFilter === value} onClick={() => setFeedFilter(value)}>{label}{value === 'all' && <span>{batches.length}</span>}{value === 'offers' && offersForMe > 0 && <span>{offersForMe}</span>}{value === 'market' && batches.length - reliefCount > 0 && <span>{batches.length - reliefCount}</span>}</button>)}</div>
        {loading ? <div className="ngo-feed-grid"><InventorySkeletons count={3} /></div> : error ? <div className="ngo-feed-error" role="alert"><span>{error}</span><button type="button" className="ngo-outline-button" onClick={() => void reload()}>Try again</button></div> : visibleBatches.length === 0 ? <section className="ngo-empty-state"><span className="ngo-empty-mark" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2" /><path d="M9 2h6" /></svg></span><h3>{batches.length === 0 ? 'No food open right now' : 'Nothing in this filter'}</h3><p>{batches.length === 0 ? <>Iloilo bakeries and kitchens typically release bulk donations between <strong>7:00 PM and 9:00 PM</strong>. Relief batches and marketplace food will appear here as partners post.</> : 'Try another filter to see the rest of the food open now.'}</p>{batches.length > 0 && <div className="ngo-empty-actions"><button type="button" className="ngo-outline-button" onClick={() => setFeedFilter('all')}>Show all food</button></div>}</section> : <div className="ngo-feed-grid">{visibleBatches.map(batch => {
          const priorityActive = batch.ngoPriorityUntil && new Date(batch.ngoPriorityUntil).getTime() > clock;
          const held = reservationFor(batch, sessionId, clock);
          const heldUntil = held ? new Date(held.until).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) : '';
          const unitPrice = getEffectiveUnitPrice(batch, clock, { verifiedNgo: true });
          const itemTitle = batch.isMagicBayong ? 'Surprise Magic Bayong' : batch.itemName;
          return <article key={batch._id} className="ngo-batch-card">
            <BatchPhoto batch={batch} />
            <div className="ngo-batch-card-body">
              <div className="ngo-batch-partner"><StoreAvatar src={batch.merchantId?.storefrontPhotoUrl} name={batch.merchantId?.storeName} className="ngo-batch-avatar" /><div><strong>{batch.merchantId?.storeName || 'Verified food partner'}</strong><span>{organizationLocation(batch.merchantId).replace(/, Iloilo$/, '')}</span></div></div>
              <div className="ngo-batch-title-row"><h3>{itemTitle}</h3>{priorityActive && <span className="ngo-priority-badge">NGO priority window</span>}{held?.mine && <span className="ngo-priority-badge ngo-offer-badge">Donated to you · held until {heldUntil}</span>}{held && !held.mine && <span className="ngo-priority-badge ngo-held-badge">Held for {held.name} until {heldUntil}</span>}</div>
              <div className="ngo-batch-stock-line"><span>{batch.remainingQty} portions available</span><strong>{batch.isDonationOnly || unitPrice === 0 ? 'Free' : `₱${unitPrice.toFixed(2)} / pack`}</strong></div>
              <div className="ngo-batch-safety"><div className="ngo-safety-label">Allergen information</div><div className="ngo-allergen-list">{(batch.allergens?.length ? batch.allergens : ['Details unavailable']).map(allergen => <span key={allergen}>{allergen}</span>)}</div><div className="ngo-batch-tags"><span>{batch.storageType === 'room_temp_baked' ? 'Room temp · baked goods' : 'Refrigerated · cooked meal'}</span><span>Consume within {String(batch.consumeWithin || 'check label').replaceAll('_', ' ')}</span></div>{batch.safeUntil && <small>Safe until {new Date(batch.safeUntil).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}</small>}</div>
              <div className="ngo-claim-controls"><label htmlFor={`ngo-qty-${batch._id}`}>{isRelief(batch, clock) ? 'Bulk quantity' : 'Quantity'}</label><div className="ngo-quantity-stepper"><button type="button" aria-label={`Remove one pack of ${itemTitle}`} onClick={() => changeQuantity(batch, -1)} disabled={quantityFor(batch) <= 1}>−</button><input id={`ngo-qty-${batch._id}`} type="number" min="1" max={Math.max(1, Number(batch.remainingQty) || 1)} step="1" inputMode="numeric" value={quantityFor(batch)} onChange={event => setQuantities(current => ({ ...current, [batch._id]: Math.max(1, Math.min(Number(batch.remainingQty) || 1, Number(event.target.value) || 1)) }))} aria-label={`Quantity to claim for ${itemTitle}`} /><button type="button" aria-label={`Add one pack of ${itemTitle}`} onClick={() => changeQuantity(batch, 1)} disabled={quantityFor(batch) >= Number(batch.remainingQty)}>+</button></div></div>
              <button type="button" className="ngo-claim-button" disabled={passes.length >= 3 || Number(batch.remainingQty) <= 0 || Boolean(held && !held.mine)} onClick={() => startClaim(batch)}>{held && !held.mine ? `Opens to all NGOs at ${heldUntil}` : passes.length >= 3 ? '3 active passes reached' : held?.mine ? 'Claim this donation' : isRelief(batch, clock) ? 'Claim bulk batch' : 'Reserve for pickup'}</button>
              {held?.mine && <button type="button" className="ngo-outline-button ngo-decline-button" disabled={decliningId === batch._id} onClick={() => void declineDonation(batch)}>{decliningId === batch._id ? 'Declining…' : 'Can’t collect — decline'}</button>}
            </div>
          </article>;
        })}</div>}
      </section>
    </section>}

    <PartnerTabBar label="NGO workspace" tabs={NGO_TABS} current={tab} badges={badges} />
    {claiming && <NgoClaimDialog batch={claiming.batch} initialQuantity={claiming.quantity} session={session} onSavePass={pass => { setPasses(current => [...current.filter(existing => existing.qrToken !== pass.qrToken), pass].slice(-3)); onSavePass?.(pass); }} onPassStatusChange={handlePassStatus} onClose={() => setClaiming(null)} onComplete={async result => { setClaiming(null); await reload({ silent: true }); if (result?.status === 'completed') onNotice?.('Donation pickup verified and recorded.'); }} />}
    {openPass && <QrPassModal pass={openPass} canMessage onStatusChange={result => handlePassStatus(openPass, result)} onClose={() => setOpenPass(null)} />}
  </main>;
}

function NgoClaimDialog({ batch, initialQuantity, session, onClose, onComplete, onSavePass, onPassStatusChange }) {
  const maximum = Math.max(1, Number(batch.remainingQty) || 1);
  const [qty, setQty] = useState(() => Math.max(1, Math.min(maximum, Number(initialQuantity) || 1)));
  const [name, setName] = useState(session.name || session.organizationName || '');
  const [phone, setPhone] = useState(session.phone || '');
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pass, setPass] = useState(null);
  const unitPrice = getEffectiveUnitPrice(batch, serverNow(), { verifiedNgo: true });

  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const { data } = await api.post('/claims', { batchId: batch._id, quantity: Math.max(1, Math.min(maximum, Number(qty) || 1)), buyerName: name, phone, deviceToken: getDeviceToken(), safetyAcknowledged: acknowledged });
      const claim = data.data.claim;
      const saved = { id: claim.id, qrToken: claim.qrToken, batchId: claim.batchId, qty: claim.quantity || claim.qty, quantity: claim.quantity || claim.qty, priceAtClaim: claim.priceAtClaim, totalPrice: claim.totalPrice, pickupDeadline: claim.pickupDeadline, status: claim.status, itemName: batch.itemName, storeName: batch.merchantId?.storeName, storeAddress: batch.merchantId?.address, coordinates: batch.merchantId?.location?.coordinates, batch, ...(session?.id ? { accountId: session.id } : {}) };
      onSavePass?.(saved); setPass(saved);
    } catch (err) {
      setError(err.response?.data?.message || 'The relief batch could not be reserved.');
    } finally { setBusy(false); }
  }

  if (pass) return <QrPassModal pass={pass} canMessage onStatusChange={result => onPassStatusChange?.(pass, result)} onClose={result => onComplete?.(result)} />;
  return <div className="overlay" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose()}><section className="dialog ngo-claim-dialog" role="dialog" aria-modal="true" aria-labelledby="ngo-claim-title">
    <button type="button" className="close-button" onClick={onClose} aria-label="Close claim dialog">×</button><p className="ngo-context-label">Verified NGO claim</p><h2 id="ngo-claim-title">Reserve this relief batch</h2><p className="ngo-dialog-subtitle">{batch.isMagicBayong ? 'Surprise Magic Bayong' : batch.itemName} · {batch.merchantId?.storeName}</p>
    <section className="food-safety-block"><h3>Storage and allergen details</h3><p>{batch.storageType === 'room_temp_baked' ? 'Room temperature · baked goods' : 'Refrigerated · cooked meal'} · Consume within {String(batch.consumeWithin || 'check label').replaceAll('_', ' ')}{batch.safeUntil ? ` · Safe until ${new Date(batch.safeUntil).toLocaleString('en-PH')}` : ''}</p>{batch.keyIngredients && <p>Ingredients: {batch.keyIngredients}</p>}<div className="ngo-allergen-list">{(batch.allergens?.length ? batch.allergens : ['Details unavailable']).map(tag => <span key={tag}>{tag}</span>)}</div></section>
    <form className="ngo-claim-form" onSubmit={submit}><label className="field-label">Bulk quantity<input className="field-input" type="number" min="1" max={maximum} step="1" inputMode="numeric" value={qty} onChange={event => setQty(Math.max(1, Math.min(maximum, Number(event.target.value) || 1)))} /><small>Up to {batch.remainingQty} packs available.</small></label><label className="field-label">Pickup contact name<input className="field-input" required minLength="2" value={name} onChange={event => setName(event.target.value)} /></label><label className="field-label">Mobile number<input className="field-input" type="tel" required value={phone} onChange={event => setPhone(event.target.value)} /></label><div className="ngo-order-total">{batch.isDonationOnly || unitPrice === 0 ? <strong>Free NGO donation</strong> : <strong>Total at pickup: ₱{(unitPrice * qty).toFixed(2)}</strong>}<span>{qty} pack{qty === 1 ? '' : 's'} · Pay at partner counter</span></div><label className="safety-acknowledgement"><input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} required /><span>We reviewed the storage instructions and allergen information.</span></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="ngo-claim-button" disabled={busy || !acknowledged}>{busy ? 'Reserving batch…' : 'Get pickup pass'}</button></form>
  </section></div>;
}
