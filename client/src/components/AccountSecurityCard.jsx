import { useState } from 'react';
import { api } from '../utils/api.js';
import PasswordChecklist from './PasswordChecklist.jsx';
import { PASSWORD_MIN, isStrongPassword } from '../utils/passwordPolicy.js';


// Merchants, NGOs and admins change their password with a one-time code sent
// to their registered email. Residents change theirs on the profile page.
export default function AccountSecurityCard({ email, onSessionUpdate }) {
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function sendCode() {
    setSending(true); setError(''); setNotice('');
    try {
      const { data } = await api.post('/auth/request-password-code');
      setCodeSent(true);
      setNotice(data?.message || 'A verification code was sent to your registered email.');
    } catch (err) { setError(err.response?.data?.message || 'Could not send the verification code. Please try again.'); }
    finally { setSending(false); }
  }

  async function updatePassword(event) {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    try {
      const { data } = await api.patch('/auth/confirm-password-change', { code: code.trim(), newPassword });
      // A password change signs out older sessions. Hand the fresh token to the
      // app's session, or the next screen update would put the old one back.
      const freshToken = data?.data?.token;
      if (freshToken) onSessionUpdate?.({ token: freshToken });
      setNotice('Password updated. Other devices signed in to this account have been signed out.');
      setCode(''); setNewPassword(''); setCodeSent(false);
    } catch (err) { setError(err.response?.data?.message || 'Password could not be updated. Request a new code and try again.'); }
    finally { setSaving(false); }
  }

  return <section className="panel account-security-card" aria-labelledby="account-security-title">
    <div><p className="eyebrow">Account protection</p><h3 id="account-security-title">Account Security &amp; Password</h3><p className="panel-subtitle">Change your password after confirming a one-time code sent to your registered email.</p></div>
    <div className="security-email-row"><span><small>Registered email</small><strong>{email || 'Email unavailable'}</strong></span><button type="button" className="secondary-button" onClick={sendCode} disabled={sending || !email}>{sending ? 'Sending…' : codeSent ? 'Send another code' : 'Send Verification Code'}</button></div>
    {codeSent && <form className="form-stack security-password-form" onSubmit={updatePassword}>
      <label className="field-label">6-Digit Email Verification Code<input className="field-input security-code-input" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength="6" required value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" /></label>
      <label className="field-label">New Password<input className="field-input" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} maxLength="72" required value={newPassword} onChange={event => setNewPassword(event.target.value)} placeholder="New password" /><PasswordChecklist value={newPassword} /></label>
      <button type="submit" className="primary-button" disabled={saving || code.length !== 6 || !isStrongPassword(newPassword)}>{saving ? 'Updating…' : 'Confirm & Update Password'}</button>
    </form>}
    {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="verified-badge" role="status">{notice}</p>}
  </section>;
}
