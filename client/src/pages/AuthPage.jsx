import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../utils/api.js';
import { isWithinIloilo } from '../utils/iloiloMap.js';
import LocationPicker from '../components/LocationPicker.jsx';
import GoogleSignInButton from '../components/GoogleSignInButton.jsx';
import { ILOILO_LOCALITIES, mismatchedLocality } from '../utils/iloiloPlaces.js';
import { serverNow } from '../utils/serverClock.js';
import './AuthPage.css';
import PhoneInput from '../components/PhoneInput.jsx';
import { isValidLocalMobile, toInternationalMobile, toLocalMobile } from '../utils/phone.js';

function clock(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const MUNICIPALITIES = ILOILO_LOCALITIES;
const SIGN_IN_ROLES = [
  { value: 'user', title: 'Resident', subtitle: 'Rescue food near you', mark: 'R' },
  { value: 'merchant', title: 'Merchant', subtitle: 'Bakery / Eatery', mark: 'M' },
  { value: 'ngo', title: 'NGO / Shelter', subtitle: 'Accredited Relief', mark: 'N' },
  { value: 'admin', title: 'Admin', subtitle: 'SalbarKain team', mark: 'A' },
];
const REGISTER_ROLES = [
  { value: 'user', title: 'Resident', subtitle: 'Reserve food & track your impact', mark: 'R' },
  { value: 'merchant', title: 'Merchant', subtitle: 'Bakery, eatery, or grocery', mark: 'M' },
  { value: 'ngo', title: 'NGO / Shelter', subtitle: 'Accredited relief partner', mark: 'N' },
];
// Demo quick-fill shows on the local dev server only, or when
// VITE_SHOW_DEMO_LOGINS=true is set for a rehearsal build. On the live site it
// would advertise the admin email to everyone.
const SHOW_DEMO_LOGINS = import.meta.env.DEV || import.meta.env.VITE_SHOW_DEMO_LOGINS === 'true';
const DEMO_EMAILS = [
  { label: 'Admin', email: 'admin@salbarkain.ph', role: 'admin' },
  { label: 'Verified Merchant', email: 'demo.pavia@salbarkain.test', role: 'merchant' },
  { label: 'Verified NGO', email: 'demo.shelter@salbarkain.test', role: 'ngo' },
];

function PasswordField({ mode, value, onChange }) {
  const [visible, setVisible] = useState(false);
  return <label className="auth-field"><span className="auth-field-label">Password</span><div className="auth-input-wrap"><input className="auth-input auth-password-input" type={visible ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 10 : undefined} required value={value} onChange={onChange} /><button className="password-toggle auth-password-toggle" type="button" aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} onClick={() => setVisible(show => !show)}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{visible ? <><path d="M3 3l18 18"/><path d="M10.6 10.6a2 2 0 002.8 2.8"/><path d="M9.9 5.2A10.7 10.7 0 0112 5c5 0 8.5 4.6 9.5 7a11.8 11.8 0 01-3.1 4.3"/><path d="M6.2 6.2A12.1 12.1 0 012.5 12c1 2.4 4.5 7 9.5 7 1.1 0 2.1-.2 3-.6"/></> : <><path d="M2.5 12s3.5-7 9.5-7 9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z"/><circle cx="12" cy="12" r="3"/></>}</svg></button></div>{mode === 'register' && <span className="auth-help">Use at least 10 characters.</span>}</label>;
}

function RoleCard({ role, selected, onSelect }) {
  return <button type="button" className={`auth-role-card ${selected ? 'is-selected' : ''}`} aria-pressed={selected} onClick={() => onSelect(role.value)}><span className="auth-role-mark" aria-hidden="true">{role.mark}</span><span className="auth-role-copy"><strong>{role.title}</strong><small>{role.subtitle}</small></span><span className="auth-role-indicator" aria-hidden="true" /></button>;
}

