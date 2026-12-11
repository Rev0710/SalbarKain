import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../utils/api.js';
import AccountSecurityCard from '../components/AccountSecurityCard.jsx';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import ConfirmModal from '../components/ConfirmModal.jsx';
import { ILOILO_LOCALITIES } from '../utils/iloiloPlaces.js';
import { Plate } from '../components/EditorialKit.jsx';
import AdminChecklist, { markLogSeen } from '../components/admin/AdminChecklist.jsx';
import AdminTeamPanel from '../components/admin/AdminTeamPanel.jsx';
import AdminActivityLog from '../components/admin/AdminActivityLog.jsx';
import AdminReportsPanel from '../components/admin/AdminReportsPanel.jsx';
import MerchantRatingsPanel from '../components/admin/MerchantRatingsPanel.jsx';
import PullIndicator from '../components/PullIndicator.jsx';
import usePullToRefresh from '../utils/usePullToRefresh.js';
import '@fontsource/instrument-serif/400.css';
import './LandingPage.css';
import './AdminTheme.css';

// The admin dashboard opens on "Needs review": partners who applied and open
// reports. Each section has an English heading with a Hiligaynon line under it.
const TABS = [
  { key: 'needs', label: 'Needs review', hil: 'Mga butang nga nagahulat sang imo desisyon' },
  { key: 'merchants', label: 'Merchant applications', hil: 'Mga tindahan nga nag-aplay' },
  { key: 'ngos', label: 'NGO applications', hil: 'Mga organisasyon nga nag-aplay' },
  { key: 'reports', label: 'Reports', hil: 'Mga report halin sa mga manugbakal kag tindahan' },
  { key: 'ratings', label: 'Merchant ratings', hil: 'Grado kag komento sang mga manugbakal para sa kada tindahan' },
  { key: 'accounts', label: 'Accounts', hil: 'Mga account sang partner: aktibo, suspendido, ukon ginsikway' },
  { key: 'team', label: 'Admin team', hil: 'Isa ka account sa kada admin' },
  { key: 'activity', label: 'Activity log', hil: 'Rekord sang tanan nga ginhimo sang mga admin' },
];

const asArray = (value) => Array.isArray(value) ? value : [];
const asObject = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const asText = (value, fallback = '—') => typeof value === 'string' && value.trim() ? value : fallback;
const locationText = (value, fallback) => typeof value === 'string' && value.trim() && !/^unspecified$/i.test(value.trim()) ? value.trim() : fallback;
const delay = (ms) => new Promise(resolve => window.setTimeout(resolve, ms));

function responseData(response) { return asObject(asObject(response?.data).data); }
function isAuthError(error) { return [401, 403].includes(error?.response?.status); }
function isWakeError(error) { return !error?.response || [502, 503, 504].includes(error.response.status); }


function formatNumber(value, digits = 0) {
  const numeric = Number(value);
  return new Intl.NumberFormat('en-PH', { maximumFractionDigits: digits }).format(Number.isFinite(numeric) ? numeric : 0);
}

function AdminSkeleton() {
  return <div className="admin-skeleton" aria-label="Loading the admin dashboard" aria-busy="true"><div className="admin-skeleton-block admin-skeleton-content" /><div className="admin-skeleton-block admin-skeleton-content" /></div>;
}

function statusLabel(value) {
  const status = value === 'verified' ? 'verified' : ['rejected', 'suspended'].includes(value) ? value : 'pending';
  return status.charAt(0).toUpperCase() + status.slice(1);
}

