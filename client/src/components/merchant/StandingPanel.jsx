import { REPORT_NOTE, REPORT_RULES, REPORT_STEPS, STORE_GUIDELINES } from '../../utils/partnerGuidelines.js';

// Store › Account standing: confirmed reports so far, what happens next, the
// partner guidelines, the store's own problem reports with the team's answers,
// and messages from the team about its listings.
const STATUS_WORDS = { open: 'We’re reviewing it', resolved: 'Answered', dismissed: 'Closed', confirmed: 'Confirmed' };
const OUTCOMES = { warning: 'Warning', suspended: '7-day pause', closed: 'Account closed' };
const day = value => (value ? new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const when = value => (value ? new Date(value).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

function standingSummary(standing, rules) {
  const count = standing?.confirmedReports || 0;
  if (standing?.pausedByReports && standing?.suspendedUntil) return { tone: 'is-paused', title: `Paused until ${day(standing.suspendedUntil)}`, body: `${count} confirmed reports. Your store goes live again on its own when the pause ends. One more confirmed report adds another ${rules.pauseDays} days.` };
  if (standing?.status === 'suspended') return { tone: 'is-paused', title: 'Suspended by the admin team', body: 'Check your notifications for the reason, or report a problem to reach the team.' };
  if (count === 0) return { tone: 'is-good', title: 'Good standing', body: 'No confirmed reports. Thank you for keeping food safe.' };
  if (count < rules.pauseAt) return { tone: 'is-warning', title: `${count} ${count === 1 ? 'warning' : 'warnings'}`, body: `At ${rules.pauseAt} confirmed reports your store is paused for ${rules.pauseDays} days.` };
  return { tone: 'is-warning', title: `${count} confirmed reports`, body: `Each new confirmed report pauses your store for ${rules.pauseDays} days. At ${rules.closeAt} the account is closed.` };
}

export default function StandingPanel({ data, loading, error, onRetry }) {
  const rules = { ...REPORT_RULES, ...(data?.standing?.rules || {}) };
  const count = data?.standing?.confirmedReports || 0;
  const summary = standingSummary(data?.standing, rules);
  const reports = data?.reports || [];
  const notices = data?.aboutMyListings || [];
  return <section className="panel pw-standing" aria-labelledby="pw-standing-title">
    <div className="pw-standing-head"><div><h3 id="pw-standing-title">Account standing</h3><p className="panel-subtitle">How reports affect your store, and your messages with the SalbarKain team.</p></div></div>
    {loading ? <p className="panel-subtitle" role="status">Loading your standing…</p>
      : error ? <div className="merchant-inline-error" role="alert">{error}<button type="button" className="text-button" onClick={onRetry}>Try again</button></div>
        : <>
          <div className={`pw-standing-card ${summary.tone}`}>
            <div><strong>{summary.title}</strong><p>{summary.body}</p></div>
            <div className="pw-strike-meter" role="img" aria-label={`${count} of ${rules.closeAt} confirmed reports`}>
              {Array.from({ length: rules.closeAt }, (_, index) => <span key={index} className={`${index < count ? 'is-on' : ''} ${index + 1 === rules.pauseAt ? 'is-pause' : ''}`} />)}
              <small aria-hidden="true">{count} of {rules.closeAt}</small>
            </div>
          </div>

          {notices.length > 0 && <div className="pw-standing-block"><h4>From the SalbarKain team</h4><ul className="pw-notice-list">{notices.map(notice => <li key={notice.id}>
            <p className="pw-notice-top"><strong>{notice.itemName || 'Your listing'}</strong><small>{notice.reasonLabel}</small>{notice.status === 'confirmed' && notice.outcome ? <span className={`pw-notice-tag is-${notice.outcome}`}>Report {notice.strikeNumber} of {rules.closeAt} · {OUTCOMES[notice.outcome]}</span> : null}</p>
            {notice.messages.map((message, index) => <p key={index} className="pw-notice-message">{message.body}<small>{message.fromName} · {when(message.sentAt)}</small></p>)}
          </li>)}</ul></div>}

          <div className="pw-standing-block"><h4>Your problem reports</h4>{reports.length ? <ul className="pw-myreports">{reports.map(report => <li key={report.id}>
            <p className="pw-notice-top"><strong>{report.reasonLabel}</strong><span className={`pw-notice-tag is-${report.status}`}>{STATUS_WORDS[report.status] || report.status}</span><small>{when(report.createdAt)}</small></p>
            <p className="pw-myreport-note">{report.note}</p>
            {report.reply && <p className="pw-notice-message"><b>Answer:</b> {report.reply}<small>SalbarKain team · {when(report.reviewedAt)}</small></p>}
            {report.messages.map((message, index) => <p key={index} className="pw-notice-message">{message.body}<small>{message.fromName} · {when(message.sentAt)}</small></p>)}
          </li>)}</ul> : <p className="panel-subtitle">You haven’t reported any problems. If something in the app isn’t working, tell us with Report a problem at the top of this page.</p>}</div>

          <details className="pw-guidelines">
            <summary>Partner guidelines and report limits</summary>
            <ul>{STORE_GUIDELINES.map(line => <li key={line}>{line}</li>)}</ul>
            <ol className="pw-report-steps">{REPORT_STEPS.map(step => <li key={step.when}><strong>{step.when}</strong><span>{step.what}</span></li>)}</ol>
            <p className="form-note">{REPORT_NOTE}</p>
          </details>
        </>}
  </section>;
}
