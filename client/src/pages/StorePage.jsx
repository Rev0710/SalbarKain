import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../utils/api.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { serverNow } from '../utils/serverClock.js';
import BatchCard from '../components/BatchCard.jsx';
import { artSrc } from '../components/EditorialKit.jsx';
import './ResidentMarket.css';
import './StorePage.css';

// /stores/:id — one verified store: who they are, when they're open, and every
// food listing they have up right now. Reserving opens the usual drawer on the
// marketplace, so payment and the pickup pass work the same way everywhere.

const CATEGORY = { bakery: 'Bakery', eatery: 'Carinderia / eatery', grocery: 'Minimart / grocery', other: 'Food partner' };
const clean = value => String(value || '').replace(/\bunspecified\b/gi, '').replace(/\s+/g, ' ').trim();
function clock(value) {
  if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) return '';
  const [h, m] = value.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
function hoursLine(store) {
  const opens = clock(store.openingTime); const closes = clock(store.closingTime);
  if (opens && closes) return `${opens} – ${closes}`;
  if (closes) return `Closes ${closes}`;
  if (opens) return `Opens ${opens}`;
  return 'Hours not posted';
}
function directionsUrl(store) {
  const coords = store?.location?.coordinates;
  if (Array.isArray(coords) && coords.length === 2 && Number.isFinite(coords[0]) && Number.isFinite(coords[1]) && (coords[0] || coords[1])) {
    return `https://www.google.com/maps/dir/?api=1&destination=${coords[1]},${coords[0]}`;
  }
  const place = [clean(store.address), clean(store.barangay), clean(store.municipality), 'Iloilo'].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
}