const accountStatusOf = user => user?.verificationStatus || (user?.verified ? 'verified' : 'pending');
const pausedUntilText = user => (user?.suspendedUntil ? new Date(user.suspendedUntil).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

// One partner (store or NGO) with the actions that fit its status.
function PartnerCard({ user, busy, onInspect, onDecision, onDelete }) {
  const accountStatus = accountStatusOf(user);
  const name = user?.storeName || user?.organizationName || user?.name || 'Partner account';
  const image = safeImageUrl(user?.storefrontPhotoUrl);
  const reports = Number(user?.confirmedReports) || 0;
  return <article className="admin-account-card">
    <div className="admin-account-card-head"><div className="admin-account-avatar">{image ? <img src={image} alt="" onError={event => { event.currentTarget.hidden = true; }} /> : <span>{String(name).trim().charAt(0).toUpperCase() || 'P'}</span>}</div><div className="admin-account-card-title"><strong>{name}</strong><div><span className="admin-role-tag">{user?.role === 'ngo' ? 'NGO / shelter' : 'Merchant'}</span><span className={`admin-status-badge ${accountStatus}`}>{statusLabel(accountStatus)}</span></div></div></div>
    <div className="admin-account-card-meta"><span>{locationText(user?.barangay, 'General Area')}, {locationText(user?.municipality, 'Iloilo City')}</span><span>{user?.createdAt && Number.isFinite(new Date(user.createdAt).getTime()) ? `Applied ${new Date(user.createdAt).toLocaleDateString()}` : 'Application date unavailable'}</span>{accountStatus !== 'pending' && <strong>{formatNumber(user?.totalRescuesCompleted)} completed rescues</strong>}{user?.role === 'merchant' && reports > 0 && <span className="admin-account-reports">{reports} of 9 confirmed reports{user?.suspendedUntil ? ` · paused until ${pausedUntilText(user)}` : ''}</span>}</div>
    {['rejected', 'suspended'].includes(accountStatus) && <p className="admin-account-reason"><span>{accountStatus === 'suspended' ? 'Suspension reason' : 'Rejection reason'}</span>{user?.rejectionReason || 'No reason was recorded.'}</p>}
    {['rejected', 'suspended'].includes(accountStatus) && !user?.hasVerificationDocument && <p className="admin-account-note">No permit on file, so it can’t be restored until the partner uploads one.</p>}
    <div className="admin-account-card-actions">
      <button type="button" className="secondary-button compact" onClick={() => onInspect(user)}>{accountStatus === 'pending' ? 'Review permit' : 'View permit'}</button>
      {accountStatus === 'pending' && <><button type="button" className="primary-button compact" disabled={busy || !user?.hasVerificationDocument} onClick={() => onDecision('approve', user)}>{busy ? 'Saving…' : 'Approve & verify'}</button><button type="button" className="secondary-button compact admin-suspend-button" disabled={busy} onClick={() => onInspect(user)}>Reject</button></>}
      {accountStatus === 'verified' && <button type="button" className="secondary-button compact admin-suspend-button" disabled={busy} onClick={() => onDecision('suspend', user)}>{busy ? 'Saving…' : 'Suspend account'}</button>}
      {['rejected', 'suspended'].includes(accountStatus) && <><button type="button" className="primary-button compact" disabled={busy || !user?.hasVerificationDocument} onClick={() => onDecision('approve', user)}>{busy ? 'Saving…' : 'Restore access'}</button><button type="button" className="secondary-button compact admin-delete-button" disabled={busy} onClick={() => onDelete(user)}>Delete account</button></>}
    </div>
  </article>;
}

function SectionHead({ id, title, hil, note, count }) {
  return <div className="ad-panel-head"><div><h2 id={id}>{title}</h2><p className="ad-hil" lang="hil">{hil}</p>{note && <p className="panel-subtitle">{note}</p>}</div>{count != null && <span className="admin-count">{count}</span>}</div>;
}

// Admin-only fix for a partner whose barangay or municipality was entered wrongly
// at sign-up. Verified stores cannot change their municipality themselves.
function LocationCorrection({ user, onCorrected }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ municipality: '', barangay: '', address: '' });
  const [saving, setSaving] = useState(false); const [error, setError] = useState('');
  useEffect(() => {
    const municipality = ILOILO_LOCALITIES.includes(String(user?.municipality || '').trim()) ? user.municipality.trim() : '';
    setForm({ municipality, barangay: locationText(user?.barangay, ''), address: asText(user?.address, '') });
    setOpen(false); setError('');
  }, [user?.id, user?.municipality, user?.barangay, user?.address]);
  async function save(event) {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const { data } = await api.patch(`/admin/partners/${encodeURIComponent(user.id)}/location`, { municipality: form.municipality, barangay: form.barangay.trim(), address: form.address.trim() });
      setOpen(false); onCorrected?.(asObject(data?.data).applicant || null);
    } catch (requestError) { setError(requestError.response?.data?.message || 'The location could not be corrected.'); }
    finally { setSaving(false); }
  }
  if (!open) return <button type="button" className="secondary-button compact admin-location-toggle" onClick={() => setOpen(true)}>Correct location</button>;
  return <form className="admin-location-form" onSubmit={save}>
    <p className="eyebrow">Correct partner location</p>
    <label className="field-label">Municipality / city<select className="field-input" required value={form.municipality} onChange={event => setForm(current => ({ ...current, municipality: event.target.value }))}><option value="" disabled>Choose municipality / city</option>{ILOILO_LOCALITIES.map(town => <option key={town} value={town}>{town}</option>)}</select></label>
    <label className="field-label">Barangay<input className="field-input" required minLength="2" maxLength="100" value={form.barangay} onChange={event => setForm(current => ({ ...current, barangay: event.target.value }))} /></label>
    <label className="field-label">Street / landmark address<input className="field-input" required minLength="3" maxLength="300" value={form.address} onChange={event => setForm(current => ({ ...current, address: event.target.value }))} /></label>
    <p className="form-note">Open listings and waiting pickups move to the new location. Completed pickups keep the location they happened at. This change is recorded in the admin audit log.</p>
    {error && <p className="alert-banner" role="alert">{error}</p>}
    <div className="admin-modal-actions"><button type="submit" className="primary-button" disabled={saving}>{saving ? 'Saving…' : 'Save location'}</button><button type="button" className="secondary-button" disabled={saving} onClick={() => setOpen(false)}>Cancel</button></div>
  </form>;
}

