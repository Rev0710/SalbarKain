import { useCallback, useEffect, useState } from 'react';
import { api } from '../../utils/api.js';
import { safeImageUrl } from '../../utils/safeImageUrl.js';
import ConfirmModal from '../ConfirmModal.jsx';
import { when } from './adminFormat.js';

// Reports for the admin team: food and listing reports from buyers and NGOs,
// and app problems from stores. Each one is decided once:
//   listing — Confirm (counts against the store) or Not valid
//   app     — Mark resolved, with an answer the store receives
// and any report can carry messages to the store.
const STATUS_FILTERS = [['open', 'Open'], ['replied', 'Store replied'], ['confirmed', 'Confirmed'], ['dismissed', 'Not valid'], ['resolved', 'Resolved'], ['all', 'All']];
const PAGE_SIZE = 8;
const KIND_FILTERS = [['all', 'All reports'], ['listing', 'Food & listings'], ['system', 'App problems']];
const STATUS_WORDS = { open: 'Open', confirmed: 'Confirmed', dismissed: 'Not valid', resolved: 'Resolved' };
const OUTCOME_WORDS = { warning: 'warning sent to the store', suspended: 'store paused for 7 days', closed: 'account closed' };
const DEFAULT_RULES = { warningsUpTo: 2, pauseAt: 3, closeAt: 9, pauseDays: 7 };

const dateOnly = value => (value ? new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) : '');

// What confirming this report will do to the store, said before the admin confirms.
export function consequenceText(report, rules = DEFAULT_RULES) {
  const next = (Number(report?.store?.confirmedReports) || 0) + 1;
  const store = report?.storeName || 'This store';
  if (next >= rules.closeAt) return `This becomes confirmed report ${next} of ${rules.closeAt}. ${store}’s account will be closed and its personal details erased. Past rescues stay as “Deleted store”. This can’t be undone.`;
  if (next >= rules.pauseAt) return `This becomes confirmed report ${next} of ${rules.closeAt}. ${store} will be paused for ${rules.pauseDays} days${report?.store?.pausedByReports ? ', added after its current pause ends' : ''}: its food leaves the marketplace and open pickups are cancelled.`;
  return `This becomes confirmed report ${next} of ${rules.closeAt}. ${store} gets a warning. At ${rules.pauseAt} confirmed reports the store is paused for ${rules.pauseDays} days.`;
}

function standingLine(report, rules) {
  const store = report.store;
  if (!store) return 'Store account closed';
  const count = `Confirmed reports: ${store.confirmedReports} of ${rules.closeAt}`;
  if (store.status === 'deleted') return `${count} · account closed`;
  if (store.pausedByReports && store.suspendedUntil) return `${count} · paused until ${dateOnly(store.suspendedUntil)}`;
  if (store.status === 'suspended') return `${count} · suspended by an admin`;
  return `${count} · store active`;
}

function ReportCard({ report, rules, busy, onAction }) {
  const photo = safeImageUrl(report.photoUrl);
  const isSystem = report.kind === 'system';
  const kindLabel = isSystem ? 'App problem' : report.reason === 'spoilage' ? 'Food safety' : 'Listing issue';
  const from = isSystem
    ? `From ${report.storeName}${report.page ? ` · while on ${report.page}` : ''}`
    : `From ${report.reporterName}${report.reporterRole === 'ngo' ? ' (NGO)' : ''}${report.verifiedClaimer ? ' · picked up this food' : ''}`;
  return <article className={`ad-report ${report.status === 'open' ? 'is-open' : ''} ${report.storeRepliedAt ? 'has-reply' : ''}`} aria-labelledby={`report-${report.id}-title`}>
    <div className="ad-report-top">
      <span className={`ad-report-kind is-${isSystem ? 'system' : report.reason}`}>{kindLabel}</span>
      {report.storeRepliedAt && <span className="ad-report-replied">Store replied</span>}
      <span className={`admin-status-badge ${report.status === 'open' ? 'pending' : report.status === 'confirmed' ? 'suspended' : 'verified'}`}>{STATUS_WORDS[report.status]}</span>
      <span className="ad-report-time">{when(report.createdAt)}</span>
    </div>
    <h3 id={`report-${report.id}-title`}>{report.storeName}{report.itemName ? <span> · {report.itemName}</span> : null}</h3>
    <p className="ad-report-reason">{report.reasonLabel}</p>
    {report.note ? <p className="ad-report-note">“{report.note}”</p> : <p className="ad-report-note is-empty">No details were added.</p>}
    <p className="ad-report-from">{from}</p>
    {photo && <a className="ad-report-photo" href={photo} target="_blank" rel="noreferrer"><img src={photo} alt={`Photo sent with the report about ${report.storeName}`} loading="lazy" /><span>Open photo</span></a>}
    {!isSystem && <p className="ad-report-standing">{standingLine(report, rules)}</p>}
    {report.status !== 'open' && <p className="ad-report-decision">
      {STATUS_WORDS[report.status]} by {report.reviewedByName || 'an admin'}{report.reviewedAt ? ` · ${when(report.reviewedAt)}` : ''}
      {report.status === 'confirmed' && report.strikeNumber ? ` · report ${report.strikeNumber} of ${rules.closeAt}, ${OUTCOME_WORDS[report.outcome] || ''}` : ''}
      {report.decisionNote ? <span className="ad-report-private">Team note: {report.decisionNote}</span> : null}
    </p>}
    {report.reply && <p className="ad-report-reply"><strong>Answer sent to the store:</strong> {report.reply}</p>}
    {report.messages?.length > 0 && <ol className="ad-report-thread" aria-label="Messages with the store">{report.messages.map((message, index) => <li key={index} className={message.from === 'store' ? 'is-store' : 'is-team'}><strong>{message.from === 'store' ? `${message.fromName} (store)` : message.fromName}</strong> · {when(message.sentAt)}<p>{message.body}</p></li>)}</ol>}
    <div className="ad-report-actions">
      {report.status === 'open' && !isSystem && <>
        <button type="button" className="primary-button compact" disabled={busy} onClick={() => onAction('confirm', report)}>Confirm report</button>
        <button type="button" className="secondary-button compact" disabled={busy} onClick={() => onAction('dismiss', report)}>Not valid</button>
      </>}
      {report.status === 'open' && isSystem && <button type="button" className="primary-button compact" disabled={busy} onClick={() => onAction('resolve', report)}>Mark resolved</button>}
      {report.store?.status !== 'deleted' && report.store && <button type="button" className="secondary-button compact" disabled={busy} onClick={() => onAction('message', report)}>{report.storeRepliedAt ? 'Answer store' : 'Message store'}</button>}
      {report.storeRepliedAt && <button type="button" className="text-button" disabled={busy} onClick={() => onAction('read', report)}>Mark reply as read</button>}
    </div>
  </article>;
}

