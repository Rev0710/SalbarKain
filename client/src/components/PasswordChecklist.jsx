import { PASSWORD_RULES } from '../utils/passwordPolicy.js';
import './PasswordChecklist.css';

// Live checklist under a new-password field: each rule turns green when met.
export default function PasswordChecklist({ value = '', id }) {
  const text = typeof value === 'string' ? value : '';
  const met = PASSWORD_RULES.filter(rule => rule.test(text)).length;
  return <div className="pw-check" id={id}>
    <div className="pw-check-meter" aria-hidden="true">{PASSWORD_RULES.map((rule, index) => <span key={rule.key} className={index < met ? `is-on is-${met === PASSWORD_RULES.length ? 'strong' : met >= 3 ? 'ok' : 'weak'}` : ''} />)}</div>
    <ul aria-label="Password requirements">
      {PASSWORD_RULES.map(rule => {
        const ok = rule.test(text);
        return <li key={rule.key} className={ok ? 'is-met' : ''}>
          <span className="pw-check-icon" aria-hidden="true">{ok
            ? <svg viewBox="0 0 16 16" width="12" height="12"><path d="M3.5 8.4 6.6 11.4 12.5 5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            : <svg viewBox="0 0 16 16" width="12" height="12"><circle cx="8" cy="8" r="2.5" fill="currentColor" /></svg>}</span>
          {rule.label}<span className="sr-only-pw">{ok ? ' (done)' : ' (needed)'}</span>
        </li>;
      })}
    </ul>
  </div>;
}