function VerificationDialog({ user, documentUrl, rejectionReason, setRejectionReason, busy, onClose, onDecision, onLocationCorrected }) {
  if (!user) return null;
  const organization = asText(user.storeName || user.organizationName, 'Partner account');
  const status = user.verificationStatus || (user.verified ? 'verified' : 'pending');
  return <div className="overlay admin-modal-overlay" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose()}>
    <section className="dialog admin-verification-modal" role="dialog" aria-modal="true" aria-labelledby="admin-review-title">
      <button className="close-button" onClick={onClose} aria-label="Close application review">×</button>
      <p className="eyebrow">Partner application review</p><h2 id="admin-review-title">{organization}</h2>
      <div className="admin-modal-details"><div><span className="status-tag">{statusLabel(status)}</span><p><strong>{asText(user.role)}</strong> · {asText(user.name)}</p><p>{asText(user.email)}{user.phone ? ` · ${user.phone}` : ''}</p><p>{asText(user.address)}</p><p>{locationText(user.barangay, 'General Area')}, {locationText(user.municipality, 'Iloilo City')}</p><LocationCorrection user={user} onCorrected={onLocationCorrected} /><p>Registered {user.createdAt && Number.isFinite(new Date(user.createdAt).getTime()) ? new Date(user.createdAt).toLocaleDateString() : 'date unavailable'}</p>{status === 'verified' && user.verifiedAt && <p>Verified on {new Date(user.verifiedAt).toLocaleDateString()}</p>}
        {safeImageUrl(user.storefrontPhotoUrl) && <a href={safeImageUrl(user.storefrontPhotoUrl)} target="_blank" rel="noreferrer"><img className="storefront-preview" src={safeImageUrl(user.storefrontPhotoUrl)} alt={`Storefront for ${organization}`} /></a>}
      </div><div className="permit-viewer"><h3>Permit / verification document</h3>{documentUrl ? <><a className="secondary-button compact" href={documentUrl} target="_blank" rel="noreferrer">Open document in new tab</a><iframe title="Private verification document" src={documentUrl} />{documentUrl.match(/\.(png|jpe?g|webp)(\?|$)/i) && <a href={documentUrl} target="_blank" rel="noreferrer"><img className="admin-permit-image" src={documentUrl} alt="Uploaded verification document" /></a>}</> : <p>{user.hasVerificationDocument ? 'Loading the private document…' : 'No verification document was attached.'}</p>}</div></div>
      {status === 'pending' && <label className="field-label admin-rejection-label">Reason for rejection<textarea className="field-input" maxLength="300" value={rejectionReason} onChange={event => setRejectionReason(event.target.value)} placeholder="Required before rejecting this application" /></label>}
      <div className="admin-modal-actions">{status === 'pending' && <><button className="primary-button" disabled={busy || !user.hasVerificationDocument} onClick={() => onDecision('approve')}>Approve &amp; verify</button><button className="secondary-button admin-suspend-button" disabled={busy || rejectionReason.trim().length < 3} onClick={() => onDecision('reject')}>Reject application</button></>}{status === 'verified' && <button className="secondary-button admin-suspend-button" disabled={busy} onClick={() => onDecision('suspend')}>Suspend account</button>}{['rejected', 'suspended'].includes(status) && <button className="primary-button" disabled={busy || !user.hasVerificationDocument} onClick={() => onDecision('approve')}>Re-verify / restore access</button>}</div>
    </section>
  </div>;
}

