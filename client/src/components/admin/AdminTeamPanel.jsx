import { useCallback, useEffect, useState } from 'react';
import { api } from '../../utils/api.js';
import ConfirmModal from '../ConfirmModal.jsx';
import { copyText, when } from './adminFormat.js';

const STATUS = { verified: 'Active', pending: 'Invited', suspended: 'Access removed' };

// One account per admin: add teammates, resend their setup link, remove or
// restore access. Every change here lands in the activity log.
export default function AdminTeamPanel({ onNotice = () => {}, refreshKey = 0, session = {}, onSessionUpdate }) {
  const [team, setTeam] = useState([]); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [adding, setAdding] = useState(false); const [formError, setFormError] = useState('');
  const [link, setLink] = useState(null); // { name, email, url, emailSent }
  const [confirm, setConfirm] = useState(null); const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false);

  const [renaming, setRenaming] = useState(false); const [newName, setNewName] = useState(''); const [renameBusy, setRenameBusy] = useState(false); const [renameError, setRenameError] = useState('');

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/admin/team');
      const rows = Array.isArray(data?.data?.team) ? data.data.team : [];
      setTeam(rows);
      setError('');
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'The admin team could not load.');
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);
  // Keep the header's "Signed in as" in step with the name on the account.
  const you = team.find(member => member.isYou);
  useEffect(() => { if (you?.name && session.name !== you.name) onSessionUpdate?.({ name: you.name }); }, [you?.name, session.name, onSessionUpdate]);

  async function saveName(event) {
    event.preventDefault();
    setRenameError(''); setRenameBusy(true);
    try {
      const { data } = await api.patch('/admin/team/me', { name: newName.trim() });
      setTeam(current => current.map(member => member.isYou ? { ...member, name: data.data.name } : member));
      setRenaming(false);
      onNotice('Your name is updated everywhere, including past activity.');
    } catch (requestError) {
      setRenameError(requestError.response?.data?.message || 'Your name could not be saved. Try again.');
    } finally { setRenameBusy(false); }
  }

  async function addTeammate(event) {
    event.preventDefault();
    setFormError(''); setAdding(true);
    try {
      const { data } = await api.post('/admin/team', { name: name.trim(), email: email.trim() });
      setLink({ name: data.data.member.name, email: data.data.member.email, url: data.data.inviteUrl, emailSent: data.data.emailSent });
      setName(''); setEmail('');
      onNotice(data.data.emailSent ? `Setup link emailed to ${data.data.member.email}.` : `${data.data.member.name} was added. Copy the setup link and send it to them.`);
      await load();
    } catch (requestError) {
      setFormError(requestError.response?.data?.message || 'The teammate could not be added. Try again.');
    } finally { setAdding(false); }
  }

  async function newLink(member) {
    try {
      const { data } = await api.post(`/admin/team/${member.id}/invite-link`);
      setLink({ name: member.name, email: member.email, url: data.data.inviteUrl, emailSent: data.data.emailSent });
      onNotice(data.data.emailSent ? `A new setup link was emailed to ${member.email}.` : 'A new setup link is ready to copy.');
      await load();
    } catch (requestError) {
      onNotice(requestError.response?.data?.message || 'A new link could not be made.');
    }
  }

  function askAccess(member, status) {
    setReason('');
    setConfirm(status === 'suspended'
      ? { member, status, title: member.status === 'pending' ? `Cancel ${member.name}’s invitation?` : `Remove ${member.name}’s admin access?`, message: member.status === 'pending' ? 'Their setup link stops working. You can restore them later, which sends a fresh link.' : 'They are signed out everywhere straight away and can’t sign in as admin. You can restore access later.', label: member.status === 'pending' ? 'Cancel invitation' : 'Remove access', variant: 'danger' }
      : { member, status, title: `Restore ${member.name}’s admin access?`, message: 'If they never set a password, they get a fresh setup link instead.', label: 'Restore access', variant: 'primary' });
  }

  async function changeAccess() {
    if (!confirm) return;
    setBusy(true);
    try {
      const { data } = await api.patch(`/admin/team/${confirm.member.id}`, { status: confirm.status, reason: reason.trim() });
      if (data.data.inviteUrl) setLink({ name: confirm.member.name, email: confirm.member.email, url: data.data.inviteUrl, emailSent: false });
      onNotice(confirm.status === 'suspended' ? `${confirm.member.name} no longer has admin access.` : `${confirm.member.name}’s access is restored.`);
      setConfirm(null);
      await load();
    } catch (requestError) {
      onNotice(requestError.response?.data?.message || 'Access could not be changed.');
    } finally { setBusy(false); }
  }

  async function copyLink() {
    onNotice(await copyText(link.url) ? 'Setup link copied.' : 'Copy the link by selecting it.');
  }

  const active = team.filter(member => member.status === 'verified').length;

  return <section className="panel ad-team" aria-labelledby="ad-team-title">
    <div className="ad-panel-head">
      <div><h2 id="ad-team-title">Admin team</h2><p className="panel-subtitle">Each admin signs in with their own account, so every decision in the activity log names one person.</p></div>
      <span className="admin-count">{active} active</span>
    </div>

    <form className="ad-team-form" onSubmit={addTeammate} aria-labelledby="ad-team-add">
      <h3 id="ad-team-add">Add a teammate</h3>
      <div className="ad-team-fields">
        <label className="field-label">Full name<input className="field-input" required minLength={2} maxLength={100} autoComplete="off" placeholder="Juan Dela Cruz" value={name} onChange={event => setName(event.target.value)} /></label>
        <label className="field-label">Email<input className="field-input" type="email" required autoComplete="off" placeholder="admin@gmail.com" value={email} onChange={event => setEmail(event.target.value)} /></label>
        <button type="submit" className="primary-button" disabled={adding}>{adding ? 'Adding…' : 'Add teammate'}</button>
      </div>
      <p className="form-note">They get a link to set their own password (valid for 48 hours). They’ll also need the admin code from you.</p>
      {formError && <p className="form-error" role="alert">{formError}</p>}
    </form>

    {link && <div className="ad-team-link" role="status">
      <p><strong>Setup link for {link.name}</strong> {link.emailSent ? `· emailed to ${link.email}` : '· not emailed. Send it to them yourself, along with the admin code.'}</p>
      <div className="ad-team-link-row"><input className="field-input" readOnly value={link.url} aria-label={`Setup link for ${link.name}`} onFocus={event => event.target.select()} /><button type="button" className="secondary-button" onClick={copyLink}>Copy link</button></div>
      <button type="button" className="text-button" onClick={() => setLink(null)}>Done</button>
    </div>}

    {loading ? <p className="loading-line">Loading the team…</p>
      : error ? <div className="alert-banner admin-error-banner" role="alert"><span>{error}</span><button type="button" className="secondary-button compact" onClick={load}>Retry</button></div>
      : <ul className="ad-team-list">{team.map(member => <li key={member.id} className="ad-team-row">
        <div className="ad-team-who">
          {member.isYou && renaming ? <form className="ad-team-rename" onSubmit={saveName}>
            <label className="field-label">Your name<input className="field-input" required minLength={2} maxLength={100} autoComplete="name" placeholder="Admin" value={newName} onChange={event => setNewName(event.target.value)} autoFocus /></label>
            <div className="ad-team-rename-actions"><button type="submit" className="primary-button compact" disabled={renameBusy || newName.trim().length < 2}>{renameBusy ? 'Saving…' : 'Save name'}</button><button type="button" className="secondary-button compact" disabled={renameBusy} onClick={() => setRenaming(false)}>Cancel</button></div>
            {renameError && <p className="form-error" role="alert">{renameError}</p>}
          </form> : <><strong>{member.name}{member.isYou ? ' (you)' : ''}</strong><span>{member.email}</span></>}
        </div>
        <span className={`admin-status-badge ${member.status === 'verified' ? 'verified' : member.status === 'pending' ? 'pending' : 'suspended'}`}>{STATUS[member.status] || member.status}</span>
        <p className="ad-team-meta">{member.status === 'pending'
          ? `Invited${member.invitedBy ? ` by ${member.invitedBy}` : ''} · link ${member.inviteExpires && new Date(member.inviteExpires) > new Date() ? `expires ${when(member.inviteExpires)}` : 'expired'}`
          : `${member.invitedBy ? `Added by ${member.invitedBy} · ` : ''}${member.lastSignInAt ? `last signed in ${when(member.lastSignInAt)}` : 'not signed in yet'}`}</p>
        {member.isYou ? <div className="ad-team-actions">
          {!renaming && <button type="button" className="secondary-button compact" onClick={() => { setNewName(member.name); setRenameError(''); setRenaming(true); }}>Edit name</button>}
        </div> : <div className="ad-team-actions">
          {member.status === 'pending' && <button type="button" className="secondary-button compact" onClick={() => newLink(member)}>New link</button>}
          {member.status !== 'suspended' && <button type="button" className="secondary-button compact admin-suspend-button" onClick={() => askAccess(member, 'suspended')}>{member.status === 'pending' ? 'Cancel invite' : 'Remove access'}</button>}
          {member.status === 'suspended' && <button type="button" className="secondary-button compact" onClick={() => askAccess(member, 'verified')}>Restore access</button>}
        </div>}
      </li>)}</ul>}

    <ConfirmModal isOpen={Boolean(confirm)} title={confirm?.title} message={confirm?.message} confirmLabel={confirm?.label} variant={confirm?.variant} isLoading={busy} onConfirm={changeAccess} onCancel={() => setConfirm(null)}>
      {confirm?.status === 'suspended' && <label className="field-label confirm-modal-reason">Reason (kept in the activity log)<textarea className="field-input" rows={2} maxLength={300} value={reason} onChange={event => setReason(event.target.value)} placeholder="e.g. Left the team" /></label>}
    </ConfirmModal>
  </section>;
}
