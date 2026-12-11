import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../utils/api.js';
import { safeImageUrl } from '../../utils/safeImageUrl.js';
import Pager, { usePaged } from '../Pager.jsx';

// Buyer ratings for every store, with each store's confirmed reports, so the
// admin team can spot a store that needs a word before reports pile up.
const SORTS = [['low', 'Lowest rated first'], ['reviews', 'Most reviews'], ['reports', 'Most confirmed reports'], ['name', 'Store name']];
const PAGE_SIZE = 10;
const STATUS_WORDS = { verified: 'Active', pending: 'Pending', suspended: 'Suspended', rejected: 'Rejected' };

function Stars({ value }) {
  const rounded = Math.round(value);
  return <span className="ad-stars" role="img" aria-label={`${value.toFixed(1)} out of 5 stars`}>{'★'.repeat(rounded)}<span aria-hidden="true">{'★'.repeat(5 - rounded)}</span></span>;
}

// How many buyers gave each star rating. Totals only: no names, no review text.
function Breakdown({ store }) {
  const counts = store.breakdown || {};
  const total = Number(store.totalReviews) || 0;
  return <div className="ad-breakdown">
    <ol className="ad-breakdown-bars" aria-label={`Rating totals for ${store.storeName}`}>
      {[5, 4, 3, 2, 1].map(star => {
        const count = Number(counts[star]) || 0;
        const share = total ? Math.round(count / total * 100) : 0;
        return <li key={star} className={star <= 2 ? 'is-low' : ''}>
          <span className="ad-breakdown-star">{star} ★</span>
          <span className="ad-breakdown-track" aria-hidden="true"><span style={{ width: `${share}%` }} /></span>
          <span className="ad-breakdown-count">{count} <small>({share}%)</small></span>
        </li>;
      })}
    </ol>
    <p className="ad-breakdown-note">{store.withComments ? `${store.withComments} of ${total} ratings include a written comment. ` : ''}To protect buyers, the admin team sees totals only, not who rated or what they wrote.</p>
  </div>;
}

export default function MerchantRatingsPanel({ refreshKey = 0 }) {
  const [stores, setStores] = useState([]); const [rules, setRules] = useState({ closeAt: 9 });
  const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [sort, setSort] = useState('low'); const [search, setSearch] = useState(''); const [open, setOpen] = useState('');

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    try {
      const { data } = await api.get('/admin/merchant-ratings');
      setStores(Array.isArray(data?.data?.stores) ? data.data.stores : []); setRules(data?.data?.rules || { closeAt: 9 }); setError('');
    } catch (requestError) { setError(requestError.response?.data?.message || 'Store ratings could not load.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (refreshKey) void load({ quiet: true }); }, [refreshKey, load]);

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    const rows = stores.filter(store => !term || [store.storeName, store.barangay, store.municipality].join(' ').toLowerCase().includes(term));
    const byName = (a, b) => a.storeName.localeCompare(b.storeName);
    return [...rows].sort(sort === 'name' ? byName
      : sort === 'reviews' ? (a, b) => b.totalReviews - a.totalReviews || byName(a, b)
        : sort === 'reports' ? (a, b) => b.confirmedReports - a.confirmedReports || byName(a, b)
          // Rated stores first, lowest average at the top; unrated stores last.
          : (a, b) => (a.totalReviews ? 0 : 1) - (b.totalReviews ? 0 : 1) || a.averageRating - b.averageRating || byName(a, b));
  }, [stores, sort, search]);
  const paged = usePaged(shown, PAGE_SIZE);
  const totals = useMemo(() => {
    const rated = stores.filter(store => store.totalReviews);
    const reviews = rated.reduce((sum, store) => sum + store.totalReviews, 0);
    const average = reviews ? rated.reduce((sum, store) => sum + store.averageRating * store.totalReviews, 0) / reviews : 0;
    return { reviews, average, low: stores.filter(store => store.totalReviews && store.averageRating < 3).length };
  }, [stores]);

  return <section className="panel ad-ratings" aria-labelledby="ad-ratings-title">
    <div className="ad-panel-head"><div><h2 id="ad-ratings-title">Merchant ratings</h2><p className="ad-hil" lang="hil">Grado kag komento sang mga manugbakal sa kada tindahan</p><p className="panel-subtitle">Ratings come from buyers whose pickup the store scanned. You see each store’s totals; buyers’ names and comments stay private.</p></div><span className="admin-count">{stores.length} stores</span></div>
    {!loading && !error && stores.length > 0 && <div className="ad-rating-summary" role="list" aria-label="All stores at a glance">
      <p role="listitem"><strong>{totals.reviews ? totals.average.toFixed(1) : '–'}</strong><span>Average rating, all stores</span></p>
      <p role="listitem"><strong>{totals.reviews}</strong><span>Ratings from buyers</span></p>
      <p role="listitem" className={totals.low ? 'is-warn' : ''}><strong>{totals.low}</strong><span>{totals.low === 1 ? 'Store' : 'Stores'} below 3 stars</span></p>
    </div>}
    <div className="admin-account-tools">
      <label className="field-label admin-account-search">Search stores<input className="field-input" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Store name or barangay" /></label>
      <label className="field-label">Sort<select className="field-input" value={sort} onChange={event => setSort(event.target.value)}>{SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    </div>
    {loading ? <p className="ad-empty" role="status">Loading store ratings…</p>
      : error ? <div className="alert-banner admin-error-banner" role="alert">{error}</div>
        : shown.length === 0 ? <p className="ad-empty">{stores.length ? 'No stores match your search.' : 'No stores yet.'}</p>
          : <><ul className="ad-rating-list">{paged.rows.map(store => {
            const photo = safeImageUrl(store.photoUrl);
            const expanded = open === store.id;
            return <li key={store.id} className="ad-rating-row">
              <div className="ad-rating-store">
                <span className="admin-account-avatar">{photo ? <img src={photo} alt="" /> : <span>{store.storeName.charAt(0).toUpperCase()}</span>}</span>
                <div><strong>{store.storeName}</strong><span>{[store.barangay, store.municipality].filter(Boolean).join(', ')}</span></div>
              </div>
              <div className="ad-rating-score">{store.totalReviews ? <><b>{store.averageRating.toFixed(1)}</b><Stars value={store.averageRating} /><span>{store.totalReviews} {store.totalReviews === 1 ? 'review' : 'reviews'}{store.lowRatings ? ` · ${store.lowRatings} low` : ''}</span></> : <span className="ad-rating-none">No reviews yet</span>}</div>
              <div className="ad-rating-standing">
                <span className={`admin-status-badge ${store.status}`}>{STATUS_WORDS[store.status] || store.status}</span>
                <span className={store.confirmedReports ? 'has-reports' : ''}>{store.confirmedReports} of {rules.closeAt} confirmed reports{store.suspendedUntil ? ` · paused until ${new Date(store.suspendedUntil).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}` : ''}</span>
              </div>
              <button type="button" className="secondary-button compact" aria-expanded={expanded} aria-controls={`ad-reviews-${store.id}`} disabled={!store.totalReviews} onClick={() => setOpen(expanded ? '' : store.id)}>{expanded ? 'Hide totals' : 'Rating totals'}</button>
              {expanded && <div className="ad-rating-reviews" id={`ad-reviews-${store.id}`}><Breakdown store={store} /></div>}
            </li>;
          })}</ul><Pager paged={paged} label="Store pages" noun="stores" /></>}
  </section>;
}
