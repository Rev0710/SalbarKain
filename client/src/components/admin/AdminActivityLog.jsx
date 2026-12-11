import { useCallback, useEffect, useState } from 'react';
import { api } from '../../utils/api.js';
import { when } from './adminFormat.js';

// What each recorded admin action means, in plain words.
const ACTIONS = {
  partner_approved: 'approved partner', partner_rejected: 'rejected partner', partner_suspended: 'suspended partner',
  partner_deleted: 'deleted partner account', partner_certification_changed: 'changed certification for',
  partner_location_corrected: 'moved the map pin for', batch_restored: 'restored listing', batch_dismissed: 'dismissed reports on',
  batch_recalled: 'recalled listing', merchant_suspended_from_report: 'suspended store after a report:',
  admin_invited: 'added admin', admin_invite_renewed: 'sent a new setup link to', admin_access_changed: 'changed admin access for',
  lgu_officer_invited: 'invited officer', lgu_invite_renewed: 'renewed officer invite for', lgu_officer_status_changed: 'changed officer access for',
  report_confirmed: 'confirmed a report about', report_dismissed: 'marked not valid a report about', report_resolved: 'answered an app problem from',
  merchant_messaged: 'messaged store', partner_auto_suspended: 'paused automatically:', partner_auto_closed: 'closed automatically:',
};
const OUTCOME_WORDS = { warning: 'warning sent', suspended: 'store paused for 7 days', closed: 'account closed' };
const FILTERS = [
  ['', 'All activity'], ['partner_approved', 'Approvals'], ['partner_suspended', 'Partner suspensions'], ['batch_recalled', 'Recalls'],
  ['admin_invited', 'New admins'], ['admin_access_changed', 'Admin access changes'],
  ['report_confirmed', 'Confirmed reports'], ['merchant_messaged', 'Messages to stores'],
];
const PAGE = 15;
const STATUS_WORDS = { verified: 'active', pending: 'invited', suspended: 'removed' };

function detailLine(entry) {
  const d = entry.details || {};
  if (entry.action === 'admin_access_changed' && d.from && d.to) return `${STATUS_WORDS[d.from] || d.from} → ${STATUS_WORDS[d.to] || d.to}`;
  if (entry.action === 'admin_invited' || entry.action === 'admin_invite_renewed') return d.emailSent ? 'Link emailed' : 'Link shared by hand';
  if (entry.action === 'report_confirmed' && d.confirmedReports) return `Confirmed report ${d.confirmedReports} of 9 · ${OUTCOME_WORDS[d.outcome] || ''}`;
  return '';
}

// Read-only history of admin decisions: who did what, to whom, and why.
export default function AdminActivityLog({ session = {}, refreshKey = 0 }) {
  const [entries, setEntries] = useState([]); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [action, setAction] = useState(''); const [mine, setMine] = useState(false); const [more, setMore] = useState(false); const [loadingMore, setLoadingMore] = useState(false);
  // Pages already loaded, so Previous is instant; Next loads the following page.
  const [pages, setPages] = useState([]); const [pageIndex, setPageIndex] = useState(0);

  const fetchPage = useCallback(async (before) => {
    const params = { limit: PAGE, ...(action ? { action } : {}), ...(mine && session.id ? { actor: session.id } : {}), ...(before ? { before } : {}) };
    const { data } = await api.get('/admin/audit-log', { params });
    return Array.isArray(data?.data?.entries) ? data.data.entries : [];
  }, [action, mine, session.id]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchPage().then(rows => { if (alive) { setEntries(rows); setPages([rows]); setPageIndex(0); setMore(rows.length === PAGE); setError(''); } })
      .catch(requestError => { if (alive) setError(requestError.response?.data?.message || 'The activity log could not load.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [fetchPage]);
  // Pull-to-refresh: reload the newest entries without blanking the list.
  useEffect(() => {
    if (!refreshKey) return undefined;
    let alive = true;
    fetchPage().then(rows => { if (alive) { setEntries(rows); setPages([rows]); setPageIndex(0); setMore(rows.length === PAGE); setError(''); } }).catch(() => {});
    return () => { alive = false; };
  }, [refreshKey]); // fetchPage changes with the filters, which reload on their own.

  async function nextPage() {
    if (pages[pageIndex + 1]) { setPageIndex(pageIndex + 1); setEntries(pages[pageIndex + 1]); setMore(pageIndex + 2 < pages.length || pages[pageIndex + 1].length === PAGE); return; }
    setLoadingMore(true);
    try {
      const last = entries[entries.length - 1];
      const rows = await fetchPage(last?.createdAt);
      if (!rows.length) { setMore(false); return; }
      setPages(current => [...current.slice(0, pageIndex + 1), rows]);
      setPageIndex(pageIndex + 1); setEntries(rows); setMore(rows.length === PAGE);
    } catch (requestError) { setError(requestError.response?.data?.message || 'Older activity could not load.'); }
    finally { setLoadingMore(false); }
  }
  function previousPage() {
    if (pageIndex === 0) return;
    setPageIndex(pageIndex - 1); setEntries(pages[pageIndex - 1]); setMore(true);
  }

  return <section className="panel ad-activity" aria-labelledby="ad-activity-title">
    <div className="ad-panel-head">
      <div><h2 id="ad-activity-title">Activity log</h2><p className="panel-subtitle">Every approval, suspension, recall and admin change, with who made it. Entries can’t be edited or deleted.</p></div>
    </div>
    <div className="ad-activity-filters">
      <label className="field-label">Show<select className="field-input" value={action} onChange={event => setAction(event.target.value)}>{FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="checkbox-row"><input type="checkbox" checked={mine} onChange={event => setMine(event.target.checked)} /> Only my actions</label>
    </div>
    {loading ? <p className="loading-line">Loading activity…</p>
      : error ? <p className="form-error" role="alert">{error}</p>
      : entries.length === 0 ? <p className="ad-empty">Nothing recorded yet{action || mine ? ' for this filter' : ''}. Decisions you make in the admin dashboard will appear here.</p>
      : <ol className="ad-activity-list">{entries.map(entry => <li key={entry.id}>
        <time dateTime={entry.createdAt}>{when(entry.createdAt)}</time>
        <p><strong>{entry.actorName || 'An admin'}</strong> {ACTIONS[entry.action] || entry.action.replaceAll('_', ' ')} <strong>{entry.targetLabel || 'an item'}</strong>{entry.targetMunicipality ? ` (${entry.targetMunicipality})` : ''}</p>
        {(entry.reason || detailLine(entry)) && <p className="ad-activity-note">{[detailLine(entry), entry.reason && `Reason: ${entry.reason}`].filter(Boolean).join(' · ')}</p>}
      </li>)}</ol>}
    {!loading && !error && (pageIndex > 0 || more) && <nav className="ad-pager" aria-label="Activity pages">
      <button type="button" className="secondary-button compact" onClick={previousPage} disabled={pageIndex === 0 || loadingMore}>Previous</button>
      <span aria-live="polite">Page {pageIndex + 1}{more ? '' : ` of ${pageIndex + 1}`} · newest first</span>
      <button type="button" className="secondary-button compact" onClick={() => void nextPage()} disabled={!more || loadingMore}>{loadingMore ? 'Loading…' : 'Next'}</button>
    </nav>}
  </section>;
}