export default function AuthPage({ onClose = () => {}, onLogin = () => {}, initialMode = 'login', initialRole = 'user' }) {
  const [mode, setMode] = useState(initialMode);
  const [role, setRole] = useState(initialRole);
  // Forgot password: 'request' asks for the email, 'reset' takes the emailed code.
  const [resetStep, setResetStep] = useState('request'); const [codeExpiresAt, setCodeExpiresAt] = useState(0); const [resendAt, setResendAt] = useState(0); const [slowServer, setSlowServer] = useState(false); const [tick, setTick] = useState(() => serverNow()); const [resetCode, setResetCode] = useState(''); const [newPassword, setNewPassword] = useState(''); const [notice, setNotice] = useState('');
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [name, setName] = useState(''); const [phone, setPhone] = useState('');
  const [address, setAddress] = useState(''); const [barangay, setBarangay] = useState('');
  const [municipality, setMunicipality] = useState(''); const [mismatchConfirmed, setMismatchConfirmed] = useState(false); const [storeName, setStoreName] = useState('');
  const [category, setCategory] = useState('bakery'); const [organizationName, setOrganizationName] = useState('');
  const [lat, setLat] = useState(''); const [lng, setLng] = useState(''); const [located, setLocated] = useState(null);
  const [verificationDoc, setVerificationDoc] = useState(null); const [storefrontPhoto, setStorefrontPhoto] = useState(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);

  function switchMode(nextMode) {
    setMode(nextMode);
    if (nextMode === 'register' && role === 'admin') setRole('user');
    if (nextMode === 'forgot') { setResetStep('request'); setResetCode(''); setNewPassword(''); }
    setError(''); setNotice('');
  }

  // While a code is out, tick once a second for the expiry countdown and the resend wait.
  useEffect(() => {
    if (resetStep !== 'reset') return undefined;
    const timer = setInterval(() => setTick(serverNow()), 1000);
    return () => clearInterval(timer);
  }, [resetStep]);

  async function sendResetCode() {
    setBusy(true); setError(''); setNotice(''); setSlowServer(false);
    // The free server sleeps when idle; say so if it takes a while to answer.
    const slowTimer = setTimeout(() => setSlowServer(true), 5000);
    try {
      const { data } = await api.post('/auth/forgot-password', { email: email.trim() });
      const now = serverNow();
      setCodeExpiresAt(now + (Number(data?.data?.expiresInSeconds) || 300) * 1000);
      setResendAt(now + (Number(data?.data?.resendAfterSeconds) || 60) * 1000);
      setTick(now); setResetCode('');
      setNotice(data?.message || 'If an account uses this email, a 6-digit code is on its way.');
      setResetStep('reset');
    } catch (requestError) { setError(requestError.response?.data?.message || 'The reset code could not be sent. Try again.'); }
    finally { clearTimeout(slowTimer); setSlowServer(false); setBusy(false); }
  }

  function requestResetCode(event) {
    event.preventDefault();
    sendResetCode();
  }

  async function signInWithGoogle(credential) {
    setBusy(true); setError(''); setNotice('');
    try {
      const { data } = await api.post('/auth/google', { credential });
      onLogin(data.data);
    } catch (requestError) { setError(requestError.response?.data?.message || 'Google sign-in did not complete. Try again.'); }
    finally { setBusy(false); }
  }

  async function submitNewPassword(event) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const { data } = await api.post('/auth/reset-password', { email: email.trim(), code: resetCode.trim(), newPassword });
      setMode('login'); setPassword(''); setResetCode(''); setNewPassword(''); setResetStep('request');
      setNotice(data?.message || 'Your password was reset. Sign in with your new password.');
    } catch (requestError) { setError(requestError.response?.data?.message || 'The password could not be reset. Check the code and try again.'); }
    finally { setBusy(false); }
  }
  function changePin(latitude, longitude) {
    if (latitude !== '' && longitude !== '' && !isWithinIloilo(Number(latitude), Number(longitude))) { setError('Choose a pin within Iloilo Province.'); return; }
    setLat(latitude === '' ? '' : Number(latitude).toFixed(6));
    setLng(longitude === '' ? '' : Number(longitude).toFixed(6));
    setLocated(null); setError('');
  }
  function locateMe() {
    if (!navigator.geolocation) { setError('This browser does not provide location access. Tap the map to choose a pin.'); return; }
    navigator.geolocation.getCurrentPosition(position => {
      const point = { lat: position.coords.latitude, lng: position.coords.longitude };
      if (!isWithinIloilo(point.lat, point.lng)) { setError('Your current location is outside Iloilo Province. Choose a pin within Iloilo instead.'); return; }
      setLat(point.lat.toFixed(6)); setLng(point.lng.toFixed(6)); setLocated(point); setError('');
    }, () => setError('Location permission was unavailable. Tap the map to choose a pin.'), { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  }
  const locationMismatch = mode === 'register' && municipality ? mismatchedLocality(`${barangay} ${address}`, municipality) : null;
  function fillDemo(address, demoRole) { setEmail(address); setPassword(''); setRole(demoRole); setError(''); }
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    const registration = mode === 'register';
    let body = { email, password };
    if (registration && role === 'user') {
      const localPhone = toLocalMobile(phone);
      if (localPhone && !isValidLocalMobile(localPhone)) { setError('Enter all 10 digits of your mobile number after +63 (starting with 9), or leave it blank.'); setBusy(false); return; }
      body = { name: name.trim(), email: email.trim(), password, phone: toInternationalMobile(localPhone) };
    } else if (registration) {
      if (!lat || !lng || !isWithinIloilo(Number(lat), Number(lng))) { setError('Choose your location on the map within Iloilo Province.'); setBusy(false); return; }
      if (!municipality) { setError('Choose your municipality or city.'); setBusy(false); return; }
      if (locationMismatch && !mismatchConfirmed) { setError(`Your barangay or address mentions ${locationMismatch}, but you chose ${municipality}. Pick the correct municipality, or confirm it below.`); setBusy(false); return; }
      if (!verificationDoc) { setError('Upload a permit or organization verification document to apply.'); setBusy(false); return; }
      body = new FormData();
      Object.entries({ role, name, email, password, phone, address, barangay, municipality, location: JSON.stringify({ type: 'Point', coordinates: [Number(lng), Number(lat)] }), ...(role === 'merchant' ? { storeName, category } : { organizationName }) }).forEach(([key, value]) => body.append(key, value));
      body.append('verificationDoc', verificationDoc);
      if (storefrontPhoto) body.append('storefrontPhoto', storefrontPhoto);
    }
    try {
      const endpoint = !registration ? '/auth/login' : role === 'user' ? '/auth/register-user' : '/auth/register';
      const { data } = await api.post(endpoint, body, registration && role !== 'user' ? { headers: { 'Content-Type': 'multipart/form-data' } } : undefined);
      if (!registration && data?.data?.user?.role !== role) {
        const actualRole = { admin: 'Admin', ngo: 'NGO / Shelter', merchant: 'Merchant', user: 'Resident' }[data?.data?.user?.role] || 'another account type';
        setError(`This account is registered as ${actualRole}. Select that role and sign in again.`);
        return;
      }
      onLogin(data.data);
    } catch (requestError) { setError(requestError.response?.data?.message || 'Unable to sign in. Check your details and try again.'); }
    finally { setBusy(false); }
  }

  return <div className="overlay auth-overlay" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose()}>
    <section className="auth-portal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
      <aside className="auth-showcase">
        <div className="auth-glow auth-glow-one" aria-hidden="true" /><div className="auth-glow auth-glow-two" aria-hidden="true" />
        <div className="auth-showcase-top"><span className="auth-network-mark" aria-hidden="true">S.</span><span className="auth-network-label">Iloilo Civic Food Rescue Network</span></div>
        <div className="auth-showcase-content"><p className="auth-showcase-kicker">A verified local network</p><h2>Turning Iloilo’s daily closing surplus into verified community meals.</h2>
          <div className="auth-trust-list">
            <article className="auth-trust-item"><span className="auth-trust-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M12 3l7 3v5c0 4.5-2.8 8-7 10-4.2-2-7-5.5-7-10V6l7-3z"/><path d="M8.5 12l2.2 2.2 4.8-5"/></svg></span><span><strong>KYB &amp; Permit Verified</strong><small>Protecting local diners and partner storefronts.</small></span></article>
            <article className="auth-trust-item"><span className="auth-trust-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="4" y="4" width="6" height="6"/><rect x="14" y="4" width="6" height="6"/><rect x="4" y="14" width="6" height="6"/><path d="M14 14h2v2h-2zm4 0h2v2h-2zm-4 4h2v2h-2zm4 2h2"/></svg></span><span><strong>3-Second Smart Restock</strong><small>Built for busy bakers and carinderia kitchens.</small></span></article>
            <article className="auth-trust-item"><span className="auth-trust-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M20.5 3.5C12 3.7 6.3 6 5 11c-.8 3.1 1.2 5.8 4.3 5.4 5.1-.7 8-6.5 11.2-12.9z"/><path d="M3 21c2.5-5.6 6.2-8.8 11.4-11.4"/></svg></span><span><strong>Impact tracking</strong><small>Automatic food rescued and CO₂e estimates for every verified pickup.</small></span></article>
          </div>
        </div>
        <p className="auth-showcase-footnote">A free resident account lets you see tonight’s food near you, reserve it, and keep your pickups and impact in one place on any device.</p>
      </aside>

      <div className="auth-workspace">
        <Link className="auth-back-link" to="/" onClick={onClose}><span aria-hidden="true">←</span> Back to home</Link>
        <button className="auth-close-button" type="button" onClick={onClose} aria-label="Close sign in">×</button>
        <header className="auth-workspace-header"><p className="auth-eyebrow">{mode === 'forgot' ? 'Account recovery' : role === 'user' ? 'Resident account' : 'Partner portal'}</p><h1 id="auth-title">{mode === 'forgot' ? 'Reset your password' : mode === 'login' ? 'Welcome back' : role === 'user' ? 'Create your resident account' : 'Join the SalbarKain Network'}</h1><p>{mode === 'forgot' ? 'We’ll email a 6-digit code to the address on your account.' : mode === 'login' ? 'Sign in with your email and password.' : role === 'user' ? 'Keep your reservations, ratings, and food-rescue impact in one account.' : 'Register your local organization to help rescue Iloilo surplus.'}</p></header>
        <div className="auth-mode-switch" role="tablist" aria-label="Authentication mode"><button type="button" role="tab" aria-selected={mode === 'login' || mode === 'forgot'} className={mode === 'login' || mode === 'forgot' ? 'is-active' : ''} onClick={() => switchMode('login')}>Sign in</button><button type="button" role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'is-active' : ''} onClick={() => switchMode('register')}>Register</button></div>

        {mode === 'login' ? <>
          <div className="auth-role-grid" role="group" aria-label="Choose your account type">{SIGN_IN_ROLES.map(item => <RoleCard key={item.value} role={item} selected={role === item.value} onSelect={value => { setRole(value); setError(''); }} />)}</div>
          {role === 'admin' && <div className="auth-civic-notice"><span aria-hidden="true">!</span><p>Restricted to the SalbarKain admin team.</p></div>}
          <form className="auth-form" onSubmit={submit}>
            <label className="auth-field"><span className="auth-field-label">Email address</span><input className="auth-input" type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" /></label>
            <PasswordField mode={mode} value={password} onChange={event => setPassword(event.target.value)} />
            <button type="button" className="auth-forgot-link is-under-field" onClick={() => switchMode('forgot')}>Forgot password?</button>
            {notice && <p className="auth-success-note" role="status">{notice}</p>}
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : role === 'user' ? 'Sign in' : 'Sign in to your workspace'}<span aria-hidden="true">→</span></button>
            {role === 'user' && <GoogleSignInButton text="signin_with" onCredential={signInWithGoogle} disabled={busy} />}
            {SHOW_DEMO_LOGINS && <div className="auth-demo-bar"><div><strong>Hackathon Demo Quick-Fill</strong><small>Fills the account email and role; enter the stage password privately.</small></div><div className="auth-demo-buttons">{DEMO_EMAILS.map(demo => <button type="button" key={demo.email} onClick={() => fillDemo(demo.email, demo.role)}>{demo.label}</button>)}</div></div>}
          </form>
        </> : mode === 'forgot' ? (resetStep === 'request'
          ? <form className="auth-form" onSubmit={requestResetCode}>
            <label className="auth-field"><span className="auth-field-label">Email address</span><input className="auth-input" type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            {slowServer && <p className="auth-wait-note" role="status">Waking up the server. The first request after a quiet spell can take up to a minute.</p>}
            <button className="auth-submit" type="submit" disabled={busy || !email.trim()}>{busy ? 'Sending code…' : 'Email me a reset code'}<span aria-hidden="true">→</span></button>
            <button type="button" className="auth-forgot-link is-centered" onClick={() => switchMode('login')}>Back to sign in</button>
          </form>
          : <form className="auth-form" onSubmit={submitNewPassword}>
            {notice && <p className="auth-success-note" role="status">{notice}</p>}
            {codeExpiresAt > 0 && (codeExpiresAt > tick
              ? <p className="auth-code-timer">Code expires in <strong>{clock(codeExpiresAt - tick)}</strong>. Check your Spam folder if it hasn’t arrived.</p>
              : <p className="auth-code-timer is-expired" role="alert">This code has expired. Send a new code to continue.</p>)}
            <label className="auth-field"><span className="auth-field-label">6-digit code</span><input className="auth-input auth-code-input" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength="6" required value={resetCode} onChange={event => setResetCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••••••" /></label>
            <label className="auth-field"><span className="auth-field-label">New password</span><input className="auth-input" type="password" autoComplete="new-password" minLength="10" maxLength="72" required value={newPassword} onChange={event => setNewPassword(event.target.value)} placeholder="At least 10 characters" /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="auth-submit" type="submit" disabled={busy || resetCode.length !== 6 || newPassword.length < 10 || (codeExpiresAt > 0 && codeExpiresAt <= tick)}>{busy ? 'Saving…' : 'Set new password'}<span aria-hidden="true">→</span></button>
            <div className="auth-forgot-row"><button type="button" className="auth-forgot-link" disabled={busy || resendAt > tick} onClick={sendResetCode}>{resendAt > tick ? `Send a new code in ${clock(resendAt - tick)}` : busy ? 'Sending…' : 'Send a new code'}</button><button type="button" className="auth-forgot-link" onClick={() => switchMode('login')}>Back to sign in</button></div>
          </form>)
        : <form className="auth-form auth-register-form" onSubmit={submit}>
          <div className="auth-register-selector" role="group" aria-label="Choose account type">{REGISTER_ROLES.map(item => <RoleCard key={item.value} role={item} selected={role === item.value} onSelect={value => { setRole(value); setError(''); }} />)}</div>
          {role === 'user' ? <section className="auth-form-group"><div className="auth-form-group-heading"><span>01</span><div><h2>Your details</h2><p>No address or documents needed. Your mobile number fills in your pickup reservations.</p></div></div>
            <label className="auth-field"><span className="auth-field-label">Full name</span><input className="auth-input" autoComplete="name" required minLength="2" maxLength="100" value={name} onChange={event => setName(event.target.value)} /></label>
            <label className="auth-field"><span className="auth-field-label">Email address</span><input className="auth-input" type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" /></label>
            <label className="auth-field"><span className="auth-field-label">Mobile number <span className="auth-optional">Optional</span></span><PhoneInput variant="auth" value={phone} onChange={setPhone} /></label>
            <PasswordField mode={mode} value={password} onChange={event => setPassword(event.target.value)} />
            <p className="auth-review-note">Forgot it later? You can reset it any time with a code sent to this email.</p>
          </section> : <>
          <section className="auth-form-group"><div className="auth-form-group-heading"><span>01</span><div><h2>Partner details</h2><p>Your organization contact and storefront information.</p></div></div>
            <label className="auth-field"><span className="auth-field-label">Contact name</span><input className="auth-input" autoComplete="name" required value={name} onChange={event => setName(event.target.value)} /></label>
            {role === 'merchant' ? <><label className="auth-field"><span className="auth-field-label">Store name</span><input className="auth-input" required value={storeName} onChange={event => setStoreName(event.target.value)} /></label><label className="auth-field"><span className="auth-field-label">Business category</span><select className="auth-input" value={category} onChange={event => setCategory(event.target.value)}><option value="bakery">Bakery</option><option value="eatery">Eatery / carinderia</option><option value="grocery">Grocery</option><option value="other">Other</option></select></label></> : <label className="auth-field"><span className="auth-field-label">Organization name</span><input className="auth-input" required value={organizationName} onChange={event => setOrganizationName(event.target.value)} /></label>}
            <label className="auth-field"><span className="auth-field-label">Email address</span><input className="auth-input" type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} /></label><label className="auth-field"><span className="auth-field-label">Mobile number</span><input className="auth-input" type="tel" autoComplete="tel" value={phone} onChange={event => setPhone(event.target.value)} /></label><PasswordField mode={mode} value={password} onChange={event => setPassword(event.target.value)} />
          </section>
          <section className="auth-form-group"><div className="auth-form-group-heading"><span>02</span><div><h2>Iloilo location</h2><p>Set the partner address and choose its map pin.</p></div></div>
            <div className="auth-address-row"><label className="auth-field"><span className="auth-field-label">Province</span><input className="auth-input" value="Iloilo" readOnly /></label><label className="auth-field"><span className="auth-field-label">Municipality / City</span><select className="auth-input" required value={municipality} onChange={event => { setMunicipality(event.target.value); setMismatchConfirmed(false); }}><option value="" disabled>Choose municipality / city</option>{MUNICIPALITIES.map(place => <option value={place} key={place}>{place}</option>)}</select></label></div>
            <label className="auth-field"><span className="auth-field-label">Barangay</span><input className="auth-input" required minLength="2" maxLength="100" value={barangay} onChange={event => { setBarangay(event.target.value); setMismatchConfirmed(false); }} placeholder="Barangay name only, e.g. Igtuble" /></label><label className="auth-field"><span className="auth-field-label">Street address</span><input className="auth-input" required minLength="5" maxLength="300" value={address} onChange={event => setAddress(event.target.value)} /></label>
            {locationMismatch && <div className="auth-civic-notice" role="alert"><span aria-hidden="true">!</span><p>Your barangay or address mentions <strong>{locationMismatch}</strong>, but the municipality is set to <strong>{municipality}</strong>. Change the municipality above if needed.<label className="auth-mismatch-confirm"><input type="checkbox" checked={mismatchConfirmed} onChange={event => setMismatchConfirmed(event.target.checked)} /> Yes, {municipality} is correct</label></p></div>}
            <div className="auth-pin-heading"><span>Store / shelter map pin</span><button className="auth-locate-button" type="button" onClick={locateMe}>Use my location</button></div><LocationPicker lat={lat} lng={lng} onChange={changePin} located={located} />
            <div className="auth-address-row"><label className="auth-field"><span className="auth-field-label">Latitude</span><input className="auth-input" type="number" step="any" min="10.4" max="11.6" required value={lat} onChange={event => changePin(event.target.value, lng)} /></label><label className="auth-field"><span className="auth-field-label">Longitude</span><input className="auth-input" type="number" step="any" min="122.05" max="123.35" required value={lng} onChange={event => changePin(lat, event.target.value)} /></label></div>
          </section>
          <section className="auth-form-group"><div className="auth-form-group-heading"><span>03</span><div><h2>Verification documents</h2><p>Submit a permit so the Iloilo admin team can review your application.</p></div></div>
            <label className="auth-field"><span className="auth-field-label">Permit / verification document</span><span className="auth-help">Mayor’s Permit, Barangay Business Clearance, or Sanitary Permit · PDF or photo, up to 8 MB.</span><input className="auth-file-input" type="file" accept="application/pdf,image/*" required onChange={event => setVerificationDoc(event.target.files?.[0] || null)} /></label>
            <label className="auth-field"><span className="auth-field-label">Storefront photo <span className="auth-optional">Optional</span></span><input className="auth-file-input" type="file" accept="image/*" onChange={event => setStorefrontPhoto(event.target.files?.[0] || null)} /></label><p className="auth-review-note">Your account will remain pending until your documents are reviewed.</p>
          </section></>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="auth-submit" type="submit" disabled={busy}>{busy ? (role === 'user' ? 'Creating account…' : 'Submitting application…') : role === 'user' ? 'Create resident account' : 'Submit verification application'}<span aria-hidden="true">→</span></button>
          {role === 'user' && <GoogleSignInButton text="signup_with" onCredential={signInWithGoogle} disabled={busy} />}
        </form>}
        <p className="auth-workspace-footnote">Secure sign-in · Your password is never stored in readable form.</p>
      </div>
    </section>
  </div>;
}
