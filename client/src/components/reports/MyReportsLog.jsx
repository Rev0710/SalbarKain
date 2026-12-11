import { useEffect, useMemo, useState } from 'react';
import ReportThread from './ReportThread.jsx';
import './MyReports.css';

// The log of reports someone sent, and where each one stands. Stores see the app
// problems they reported; buyers and NGOs see the listings they reported. Each
// report shows a short reference, its progress (sent, being reviewed, answered)
// and the team's answer when there is one.

const when = value => (value ? new Date(value).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

// What each status means to the person who sent the report.
function outcomeFor(report) {
  if (report.status === 'open') return { label: 'Waiting for review', tone: 'is-waiting', step: 'Answer', done: false };
  if (report.kind === 'system') return { label: 'Resolved', tone: 'is-done', step: 'Resolved', done: true };
  if (report.status === 'confirmed') return { label: 'Action taken', tone: 'is-done', step: 'Action taken', done: true };
  if (report.status === 'dismissed') return { label: 'Reviewed, no action', tone: 'is-closed', step: 'Reviewed', done: true };
  return { label: 'Resolved', tone: 'is-done', step: 'Resolved', done: true };
}

const LISTING_RESULT = {
  confirmed: 'We confirmed your report and took action with the store. Thank you for helping keep food safe.',
  dismissed: 'We looked into this and didn’t find enough to act on this time. Thank you for telling us.',
};

const FILTERS = [['all', 'All'], ['open', 'Waiting'], ['answered', 'Answered']];
const PAGE_SIZE = 5;
const day = value => (value ? new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

function Progress({ report, outcome }) {
  const steps = [
    { label: 'Sent', time: report.createdAt, state: 'is-done' },
    { label: 'Being reviewed', time: null, state: outcome.done ? 'is-done' : 'is-current' },
    { label: outcome.step, time: outcome.done ? report.reviewedAt : null, state: outcome.done ? 'is-done' : 'is-next' },
  ];
  return <ol className="mr-steps" aria-label={`Progress: ${outcome.label}`}>
    {steps.map(step => <li key={step.label} className={step.state}>
      <span className="mr-step-dot" aria-hidden="true">{step.state === 'is-done' ? '✓' : ''}</span>
      <span className="mr-step-copy"><strong>{step.label}</strong>{step.time ? <small>{when(step.time)}</small> : step.state === 'is-current' ? <small>The team has it</small> : null}</span>
    </li>)}
  </ol>;
}

export default function MyReportsLog({ kind = 'listing', data, loading, error, onRetry, onReportProblem, onReply, headingLevel = 2 }) {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const reports = useMemo(() => (Array.isArray(data?.reports) ? data.reports : []), [data]);
  const counts = data?.counts || { total: reports.length, open: reports.filter(r => r.status === 'open').length, answered: reports.filter(r => r.status !== 'open').length, unseen: reports.filter(r => r.unseen).length };
  const needle = query.trim().toLowerCase();
  const shown = reports.filter(report => (filter === 'all' || (filter === 'open' ? report.status === 'open' : report.status !== 'open'))
    && (!needle || [report.ref, report.itemName, report.storeName, report.reasonLabel, report.note].some(value => String(value || '').toLowerCase().includes(needle))));
  const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);
  const pageRows = shown.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);
  useEffect(() => { setPage(0); }, [filter, needle]);
  const Title = `h${Math.min(6, headingLevel + 1)}`;

  if (loading && !data) return <p className="mr-state" role="status">Loading your reports…</p>;
  if (error && !data) return <div className="mr-state is-error" role="alert">{error}{onRetry && <button type="button" className="text-button" onClick={onRetry}>Try again</button>}</div>;

  return <div className="mr">
    <div className="mr-summary" role="list" aria-label="Your reports at a glance">
      <p role="listitem"><strong>{counts.open}</strong><span>Waiting for review</span></p>
      <p role="listitem"><strong>{counts.answered}</strong><span>{kind === 'system' ? 'Resolved' : 'Reviewed'}</span></p>
      <p role="listitem" className={counts.unseen ? 'is-new' : ''}><strong>{counts.unseen}</strong><span>New {counts.unseen === 1 ? 'answer' : 'answers'}</span></p>
    </div>

    {reports.length > 0 && <div className="mr-toolbar">
      <div className="mr-filter" role="group" aria-label="Show reports">
        {FILTERS.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} className={filter === value ? 'is-current' : ''} onClick={() => setFilter(value)}>{label}{value === 'open' && counts.open ? <span className="mr-count">{counts.open}</span> : value === 'answered' && counts.answered ? <span className="mr-count">{counts.answered}</span> : null}</button>)}
      </div>
      {reports.length > PAGE_SIZE && <label className="mr-search"><span className="sr-only">Search your reports</span>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" /><path d="m20 20-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search by reference or item" />
      </label>}
    </div>}

    {reports.length === 0 ? <div className="mr-empty">
      <strong>No reports yet</strong>
      <p>{kind === 'system' ? 'If something in the app isn’t working, tell the SalbarKain team. Every report you send is listed here with the team’s answer.' : 'If a listing is unsafe or not as described, tap the flag on its card. Every report you send is listed here with what the team decided.'}</p>
      {onReportProblem && <button type="button" className="secondary-button" onClick={onReportProblem}>Report a problem</button>}
    </div> : shown.length === 0 ? <p className="mr-state">{needle ? 'No report matches that search.' : filter === 'open' ? 'Nothing is waiting. Every report you sent has been answered.' : 'No answered reports yet. The team will reply here.'}</p>
      : <><ul className="mr-list">{pageRows.map(report => {
        const outcome = outcomeFor(report);
        const subject = report.kind === 'system' ? report.reasonLabel : (report.itemName || 'A listing');
        return <li key={report.id} className={`mr-item ${report.unseen ? 'is-unseen' : ''}`}>
          <div className="mr-item-top">
            <span className="mr-ref">{report.ref}</span>
            <span className="mr-date">Sent {day(report.createdAt)}</span>
            <span className="mr-item-tags">
              {report.unseen && <span className="mr-new">New answer</span>}
              <span className={`mr-pill ${outcome.tone}`}>{outcome.label}</span>
            </span>
          </div>
          <Title className="mr-subject">{subject}</Title>
          <p className="mr-meta">{report.kind === 'system'
            ? [report.page ? `Sent from ${report.page}` : '', report.hasScreenshot ? 'Screenshot attached' : ''].filter(Boolean).join(' · ') || 'App problem'
            : [report.storeName, report.reasonLabel].filter(Boolean).join(' · ')}</p>
          {report.note && <p className="mr-note">“{report.note}”</p>}
          <Progress report={report} outcome={outcome} />
          {report.reply && <div className="mr-answer"><strong>Answer from the SalbarKain team</strong><p>{report.reply}</p><small>{when(report.reviewedAt)}</small></div>}
          {report.kind !== 'system' && LISTING_RESULT[report.status] && <div className="mr-answer"><strong>What we did</strong><p>{LISTING_RESULT[report.status]}</p><small>{when(report.reviewedAt)}</small></div>}
          {onReply
            ? <ReportThread messages={report.messages || []} canReply={Boolean(report.canReply)} onReply={body => onReply(report.id, body)} />
            : (report.messages || []).map((message, index) => <div key={index} className="mr-answer is-message"><strong>{message.fromName}</strong><p>{message.body}</p><small>{when(message.sentAt)}</small></div>)}
        </li>;
      })}</ul>
      {pageCount > 1 && <nav className="mr-pager" aria-label="Report pages">
        <button type="button" className="secondary-button compact" onClick={() => setPage(current - 1)} disabled={current === 0}>Previous</button>
        <span aria-live="polite">Page {current + 1} of {pageCount} · {shown.length} {shown.length === 1 ? 'report' : 'reports'}</span>
        <button type="button" className="secondary-button compact" onClick={() => setPage(current + 1)} disabled={current >= pageCount - 1}>Next</button>
      </nav>}</>}
  </div>;
}
