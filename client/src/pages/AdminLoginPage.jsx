import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../utils/api.js';
import Logo from '../components/Logo.jsx';
import { InlinePlate, Plate } from '../components/EditorialKit.jsx';
import '@fontsource/instrument-serif/400.css';
import './LandingPage.css';
import './AdminTheme.css';

function SecretField({ label, value, onChange, autoComplete, help, inputMode, id }) {
  const [visible, setVisible] = useState(false);
  return <div className="ad-field">
    <label className="ad-label" htmlFor={id}>{label}</label>
    <div className="ad-input-wrap">
      <input id={id} className="ad-input" type={visible ? 'text' : 'password'} autoComplete={autoComplete} inputMode={inputMode} spellCheck="false" autoCapitalize="off" required value={value} onChange={onChange} aria-describedby={help ? `${id}-help` : undefined} />
      <button type="button" className="ad-reveal" aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} aria-pressed={visible} onClick={() => setVisible(show => !show)}>{visible ? 'Hide' : 'Show'}</button>
    </div>
    {help && <p className="ad-help" id={`${id}-help`}>{help}</p>}
  </div>;
}

// Admins sign in here, not in the regular sign-in window: email, password and
// the admin team's code, all checked by the server.
export default function AdminLoginPage({ onLogin = () => {} }) {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [adminCode, setAdminCode] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [slow, setSlow] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError(''); setSlow(false);
    // The free server sleeps when idle; say so if the first request is slow.
    const slowTimer = window.setTimeout(() => setSlow(true), 5000);
    try {
      const { data } = await api.post('/auth/admin-login', { email: email.trim(), password, adminCode: adminCode.trim() });
      onLogin(data.data);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Admin sign-in did not complete. Check your connection and try again.');
      setAdminCode('');
    } finally { window.clearTimeout(slowTimer); setSlow(false); setBusy(false); }
  }

  return <main className="ad-login">
    <header className="ad-login-top">
      <Link to="/" className="ad-login-brand" aria-label="SalbarKain home"><Logo tone="dark" title="SalbarKain" /></Link>
      <Link to="/" className="ad-text-link">Back to home</Link>
    </header>
    <div className="ad-login-body">
      <section className="ad-login-intro" aria-labelledby="ad-login-title">
        <h1 id="ad-login-title" className="ad-display"><span>Admin</span> <span>c<InlinePlate kind="rescued" letter />mmand</span> <span>center</span></h1>
        <p>Verify partners, review food-safety reports and track rescues across Iloilo. For the SalbarKain admin team only.</p>
        <Plate kind="pandesal" swoosh="amber" at="bl" eager sizes="300px" className="ad-login-plate-desk" />
      </section>
      <section className="ad-login-card" aria-labelledby="ad-card-title">
        <h2 id="ad-card-title">Sign in as admin</h2>
        <p className="ad-card-note">Use your admin email and password, then the admin code from your team lead.</p>
        <form className="ad-form" onSubmit={submit} noValidate={false}>
          <div className="ad-field">
            <label className="ad-label" htmlFor="ad-email">Admin email</label>
            <input id="ad-email" className="ad-input" type="email" autoComplete="username" inputMode="email" required value={email} onChange={event => setEmail(event.target.value)} />
          </div>
          <SecretField id="ad-password" label="Password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} />
          <SecretField id="ad-code" label="Admin code" autoComplete="off" value={adminCode} onChange={event => setAdminCode(event.target.value)} help="Codes are case-sensitive." />
          {error && <p className="ad-error" role="alert">{error}</p>}
          {slow && <p className="ad-wait" role="status">Waking up the server. The first sign-in after a quiet spell can take up to a minute.</p>}
          <button className="ad-submit" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Open the command center'}</button>
        </form>
        <p className="ad-card-foot">Not on the admin team? <Link to="/login" className="ad-text-link">Sign in as a buyer or partner</Link></p>
      </section>
      <Plate kind="ensaymada" swoosh="coral" at="tr" sizes="150px" className="ad-login-plate-mobile" />
    </div>
  </main>;
}