export default function StorePage({ session }) {
  const { pathname } = useLocation();
  const id = pathname.split('/').filter(Boolean)[1] || '';
  const navigate = useNavigate();
  const [store, setStore] = useState(null);
  const [batches, setBatches] = useState([]);
  const [state, setState] = useState('loading'); // loading | ready | missing | error
  const [sort, setSort] = useState('ending');

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setState('loading');
    try {
      const [partnersRes, batchesRes] = await Promise.all([
        api.get('/batches/partners'),
        api.get('/batches', { params: { merchant: id, limit: 100 } }),
      ]);
      const partners = Array.isArray(partnersRes.data?.data?.partners) ? partnersRes.data.data.partners : [];
      const list = Array.isArray(batchesRes.data?.data?.batches) ? batchesRes.data.data.batches : [];
      const found = partners.find(item => String(item._id) === id);
      // A store that is posting but not yet in the cached directory: build it from its listings.
      const fromListing = list[0]?.merchantId;
      const info = found || (fromListing ? { _id: id, storeName: fromListing.storeName, category: fromListing.category, address: fromListing.address, barangay: fromListing.barangay, municipality: fromListing.municipality, location: fromListing.location, storefrontPhotoUrl: fromListing.storefrontPhotoUrl, averageRating: fromListing.averageRating, totalReviews: fromListing.totalReviews, closingTime: fromListing.defaultClosingTime, openingTime: fromListing.defaultOpeningTime } : null);
      if (!info) { setState('missing'); return; }
      setStore(info); setBatches(list); setState('ready');
    } catch (error) {
      if (error.response?.status === 400) setState('missing'); else if (!quiet) setState('error');
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);
  // Keep the counts fresh while the page is open.
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load({ quiet: true }); }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);
  useEffect(() => { if (store?.storeName) document.title = `${store.storeName} · SalbarKain`; return () => { document.title = 'SalbarKain'; }; }, [store?.storeName]);

  const now = serverNow();
  const live = batches.filter(batch => Number(batch.remainingQty) > 0 && new Date(batch.expiresAt).getTime() > now);
  const sorted = [...live].sort((a, b) => sort === 'price'
    ? (Number(a.flashPrice ?? a.price) || 0) - (Number(b.flashPrice ?? b.price) || 0)
    : sort === 'newest' ? new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
      : new Date(a.expiresAt) - new Date(b.expiresAt));
  const packs = live.reduce((sum, batch) => sum + (Number(batch.remainingQty) || 0), 0);
  const isNgo = session?.role === 'ngo' && (session?.verificationStatus === 'verified' || session?.verified === true);

  if (state === 'loading') return <main className="market-shell rs store-page" aria-busy="true"><p className="loading-line">Opening the store…</p></main>;
  if (state === 'missing' || state === 'error') return <main className="market-shell rs store-page">
    <Link className="store-back" to="/stores"><BackIcon />All stores</Link>
    <section className="store-missing">
      <h1>{state === 'missing' ? 'This store isn’t available' : 'The store could not load'}</h1>
      <p>{state === 'missing' ? 'It may have paused its account, or the link is incomplete. Other verified stores are still posting food.' : 'Check your connection and try again.'}</p>
      {state === 'error' ? <button type="button" className="primary-button" onClick={() => void load()}>Try again</button> : <Link className="primary-button" to="/stores">See all stores</Link>}
    </section>
  </main>;

  const photo = safeImageUrl(store.storefrontPhotoUrl);
  const place = [clean(store.barangay), clean(store.municipality)].filter(Boolean).join(', ') || 'Iloilo Province';
  const rating = Number(store.averageRating) || 0;
  const reviews = Number(store.totalReviews) || 0;
  const openState = store.openNow === true ? 'Open now' : store.openNow === false ? 'Closed now' : '';

  return <main className="market-shell rs store-page" aria-labelledby="store-title">
    <Link className="store-back" to="/stores"><BackIcon />All stores</Link>
    <header className="store-hero">
      <div className="store-hero-media">
        {photo ? <img src={photo} alt="" onError={event => { event.currentTarget.hidden = true; }} /> : <img className="is-art" src={artSrc('store', true)} alt="" />}
      </div>
      <div className="store-hero-copy">
        <p className="store-kicker"><CheckIcon />Verified store · {CATEGORY[store.category] || 'Food partner'}</p>
        <h1 id="store-title">{store.storeName || 'Verified food partner'}</h1>
        <p className="store-place">{place}{clean(store.address) ? <span> · {clean(store.address)}</span> : null}</p>
        <ul className="store-facts" aria-label="Store details">
          <li><strong>{live.length ? `${packs} ${packs === 1 ? 'pack' : 'packs'}` : 'No food'}</strong><span>{live.length ? `in ${live.length} ${live.length === 1 ? 'listing' : 'listings'} now` : 'posted right now'}</span></li>
          <li><strong>{hoursLine(store)}</strong><span>{openState || 'Store hours'}</span></li>
          <li><strong>{reviews ? `★ ${rating.toFixed(1)}` : 'New'}</strong><span>{reviews ? `${reviews} ${reviews === 1 ? 'review' : 'reviews'}` : 'No reviews yet'}</span></li>
        </ul>
        <div className="store-actions">
          <a className="secondary-button" href={directionsUrl(store)} target="_blank" rel="noopener noreferrer"><PinIcon />Directions</a>
          {session && <Link className="secondary-button" to="/map">See on map</Link>}
        </div>
      </div>
    </header>

    <section className="store-food" aria-labelledby="store-food-title">
      <div className="store-food-head">
        <h2 id="store-food-title">Food available now</h2>
        {live.length > 1 && <label className="store-sort"><span>Sort</span><select value={sort} onChange={event => setSort(event.target.value)}>
          <option value="ending">Pickup ends soonest</option>
          <option value="newest">Newest first</option>
          <option value="price">Lowest price</option>
        </select></label>}
      </div>
      {sorted.length ? <div className="batch-list store-batch-list">{sorted.map(batch => <div key={batch._id} data-batch={batch._id}>
        <BatchCard batch={batch} isNgo={isNgo} onClaim={item => navigate(`/?batch=${encodeURIComponent(item._id)}&reserve=1`)} onReport={item => navigate(`/?batch=${encodeURIComponent(item._id)}&report=1`)} />
      </div>)}</div>
        : <div className="store-empty">
          <img src={artSrc('store', true)} alt="" />
          <div><h3>Nothing posted right now</h3>
            <p>{store.storeName || 'This store'} posts surplus near closing time{clock(store.closingTime) ? `, usually before ${clock(store.closingTime)}` : ''}. Turn on alerts in your profile to hear about new food.</p>
            <Link className="primary-button" to="/">Browse food from other stores</Link></div>
        </div>}
    </section>
  </main>;
}

function BackIcon() { return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M15 18 9 12l6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
function CheckIcon() { return <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.4 6.6 11.4 12.5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
function PinIcon() { return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" /><circle cx="12" cy="10" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.9" /></svg>; }