export default function AdminQueue({ session = {}, onNotice = () => {}, onSessionUpdate, onSessionEnded = () => {} }) {
  const [tab, setTab] = useState('needs');
  useEffect(() => { if (tab === 'activity' && session.id) markLogSeen(session.id); }, [tab, session.id]);
  const [verifications, setVerifications] = useState([]);
  const [setup, setSetup] = useState({});
  const [openReports, setOpenReports] = useState(0);
  const [statusFilter, setStatusFilter] = useState('verified');
  const [accountSearch, setAccountSearch] = useState(''); const [roleFilter, setRoleFilter] = useState('all');
  const [selected, setSelected] = useState(null); const [documentUrl, setDocumentUrl] = useState(''); const [rejectionReason, setRejectionReason] = useState('');
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(''); const [error, setError] = useState(''); const [waking, setWaking] = useState(false);
  const [confirmation, setConfirmation] = useState(null); const [confirmationBusy, setConfirmationBusy] = useState(false); const [confirmReason, setConfirmReason] = useState('');

  // quiet: a pull-to-refresh keeps the current screen up while new data loads.
  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    setError(''); setWaking(false);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const [verificationsResponse, setupResponse, reportsResponse] = await Promise.all([
          api.get('/admin/verifications?status=all'),
          api.get('/admin/setup').catch(() => null),
          api.get('/admin/reports', { params: { status: 'open' } }).catch(() => null),
        ]);
        setVerifications(asArray(responseData(verificationsResponse).applicants));
        setSetup(asObject(responseData(setupResponse).setup));
        setOpenReports(Number(asObject(responseData(reportsResponse).counts).open) || 0);
        setLoading(false); setWaking(false); return true;
      } catch (loadError) {
        if (isAuthError(loadError)) { setLoading(false); onSessionEnded(loadError?.response?.data?.message); return false; }
        if (isWakeError(loadError) && attempt === 0) { setWaking(true); await delay(1700); continue; }
        setError(isWakeError(loadError)
          ? 'The server is still waking up. Please retry in a moment.'
          : loadError?.response?.data?.message || 'The admin dashboard could not load.');
        setLoading(false); setWaking(false); return false;
      }
    }
    setLoading(false); return false;
  }, [onSessionEnded]);

  useEffect(() => { load(); }, [load]);
  // Pull down (or keep scrolling up at the top) to refresh, like the buyer side.
  // The reports, ratings, team and activity tabs reload their own lists when refreshKey changes.
  const [refreshKey, setRefreshKey] = useState(0);
  const pull = usePullToRefresh(async () => { setRefreshKey(key => key + 1); await load({ quiet: true }); });
  // Coming back to the tab after a while also brings the numbers up to date,
  // so nobody has to find a gesture or a button to see new reports.
  useEffect(() => {
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 60_000) return;
      last = Date.now(); setRefreshKey(key => key + 1); void load({ quiet: true });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);
  useEffect(() => {
    let active = true; setDocumentUrl('');
    if (selected?.hasVerificationDocument && selected.id) {
      api.get(`/admin/verifications/${encodeURIComponent(selected.id)}/document`).then(({ data }) => {
        if (active) setDocumentUrl(typeof data?.data?.url === 'string' ? data.data.url : '');
      }).catch(() => { if (active) setDocumentUrl(''); });
    }
    return () => { active = false; };
  }, [selected]);

  async function reviewApplicant(decision, applicant = selected) {
    if (!applicant?.id) return;
    if (decision === 'suspend') {
      const name = applicant.storeName || applicant.organizationName || applicant.name || 'This partner';
      setConfirmReason('');
      setConfirmation({ title: 'Suspend Partner Account?', message: `${name} will lose access, and its active listings will be withdrawn. The reason is kept on the account.`, confirmLabel: 'Suspend Account', variant: 'danger', reasonLabel: 'Reason for suspension', reasonPlaceholder: 'e.g. Repeated spoiled food reports', run: reason => saveApplicantDecision(decision, applicant, reason) });
      return;
    }
    return saveApplicantDecision(decision, applicant);
  }

  async function saveApplicantDecision(decision, applicant, reason) {
    if (!applicant?.id) return;
    setBusy(applicant.id);
    try {
      await api.patch(`/admin/verifications/${encodeURIComponent(applicant.id)}`, { decision, rejectionReason: typeof reason === 'string' ? reason : applicant.id === selected?.id ? rejectionReason.trim() : '' });
      setSelected(null); setRejectionReason(''); await load({ quiet: true });
      onNotice(decision === 'approve' ? 'Partner verified and enabled.' : decision === 'suspend' ? 'Account suspended; active listings withdrawn.' : 'Application rejected with a recorded reason.');
    } catch (actionError) { onNotice(actionError.response?.data?.message || 'The account status could not be saved.'); }
    finally { setBusy(''); }
  }

  function requestDeletePartner(applicant) {
    if (!applicant?.id) return;
    const name = applicant.storeName || applicant.organizationName || applicant.name || 'This partner';
    setConfirmReason('');
    setConfirmation({ title: `Delete ${name}?`, message: 'This can’t be undone. Their sign-in, contact details, permit and photos are erased. Past rescues stay in the impact ledger as anonymous totals.', confirmLabel: 'Delete account', variant: 'danger', reasonLabel: 'Reason for deleting', reasonPlaceholder: 'e.g. Store closed permanently', run: reason => deletePartner(applicant, reason) });
  }

  async function deletePartner(applicant, reason) {
    setBusy(applicant.id);
    try {
      await api.delete(`/admin/partners/${encodeURIComponent(applicant.id)}`, { data: { reason } });
      await load({ quiet: true });
      onNotice(`${applicant.storeName || applicant.organizationName || 'Partner account'} was deleted.`);
    } catch (actionError) { onNotice(actionError.response?.data?.message || 'The account could not be deleted.'); }
    finally { setBusy(''); }
  }

  async function confirmAdminAction() {
    if (!confirmation?.run || confirmationBusy) return;
    setConfirmationBusy(true);
    try { await confirmation.run(confirmReason.trim()); }
    finally { setConfirmationBusy(false); setConfirmation(null); setConfirmReason(''); }
  }


  const jurisdiction = session.assignedMunicipality === 'ALL' || !session.assignedMunicipality ? 'All partner areas' : `Municipality of ${session.assignedMunicipality}`;
  const pendingMerchants = useMemo(() => verifications.filter(user => user?.role !== 'ngo' && accountStatusOf(user) === 'pending'), [verifications]);
  const pendingNgos = useMemo(() => verifications.filter(user => user?.role === 'ngo' && accountStatusOf(user) === 'pending'), [verifications]);
  const accountCounts = useMemo(() => verifications.reduce((total, user) => {
    const status = accountStatusOf(user);
    if (status === 'verified') total.verified += 1; else if (['rejected', 'suspended'].includes(status)) total.rejected += 1;
    if (status !== 'pending') total.all += 1;
    return total;
  }, { verified: 0, rejected: 0, all: 0 }), [verifications]);
  const filteredAccounts = useMemo(() => verifications.filter(user => {
    const status = user?.verificationStatus || (user?.verified ? 'verified' : 'pending');
    const matchesStatus = statusFilter === 'rejected-suspended' ? status === 'rejected' || status === 'suspended' : statusFilter === 'all' ? status !== 'pending' : status === statusFilter;
    const matchesRole = roleFilter === 'all' || user?.role === (roleFilter === 'merchants' ? 'merchant' : 'ngo');
    const haystack = [user?.storeName, user?.organizationName, user?.name, user?.municipality, user?.barangay, user?.address].filter(Boolean).join(' ').toLowerCase();
    return matchesStatus && matchesRole && (!accountSearch.trim() || haystack.includes(accountSearch.trim().toLowerCase()));
  }), [verifications, statusFilter, roleFilter, accountSearch]);

  const counts = { needs: pendingMerchants.length + pendingNgos.length + openReports, merchants: pendingMerchants.length, ngos: pendingNgos.length, reports: openReports };
  const cardProps = user => ({ user, busy: busy === user?.id, onInspect: inspect => { setSelected(inspect); setRejectionReason(''); }, onDecision: reviewApplicant, onDelete: requestDeletePartner });
  const applicationList = (rows, role) => rows.length
    ? <div className="admin-account-cards ad-application-cards">{rows.map((user, index) => <PartnerCard key={user?.id || `${role}-${index}`} {...cardProps(user)} />)}</div>
    : <p className="ad-empty">{role === 'ngo' ? 'No NGO applications are waiting.' : 'No store applications are waiting.'}</p>;
  const current = TABS.find(item => item.key === tab) || TABS[0];

  return <main className="dashboard-shell admin-command-center ad-dashboard">
    <PullIndicator {...pull} label="Updating the admin dashboard" />
    <header className={`ad-hero ${tab === 'needs' ? '' : 'is-compact'}`}>
      <div className="ad-hero-copy">
        <h1 className="ad-display">SalbarKain</h1>
        <p className="ad-hero-hil" lang="hil">Maayong pag-abot, {(session?.name || 'Admin').split(' ')[0]}! Ari diri ang mga bag-o nga aplikasyon kag mga report nga dapat mo tan-awon.</p>
        <div className="ad-hero-meta"><span className="ad-jurisdiction">{jurisdiction}</span><span>Signed in as {asText(session.name, 'Admin')}</span></div>
      </div>
      <div className="ad-hero-art" aria-hidden="true"><Plate kind="shield" swoosh="amber" at="bl" eager sizes="(max-width: 760px) 120px, 300px" /><Plate kind="pandesal" swoosh="coral" at="tr" eager sizes="140px" /></div>
    </header>
    <div className="admin-tabs" role="tablist" aria-label="Admin dashboard sections">{TABS.map(({ key, label }) => { const count = counts[key] || 0; return <button key={key} type="button" role="tab" id={`ad-tab-${key}`} aria-selected={tab === key} aria-controls="ad-tab-panel" className={`filter-pill ${tab === key ? 'active' : ''}`} onClick={() => setTab(key)}><span>{label}</span>{count > 0 && <span className="admin-tab-count" aria-label={`${count} waiting`}>{formatNumber(count)}</span>}</button>; })}</div>
    {waking && <div className="alert-banner admin-wake-banner" role="status"><span>Waking up the server—retrying…</span><button className="secondary-button compact" onClick={() => load()} disabled={loading}>Retry now</button></div>}
    {error && <div className="alert-banner admin-error-banner" role="alert"><span>{error}</span><button className="secondary-button compact" onClick={() => load()} disabled={loading}>Retry</button></div>}
    <div id="ad-tab-panel" role="tabpanel" aria-labelledby={`ad-tab-${current.key}`} className="ad-tab-panel">
    {loading ? <AdminSkeleton /> : <>
      {tab === 'needs' && <>
        <section className="panel ad-needs" aria-labelledby="ad-needs-title">
          <SectionHead id="ad-needs-title" title="Needs review" hil={current.hil} note={counts.needs ? 'Partners who applied and reports that haven’t been reviewed yet.' : 'Everything is reviewed. New applications and reports will show up here.'} count={`${formatNumber(counts.needs)} waiting`} />
          <div className="ad-needs-grid">
            <section className="ad-needs-block" aria-labelledby="ad-needs-merchants"><div className="ad-needs-head"><h3 id="ad-needs-merchants">Merchant applications <span>{pendingMerchants.length}</span></h3>{pendingMerchants.length > 3 && <button type="button" className="text-button" onClick={() => setTab('merchants')}>See all</button>}</div>{applicationList([...pendingMerchants].reverse().slice(0, 3), 'merchant')}</section>
            <section className="ad-needs-block" aria-labelledby="ad-needs-ngos"><div className="ad-needs-head"><h3 id="ad-needs-ngos">NGO applications <span>{pendingNgos.length}</span></h3>{pendingNgos.length > 3 && <button type="button" className="text-button" onClick={() => setTab('ngos')}>See all</button>}</div>{applicationList([...pendingNgos].reverse().slice(0, 3), 'ngo')}</section>
            <div className="ad-needs-block ad-needs-reports"><AdminReportsPanel compact limit={4} refreshKey={refreshKey} onChanged={() => load({ quiet: true })} onNotice={onNotice} onSeeAll={() => setTab('reports')} /></div>
          </div>
        </section>
        <AdminChecklist session={session} setup={setup} pendingCount={pendingMerchants.length + pendingNgos.length} flaggedCount={openReports} onGo={setTab} />
      </>}

      {tab === 'merchants' && <section className="panel" aria-labelledby="ad-merchants-title"><SectionHead id="ad-merchants-title" title="Merchant applications" hil={current.hil} note="Check each store’s permit before approving. Stores agreed to the partner guidelines when they applied." count={`${formatNumber(pendingMerchants.length)} waiting`} />{applicationList(pendingMerchants, 'merchant')}</section>}
      {tab === 'ngos' && <section className="panel" aria-labelledby="ad-ngos-title"><SectionHead id="ad-ngos-title" title="NGO applications" hil={current.hil} note="Check each organization’s registration before approving. Verified NGOs see free donations and priority food." count={`${formatNumber(pendingNgos.length)} waiting`} />{applicationList(pendingNgos, 'ngo')}</section>}
      {tab === 'reports' && <AdminReportsPanel refreshKey={refreshKey} onChanged={() => load({ quiet: true })} onNotice={onNotice} />}
      {tab === 'ratings' && <MerchantRatingsPanel refreshKey={refreshKey} />}

      {tab === 'accounts' && <section className="panel" aria-labelledby="ad-accounts-title"><SectionHead id="ad-accounts-title" title="Accounts" hil={current.hil} note="Approved, suspended and rejected partners. New applications are on their own tabs." count={`${formatNumber(accountCounts.all)} accounts`} />
        <div className="admin-status-filters" role="group" aria-label="Filter accounts by status">{[['verified', `Active (${formatNumber(accountCounts.verified)})`], ['rejected-suspended', `Suspended / rejected (${formatNumber(accountCounts.rejected)})`], ['all', `All (${formatNumber(accountCounts.all)})`]].map(([key, label]) => <button key={key} type="button" className={`filter-pill ${statusFilter === key ? 'active' : ''}`} aria-pressed={statusFilter === key} onClick={() => setStatusFilter(key)}>{label}</button>)}</div>
        <div className="admin-account-tools"><label className="field-label admin-account-search">Search partners<input className="field-input" type="search" value={accountSearch} onChange={event => setAccountSearch(event.target.value)} placeholder="Store, NGO or barangay" /></label><label className="field-label">Role<select className="field-input" value={roleFilter} onChange={event => setRoleFilter(event.target.value)}><option value="all">All roles</option><option value="merchants">Merchants</option><option value="ngos">NGOs</option></select></label></div>
        {filteredAccounts.length ? <div className={`admin-account-columns ${roleFilter === 'all' ? '' : 'is-single'}`}>{[['merchant', 'Merchants'], ['ngo', 'NGOs & shelters']].filter(([role]) => roleFilter === 'all' || role === (roleFilter === 'merchants' ? 'merchant' : 'ngo')).map(([role, heading]) => { const rows = filteredAccounts.filter(user => (user?.role === 'ngo' ? 'ngo' : 'merchant') === role); return <section key={role} className="admin-account-column" aria-labelledby={`admin-column-${role}`}><h3 id={`admin-column-${role}`}>{heading} <span>{formatNumber(rows.length)}</span></h3>{rows.length ? <div className="admin-account-cards">{rows.map((user, index) => <PartnerCard key={user?.id || `account-${index}`} {...cardProps(user)} />)}</div> : <p className="admin-account-column-empty">No {role === 'ngo' ? 'NGOs or shelters' : 'merchants'} in this filter.</p>}</section>; })}</div> : <div className="empty-state"><h2>No matching partner accounts</h2><p>Change the status, search or role to see other accounts.</p></div>}
      </section>}
      {tab === 'team' && <AdminTeamPanel onNotice={onNotice} refreshKey={refreshKey} session={session} onSessionUpdate={onSessionUpdate} />}
      {tab === 'activity' && <AdminActivityLog session={session} refreshKey={refreshKey} />}
    </>}
    </div>
    <VerificationDialog user={selected} documentUrl={documentUrl} rejectionReason={rejectionReason} setRejectionReason={setRejectionReason} busy={Boolean(busy === selected?.id)} onClose={() => { setSelected(null); setDocumentUrl(''); }} onDecision={reviewApplicant} onLocationCorrected={applicant => { if (applicant) setSelected(current => ({ ...current, ...applicant })); onNotice('Partner location corrected.'); void load({ quiet: true }); }} />
    <ConfirmModal isOpen={Boolean(confirmation)} title={confirmation?.title || ''} message={confirmation?.message || ''} confirmLabel={confirmation?.confirmLabel} variant={confirmation?.variant || 'danger'} isLoading={confirmationBusy} confirmDisabled={Boolean(confirmation?.reasonLabel) && confirmReason.trim().length < 3} onConfirm={confirmAdminAction} onCancel={() => { if (!confirmationBusy) { setConfirmation(null); setConfirmReason(''); } }}>
      {confirmation?.reasonLabel && <label className="field-label confirm-modal-reason">{confirmation.reasonLabel}<textarea className="field-input" rows={3} maxLength={300} required value={confirmReason} onChange={event => setConfirmReason(event.target.value)} placeholder={confirmation.reasonPlaceholder} /><small>{confirmReason.trim().length < 3 ? 'At least 3 characters. Kept in the admin audit log.' : `${confirmReason.trim().length}/300 · Kept in the admin audit log.`}</small></label>}
    </ConfirmModal>
    <AccountSecurityCard email={session?.email} onSessionUpdate={onSessionUpdate} />
    <footer className="ad-closing"><p>Every approval, suspension, report decision and message here is recorded in the activity log, under the name of the admin who made it.</p><div className="ad-closing-plates" aria-hidden="true"><Plate kind="family" swoosh="forest" at="bl" sizes="96px" /><Plate kind="kitchen" swoosh="amber" at="tr" sizes="96px" /><Plate kind="ensaymada" swoosh="coral" at="br" sizes="96px" /></div></footer>
  </main>;
}
