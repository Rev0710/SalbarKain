import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../utils/api.js';
import Logo from '../components/Logo.jsx';
import { InlinePlate, Plate } from '../components/EditorialKit.jsx';
import '@fontsource/instrument-serif/400.css';
import './LandingPage.css';
import './AdminTheme.css';

export function SecretField({ label, value, onChange, autoComplete, help, inputMode, id, placeholder, minLength }) {
  const [visible, setVisible] = useState(false);
  return <div className="ad-field">
    <label className="ad-label" htmlFor={id}>{label}</label>
    <div className="ad-input-wrap">
      <input id={id} className="ad-input" type={visible ? 'text' : 'password'} autoComplete={autoComplete} inputMode={inputMode} spellCheck="false" autoCapitalize="off" required minLength={minLength} placeholder={placeholder} value={value} onChange={onChange} aria-describedby={help ? `${id}-help` : undefined} />
      <button type="button" className="ad-reveal" aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} aria-pressed={visible} onClick={() => setVisible(show => !show)}>{visible ? 'Hide' : 'Show'}</button>
    </div>
    {help && <p className="ad-help" id={`${id}-help`}>{help}</p>}
  </div>;
}

// The admin side's sign-in look: green page, serif heading, a plate under the
// intro and the form on a cream card. Used by sign-in and account setup.
export function AdminAuthLayout({ cardTitle, cardNote, children, footer }) {
  return <main className="ad-login">
    <header className="ad-login-top">
      <Link to="/" className="ad-login-brand" aria-label="SalbarKain home"><Logo tone="dark" title="SalbarKain" /></Link>
      <Link to="/" className="ad-text-link">Back to home</Link>
    </header>
    <div className="ad-login-body">
      <section className="ad-login-intro" aria-labelledby="ad-login-title">
        <h1 id="ad-login-title" className="ad-display ad-login-name" aria-label="SalbarKain"><span>Salbar</span><span>Kain<InlinePlate kind="rescued" /></span></h1>
        <p>Verify partners, review food-safety reports and track rescues across Iloilo. For the SalbarKain admin team only.</p>
        <Plate kind="pandesal" swoosh="amber" at="bl" eager sizes="300px" className="ad-login-plate-desk" />
      </section>
      <section className="ad-login-card" aria-labelledby="ad-card-title">
        <h2 id="ad-card-title">{cardTitle}</h2>
        <p className="ad-card-note">{cardNote}</p>
        {children}
        {footer && <p className="ad-card-foot">{footer}</p>}
      </section>
      <Plate kind="ensaymada" swoosh="coral" at="tr" sizes="150px" className="ad-login-plate-mobile" />
    </div>
  </main>;
}

// The free server sleeps when idle; say so if a request is slow.
export function useSlowNotice() {
  const [slow, setSlow] = useState(false);
  async function track(promise) {
    const timer = window.setTimeout(() => setSlow(true), 5000);
    try { return await promise; } finally { window.clearTimeout(timer); setSlow(false); }
  }
  return [slow, track];
}

// Admins sign in here, not in the regular sign-in window: email, password and
// the admin team's code, all checked by the server.
export default function AdminLoginPage({ onLogin = () => {} }) {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [adminCode, setAdminCode] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [slow, track] = useSlowNotice();

  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const { data } = await track(api.post('/auth/admin-login', { email: email.trim(), password, adminCode: adminCode.trim() }));
      onLogin(data.data);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Admin sign-in did not complete. Check your connection and try again.');
      setAdminCode('');
    } finally { setBusy(false); }
  }

  return <AdminAuthLayout cardTitle="Sign in as admin" cardNote="Use your own admin email and password, then the admin code from your team lead."
    footer={<>Not on the admin team? <Link to="/login" className="ad-text-link">Sign in as a buyer or partner</Link></>}>
    <form className="ad-form" onSubmit={submit}>
      <div className="ad-field">
        <label className="ad-label" htmlFor="ad-email">Admin email</label>
        <input id="ad-email" className="ad-input" type="email" autoComplete="username" inputMode="email" required placeholder="admin@gmail.com" value={email} onChange={event => setEmail(event.target.value)} />
      </div>
      <SecretField id="ad-password" label="Password" autoComplete="current-password" placeholder="Enter password" value={password} onChange={event => setPassword(event.target.value)} />
      <SecretField id="ad-code" label="Admin code" autoComplete="off" placeholder="Enter admin code" value={adminCode} onChange={event => setAdminCode(event.target.value)} help="Codes are case-sensitive." />
      {error && <p className="ad-error" role="alert">{error}</p>}
      {slow && <p className="ad-wait" role="status">Waking up the server. The first sign-in after a quiet spell can take up to a minute.</p>}
      <button className="ad-submit" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Open the admin dashboard'}</button>
    </form>
  </AdminAuthLayout>;
}
