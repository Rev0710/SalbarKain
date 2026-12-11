import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../utils/api.js';
import { AdminAuthLayout, SecretField, useSlowNotice } from './AdminLoginPage.jsx';
import PasswordChecklist from '../components/PasswordChecklist.jsx';
import { PASSWORD_HINT, PASSWORD_MIN, isStrongPassword } from '../utils/passwordPolicy.js';


// A new admin opens the link a teammate sent and sets their own password.
// The admin code is asked for too, so a forwarded link alone is not enough.
export default function AdminActivatePage({ onLogin = () => {} }) {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [invite, setInvite] = useState(null); const [inviteError, setInviteError] = useState('');
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState(''); const [adminCode, setAdminCode] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [slow, track] = useSlowNotice();

  useEffect(() => {
    let alive = true;
    if (!/^[a-f\d]{64}$/i.test(token)) { setInviteError('This link is incomplete. Open it again from your email or message, or ask an admin on your team for a new one.'); return undefined; }
    api.get(`/auth/admin-invite/${token}`)
      .then(({ data }) => { if (alive) setInvite(data.data); })
      .catch(requestError => { if (alive) setInviteError(requestError.response?.data?.message || 'This link could not be checked. Check your connection and try again.'); });
    return () => { alive = false; };
  }, [token]);

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (!isStrongPassword(password)) { setError(PASSWORD_HINT); return; }
    if (password !== confirm) { setError('The two passwords don’t match.'); return; }
    setBusy(true);
    try {
      const { data } = await track(api.post('/auth/admin-activate', { token, password, adminCode: adminCode.trim() }));
      onLogin(data.data);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Your account could not be set up. Check your connection and try again.');
      setAdminCode('');
    } finally { setBusy(false); }
  }

  if (inviteError) {
    return <AdminAuthLayout cardTitle="Link not working" cardNote={inviteError} footer={<>Already set up? <Link to="/admin/login" className="ad-text-link">Sign in as admin</Link></>} />;
  }
  if (!invite) {
    return <AdminAuthLayout cardTitle="Set up your admin account" cardNote="Checking your link…" />;
  }
  return <AdminAuthLayout cardTitle="Set up your admin account"
    cardNote={`${invite.invitedBy ? `${invite.invitedBy} added you` : 'You were added'} to the SalbarKain admin team. Choose your own password; you’ll use it with the admin code each time you sign in.`}
    footer={<>Already set up? <Link to="/admin/login" className="ad-text-link">Sign in as admin</Link></>}>
    <form className="ad-form" onSubmit={submit}>
      <div className="ad-field">
        <span className="ad-label">Name</span>
        <p className="ad-readonly">{invite.name}</p>
      </div>
      <div className="ad-field">
        <span className="ad-label">Admin email</span>
        <p className="ad-readonly">{invite.email}</p>
      </div>
      <input type="email" autoComplete="username" value={invite.email} readOnly hidden />
      <SecretField id="ad-new-password" label="New password" autoComplete="new-password" minLength={PASSWORD_MIN} placeholder="Enter password" value={password} onChange={event => setPassword(event.target.value)} />
      <PasswordChecklist value={password} />
      <SecretField id="ad-confirm-password" label="Confirm password" autoComplete="new-password" placeholder="Enter password again" value={confirm} onChange={event => setConfirm(event.target.value)} />
      <SecretField id="ad-activate-code" label="Admin code" autoComplete="off" placeholder="Enter admin code" help="Ask your team lead. Codes are case-sensitive." value={adminCode} onChange={event => setAdminCode(event.target.value)} />
      {error && <p className="ad-error" role="alert">{error}</p>}
      {slow && <p className="ad-wait" role="status">Waking up the server. This can take up to a minute after a quiet spell.</p>}
      <button className="ad-submit" type="submit" disabled={busy}>{busy ? 'Setting up…' : 'Set password and open the dashboard'}</button>
    </form>
  </AdminAuthLayout>;
}
