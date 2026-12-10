import { useState } from 'react';

function readFlag(key) { try { return localStorage.getItem(key) === '1'; } catch { return false; } }
function writeFlag(key) { try { localStorage.setItem(key, '1'); } catch { /* private mode: fine */ } }
export function markLogSeen(adminId) { writeFlag(`salbarkain:admin-log-seen:${adminId}`); }

// First-time checklist on the Needs review tab. Each step ticks itself off from real
// data; the admin can hide the list once they've read it.
export default function AdminChecklist({ session = {}, setup = {}, pendingCount = 0, flaggedCount = 0, onGo = () => {} }) {
  const hiddenKey = `salbarkain:admin-checklist-hidden:${session.id}`;
  const [hidden, setHidden] = useState(() => readFlag(hiddenKey));
  const steps = [
    { key: 'team', done: (setup.activeAdmins || 0) + (setup.pendingAdmins || 0) > 1, title: 'Give each teammate their own admin account', body: 'Shared logins hide who did what. Add teammates by email; they set their own password.', action: ['team', 'Open admin team'] },
    { key: 'code', done: Boolean(setup.adminCodeCustomized), title: 'Change the admin code', body: 'The default code is in the app’s source code. Set ADMIN_ACCESS_CODE in Render → Environment, then tell your team.' },
    { key: 'partners', done: pendingCount === 0, title: 'Review partners waiting for approval', body: pendingCount ? `${pendingCount} ${pendingCount === 1 ? 'store or NGO is' : 'stores or NGOs are'} waiting, shown in Needs review.` : 'No one is waiting right now.' },
    { key: 'safety', done: flaggedCount === 0, title: 'Review open reports', body: flaggedCount ? `${flaggedCount} ${flaggedCount === 1 ? 'report is' : 'reports are'} waiting. Only reports you confirm count against a store.` : 'No open reports right now.', action: ['reports', 'Open reports'] },
    { key: 'alerts', done: Boolean(setup.phoneAlertsConfigured), title: 'Turn on phone alerts', body: 'Run “npm run vapid --workspace server” once and add the two keys to Render, so buyers get new-food and order alerts on their phones.' },
    { key: 'log', done: readFlag(`salbarkain:admin-log-seen:${session.id}`), title: 'Look through the activity log', body: 'Every decision is recorded with the admin’s name. Check it after busy days.', action: ['activity', 'Open activity log'] },
  ];
  const remaining = steps.filter(step => !step.done).length;
  if (hidden || remaining === 0) return null;
  return <section className="panel ad-checklist" aria-labelledby="ad-checklist-title">
    <div className="ad-panel-head">
      <div><h2 id="ad-checklist-title">Getting started</h2><p className="panel-subtitle">{steps.length - remaining} of {steps.length} done</p></div>
      <button type="button" className="text-button" onClick={() => { writeFlag(hiddenKey); setHidden(true); }}>Hide checklist</button>
    </div>
    <ol className="ad-checklist-list">{steps.map(step => <li key={step.key} className={step.done ? 'is-done' : ''}>
      <span className="ad-check" aria-hidden="true">{step.done ? '✓' : ''}</span>
      <div><strong>{step.title}</strong><span className="sr-only">{step.done ? ' (done)' : ' (to do)'}</span><p>{step.body}</p></div>
      {step.action && !step.done && <button type="button" className="secondary-button compact" onClick={() => onGo(step.action[0])}>{step.action[1]}</button>}
    </li>)}</ol>
  </section>;
}