const DIALOGS = {
  confirm: { title: 'Confirm this report?', label: 'Confirm report', variant: 'danger', field: 'note', fieldLabel: 'Note for the admin team (optional)', placeholder: 'What you checked, e.g. the photo shows mould.', required: false },
  dismiss: { title: 'Mark this report not valid?', label: 'Not valid', variant: 'primary', field: 'note', fieldLabel: 'Note for the admin team (optional)', placeholder: 'Why it doesn’t count, e.g. the store was open at that time.', required: false },
  resolve: { title: 'Mark this problem resolved?', label: 'Send answer and resolve', variant: 'primary', field: 'reply', fieldLabel: 'Answer for the store', placeholder: 'What you fixed or what the store should do next.', required: true },
  message: { title: 'Message the store', label: 'Send message', variant: 'primary', field: 'body', fieldLabel: 'Message', placeholder: 'Write to the store about this report.', required: true },
};

export default function AdminReportsPanel({ refreshKey = 0, compact = false, limit = 0, onChanged = () => {}, onNotice = () => {}, onSeeAll }) {
  const [status, setStatus] = useState('open'); const [kind, setKind] = useState('all');
  const [reports, setReports] = useState([]); const [counts, setCounts] = useState({}); const [rules, setRules] = useState(DEFAULT_RULES);
  const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [dialog, setDialog] = useState(null); const [text, setText] = useState(''); const [busy, setBusy] = useState(false);

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    try {
      const { data } = await api.get('/admin/reports', { params: { status: compact ? 'open' : status, kind: compact ? 'all' : kind } });
      setReports(Array.isArray(data?.data?.reports) ? data.data.reports : []);
      setCounts(data?.data?.counts || {}); setRules({ ...DEFAULT_RULES, ...(data?.data?.rules || {}) }); setError('');
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Reports could not load. Pull down to try again.');
    } finally { setLoading(false); }
  }, [status, kind, compact]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (refreshKey) void load({ quiet: true }); }, [refreshKey, load]);

  function openAction(action, report) {
    if (action === 'read') { void markRead(report); return; }
    setText(''); setDialog({ action, report });
  }
  async function markRead(report) {
    setBusy(true);
    try { await api.post(`/admin/reports/${encodeURIComponent(report.id)}/reply-read`); await load({ quiet: true }); onChanged(); }
    catch (requestError) { onNotice(requestError.response?.data?.message || 'That could not be saved. Try again.'); }
    finally { setBusy(false); }
  }
  const [page, setPage] = useState(0);
  useEffect(() => { setPage(0); }, [status, kind]);

  async function runAction() {
    if (!dialog || busy) return;
    const { action, report } = dialog;
    setBusy(true);
    try {
      if (action === 'message') {
        await api.post(`/admin/reports/${encodeURIComponent(report.id)}/message`, { body: text.trim() });
        onNotice(`Message sent to ${report.storeName}.`);
      } else {
        const { data } = await api.post(`/admin/reports/${encodeURIComponent(report.id)}/decision`, { decision: action, note: action === 'resolve' ? '' : text.trim(), reply: action === 'resolve' ? text.trim() : '' });
        const standing = data?.data?.standing;
        onNotice(action === 'confirm' && standing
          ? standing.outcome === 'closed' ? `${report.storeName} reached ${standing.count} confirmed reports. The account was closed.`
            : standing.outcome === 'suspended' ? `${report.storeName} is paused for ${rules.pauseDays} days (${standing.count} confirmed reports).`
              : `Report confirmed. ${report.storeName} was warned (${standing.count} of ${rules.closeAt}).`
          : action === 'dismiss' ? 'Marked not valid. The person who reported it was told.' : 'Marked resolved. The store received your answer.');
      }
      setDialog(null); setText('');
      await load({ quiet: true }); onChanged();
    } catch (requestError) {
      onNotice(requestError.response?.data?.message || 'That action could not be saved. Try again.');
      if (requestError.response?.status === 409) { setDialog(null); await load({ quiet: true }); onChanged(); }
    } finally { setBusy(false); }
  }

  const pageCount = limit ? 1 : Math.max(1, Math.ceil(reports.length / PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);
  const shown = limit ? reports.slice(0, limit) : reports.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);
  const config = dialog ? DIALOGS[dialog.action] : null;
  const tooShort = config?.required && text.trim().length < 3;

  return <section className={compact ? 'ad-reports is-compact' : 'panel ad-reports'} aria-labelledby={compact ? 'ad-needs-reports-title' : 'ad-reports-title'}>
    {compact ? <div className="ad-needs-head"><h3 id="ad-needs-reports-title">Open reports <span>{counts.open || 0}</span></h3>{onSeeAll && (counts.open || 0) > shown.length && <button type="button" className="text-button" onClick={onSeeAll}>See all reports</button>}</div>
      : <div className="ad-panel-head"><div><h2 id="ad-reports-title">Reports</h2><p className="ad-hil" lang="hil">Mga report halin sa mga manugbakal kag tindahan</p><p className="panel-subtitle">Only reports you confirm count against a store: {rules.warningsUpTo === 2 ? '1–2' : `1–${rules.warningsUpTo}`} are warnings, {rules.pauseAt} pauses the store for {rules.pauseDays} days, each one after that adds another {rules.pauseDays} days, and {rules.closeAt} closes the account.</p></div><span className="admin-count">{counts.open || 0} open</span></div>}
    {!compact && <div className="ad-report-filters">
      <div className="admin-status-filters" role="group" aria-label="Report status">{STATUS_FILTERS.map(([value, label]) => <button key={value} type="button" className={`filter-pill ${status === value ? 'active' : ''}`} aria-pressed={status === value} onClick={() => setStatus(value)}>{label}{value === 'open' && counts.open ? ` (${counts.open})` : value === 'replied' && counts.replied ? ` (${counts.replied})` : ''}</button>)}</div>
      <label className="field-label">Type<select className="field-input" value={kind} onChange={event => setKind(event.target.value)}>{KIND_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    </div>}
    {loading ? <p className="ad-empty" role="status">Loading reports…</p>
      : error ? <div className="alert-banner admin-error-banner" role="alert">{error}</div>
        : shown.length === 0 ? <p className="ad-empty">{compact ? 'No open reports. Nice and quiet.' : status === 'open' ? 'No open reports right now.' : status === 'replied' ? 'No store replies waiting.' : 'No reports in this filter.'}</p>
          : <><div className="ad-report-list">{shown.map(report => <ReportCard key={report.id} report={report} rules={rules} busy={busy} onAction={openAction} />)}</div>
            {!limit && pageCount > 1 && <nav className="ad-pager" aria-label="Report pages">
              <button type="button" className="secondary-button compact" onClick={() => setPage(current - 1)} disabled={current === 0}>Previous</button>
              <span aria-live="polite">Page {current + 1} of {pageCount} · {reports.length} reports</span>
              <button type="button" className="secondary-button compact" onClick={() => setPage(current + 1)} disabled={current >= pageCount - 1}>Next</button>
            </nav>}</>}
    <ConfirmModal isOpen={Boolean(dialog)} title={config?.title || ''} message={dialog?.action === 'confirm' ? consequenceText(dialog.report, rules) : dialog?.action === 'dismiss' ? 'Nothing counts against the store. The person who reported it is told that you reviewed it.' : dialog ? `${dialog.report.storeName} gets this in their notifications and on their phone, and it’s saved on the report.` : ''}
      confirmLabel={config?.label} variant={config?.variant || 'primary'} isLoading={busy} confirmDisabled={Boolean(tooShort)} onConfirm={runAction} onCancel={() => { if (!busy) { setDialog(null); setText(''); } }}>
      {config && <label className="field-label confirm-modal-reason">{config.fieldLabel}<textarea className="field-input" rows={3} maxLength={config.field === 'note' ? 300 : 500} required={config.required} value={text} onChange={event => setText(event.target.value)} placeholder={config.placeholder} /><small>{config.required && tooShort ? 'At least 3 characters.' : `${text.trim().length}/${config.field === 'note' ? 300 : 500}`}{dialog?.action === 'confirm' || dialog?.action === 'dismiss' ? ' · Only the admin team sees this note.' : ''}</small></label>}
    </ConfirmModal>
  </section>;
}
