import { Component, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CircleMarker, MapContainer, Marker, Popup, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api } from '../utils/api.js';
import { ILOILO_CENTER, ILOILO_MAP_OPTIONS, isWithinIloilo } from '../utils/iloiloMap.js';
import ReliableTileLayer from '../components/ReliableTileLayer.jsx';
import OfflineIloiloLayer from '../components/OfflineIloiloLayer.jsx';
import { leafletPinOptions } from '../utils/mapPin.js';
import DirectionsLink from '../components/DirectionsLink.jsx';
import AccountSecurityCard from '../components/AccountSecurityCard.jsx';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import ConfirmModal from '../components/ConfirmModal.jsx';
import { ILOILO_LOCALITIES } from '../utils/iloiloPlaces.js';

// The municipal LGU officer tab (LguInviteManager below) is hidden until
// SalbarKain partners with LGUs; the server keeps those routes switched off.
const TABS = [
  ['overview', 'Overview'], ['verifications', 'Partner verification'], ['flagged', 'Trust & safety'],
  ['ledger', 'Impact ledger'], ['leaderboard', 'Partner recognition'],
];
const emptyLeaderboard = () => ({ merchants: [], ngos: [] });
const asArray = (value) => Array.isArray(value) ? value : [];
const asObject = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const asText = (value, fallback = '—') => typeof value === 'string' && value.trim() ? value : fallback;
const locationText = (value, fallback) => typeof value === 'string' && value.trim() && !/^unspecified$/i.test(value.trim()) ? value.trim() : fallback;
const delay = (ms) => new Promise(resolve => window.setTimeout(resolve, ms));

function responseData(response) { return asObject(asObject(response?.data).data); }
function isAuthError(error) { return [401, 403].includes(error?.response?.status); }
function isWakeError(error) { return !error?.response || [502, 503, 504].includes(error.response.status); }

function UtensilsIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" className="h-7 w-7 text-slate-400"><path strokeLinecap="round" strokeLinejoin="round" d="M7 3v6m3-6v6M5 3v4a3 3 0 0 0 6 0V3M8 10v11M17 3v18m0-18c-2 2.2-3 5.4-3 8h3" /></svg>;
}

function FlaggedListingCard({ batch, busy, onReview }) {
  const [imgError, setImgError] = useState(false);
  const [evidence, setEvidence] = useState(null);
  const [proofImageError, setProofImageError] = useState(false);
  const rawPhoto = safeImageUrl(batch?.photoUrl);
  const photoUrl = typeof rawPhoto === 'string' && /^(https?:\/\/|data:image\/)/i.test(rawPhoto) ? rawPhoto : '';

  useEffect(() => {
    if (!evidence) return undefined;
    const closeOnEscape = event => { if (event.key === 'Escape') setEvidence(null); };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [evidence]);

  return <>
    <article className="admin-flagged-row">
      <div className="admin-flagged-main">
        <div className="admin-flagged-photo">
          {photoUrl && !imgError
            ? <img src={photoUrl} alt={asText(batch?.itemName, 'Surplus food listing')} onError={() => setImgError(true)} className="admin-flagged-photo-image" />
            : <span role="img" aria-label={asText(batch?.itemName, 'Food listing photo unavailable')}><UtensilsIcon /></span>}
        </div>
        <div className="admin-flagged-content">
          <h3>{asText(batch?.itemName, 'Surplus listing')}</h3>
          <p>{asText(batch?.merchantId?.storeName, 'Local food partner')} · {locationText(batch?.merchantId?.barangay, 'General Area')}, {locationText(batch?.merchantId?.municipality, 'Iloilo City')}</p>
          <p>{batch?.foodSafetyFlagged ? `${formatNumber(batch?.verifiedSpoilageFlags || 0)} verified spoilage strikes` : `${formatNumber(batch?.verifiedTotalFlags || 0)} verified reports`} · {formatNumber(batch?.reportCount)} total reports · {formatNumber(batch?.remainingQty)} portions remaining</p>
          {(batch?.reportLogs || []).map((log, reportIndex) => {
            const proofUrl = safeImageUrl(log?.photoUrl);
            return <p className="admin-report-note" key={`${batch._id}-report-${reportIndex}`}>
              <strong>{log.isVerifiedClaimer ? 'Verified claimer' : 'Visitor'} · {log.reasonType || 'general'}:</strong> {log.note || 'No note provided'}
              {proofUrl && <button type="button" className="ml-2 inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-0.5 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-amber-100/60" onClick={() => { setProofImageError(false); setEvidence({ ...log, photoUrl: proofUrl }); }}>View photo proof</button>}
            </p>;
          })}
          <small>Reported {batch?.updatedAt && Number.isFinite(new Date(batch.updatedAt).getTime()) ? new Date(batch.updatedAt).toLocaleString() : 'date unavailable'}</small>
          <span className={`admin-status-badge ${batch?.foodSafetyFlagged ? 'pending' : ''}`}>{batch?.foodSafetyFlagged ? 'Food safety review' : batch?.status === 'flagged' ? 'Hidden from marketplace' : 'Reports under review'}</span>
        </div>
      </div>
      <div className="admin-flag-actions">
        <button type="button" className="primary-button compact" disabled={busy} onClick={() => onReview(batch?._id, 'recall')}>Issue emergency recall</button>
        <button type="button" className="secondary-button compact" disabled={busy} onClick={() => onReview(batch?._id, 'dismiss')}>Dismiss &amp; restore</button>
        <button type="button" className="secondary-button compact admin-suspend-button" disabled={busy} onClick={() => onReview(batch?._id, 'suspend')}>Suspend merchant</button>
      </div>
    </article>
    {evidence && <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/70 p-4 backdrop-blur-xs" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setEvidence(null); }}>
      <section className="w-full max-w-3xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="report-evidence-title">
        <header className="flex items-start justify-between gap-4 border-b border-slate-200 p-4 sm:p-5"><div><p className="eyebrow">Report evidence</p><h2 id="report-evidence-title" className="text-xl font-semibold text-[#0F172A]">{evidence.reasonType === 'spoilage' ? 'Spoilage report' : 'General report'}</h2></div><button type="button" className="close-button" aria-label="Close photo proof" onClick={() => setEvidence(null)}>×</button></header>
        <div className="grid gap-4 p-4 sm:p-5 md:grid-cols-[minmax(0,1.5fr)_minmax(220px,1fr)]">
          <div className="flex min-h-48 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100">{proofImageError ? <p className="p-6 text-center text-sm text-slate-600">This evidence image could not be displayed.</p> : <img src={evidence.photoUrl} alt="Buyer-submitted report evidence" className="max-h-[65vh] w-full object-contain" onError={() => setProofImageError(true)} />}</div>
          <div className="space-y-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Report type</p><p className="font-medium text-[#0F172A]">{evidence.reasonType === 'spoilage' ? 'Spoiled / expired / unsafe food' : 'Misleading listing / store closed'}</p></div><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reporter</p><p className="font-medium text-[#0F172A]">{evidence.isVerifiedClaimer ? 'Verified claimer' : 'Visitor'}</p></div><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reporter note</p><p className="whitespace-pre-wrap break-words text-sm text-slate-700">{evidence.note || 'No note provided.'}</p></div><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Submitted</p><p className="text-sm text-slate-700">{evidence.reportedAt && Number.isFinite(new Date(evidence.reportedAt).getTime()) ? new Date(evidence.reportedAt).toLocaleString() : 'Timestamp unavailable'}</p></div></div>
        </div>
        <footer className="flex justify-end border-t border-slate-200 p-4"><button type="button" className="secondary-button" onClick={() => setEvidence(null)}>Close evidence</button></footer>
      </section>
    </div>}
  </>;
}

function MapPins({ features }) {
  return asArray(features).map((feature, index) => {
    const coordinates = asArray(feature?.geometry?.coordinates);
    const lng = Number(coordinates[0]); const lat = Number(coordinates[1]);
    if (!isWithinIloilo(lat, lng)) return null;
    const info = asObject(feature?.properties);
    const icon = L.divIcon(leafletPinOptions());
    return <Marker key={`${asText(info.storeName, 'partner')}-${index}`} position={[lat, lng]} icon={icon}><Popup><p className="map-popup-title">{asText(info.storeName, 'Food partner')}</p><p className="map-popup-place">{[asText(info.barangay, ''), asText(info.municipality, '')].filter(Boolean).join(', ')}</p><DirectionsLink lat={lat} lng={lng} storeName={asText(info.storeName, 'Food partner')} /></Popup></Marker>;
  });
}

function HotspotCircles({ features }) {
  return asArray(features).map((feature, index) => {
    const coordinates = asArray(feature?.geometry?.coordinates);
    const lng = Number(coordinates[0]); const lat = Number(coordinates[1]);
    if (!isWithinIloilo(lat, lng)) return null;
    const weight = Math.max(1, Number(feature?.properties?.weight) || 1);
    return <CircleMarker key={`hotspot-${index}`} center={[lat, lng]} radius={Math.min(15, 5 + Math.sqrt(weight))} pathOptions={{ color: '#D97706', weight: 1.5, fillColor: '#D97706', fillOpacity: 0.22 }} interactive={false} />;
  });
}

function RefreshOverviewMap() {
  const map = useMap();
  useEffect(() => {
    let frame;
    const refresh = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refresh);
    observer?.observe(map.getContainer());
    window.addEventListener('resize', refresh);
    refresh();
    return () => { window.cancelAnimationFrame(frame); observer?.disconnect(); window.removeEventListener('resize', refresh); };
  }, [map]);
  return null;
}

function FocusMapArea({ area }) {
  const map = useMap();
  useEffect(() => {
    if (Array.isArray(area?.coordinates) && area.coordinates.length === 2 && area.coordinates.every(Number.isFinite)) {
      map.flyTo(area.coordinates, 14, { duration: 0.45 });
    }
  }, [area, map]);
  return null;
}

function formatNumber(value, digits = 0) {
  const numeric = Number(value);
  return new Intl.NumberFormat('en-PH', { maximumFractionDigits: digits }).format(Number.isFinite(numeric) ? numeric : 0);
}

class AdminMapBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) { console.error('Admin heatmap failed:', error?.message || 'Unknown map error'); }
  render() {
    if (this.state.failed) return this.props.fallback || <div className="empty-state admin-map-empty" role="status"><h3>Iloilo map is unavailable</h3><p>The Barangay Grid is still available for this overview.</p></div>;
    return this.props.children;
  }
}

function AdminSkeleton() {
  return <div className="admin-skeleton" aria-label="Loading admin command center" aria-busy="true"><div className="admin-skeleton-kpis">{[1, 2, 3, 4].map(item => <div key={item} className="admin-skeleton-block" />)}</div><div className="admin-skeleton-block admin-skeleton-content" /><div className="admin-skeleton-block admin-skeleton-content" /></div>;
}

function LguInviteManager({ onNotice }) {
  const municipalities = ['Iloilo City', 'Pavia', 'Santa Barbara', 'Oton', 'Leganes', 'Zarraga', 'Cabatuan', 'Pototan', 'Passi City', 'Miagao', 'Tubungan', 'Other Iloilo Municipality'];
  const [form, setForm] = useState({ officerName: '', email: '', assignedMunicipality: 'Pavia' });
  const [officers, setOfficers] = useState([]); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [officerBusy, setOfficerBusy] = useState(''); const [error, setError] = useState(''); const [invite, setInvite] = useState(null); const [copied, setCopied] = useState(false); const [officerConfirmation, setOfficerConfirmation] = useState(null);
  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get('/admin/lgu-officers'); setOfficers(asArray(data?.data?.officers)); setError(''); }
    catch (requestError) { setError(requestError.response?.data?.message || 'Municipal LGU officers could not be loaded.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError(''); setInvite(null);
    try {
      const { data } = await api.post('/admin/invite-lgu', form);
      setInvite(data?.data || null); setForm(current => ({ ...current, officerName: '', email: '' }));
      await load();
      onNotice(data?.data?.emailSent ? 'LGU invitation email sent.' : 'Invite created. Copy the activation link to share it securely.');
    } catch (requestError) { setError(requestError.response?.data?.message || 'The LGU invitation could not be created.'); }
    finally { setBusy(false); }
  }
  async function copyLink() {
    try { await navigator.clipboard.writeText(invite.inviteUrl); setCopied(true); window.setTimeout(() => setCopied(false), 1800); }
    catch { setError('Copy was blocked by the browser. Select and copy the activation link below.'); }
  }
  async function copyOfficerInvite(officer) {
    setOfficerBusy(officer.id); setError('');
    try {
      const { data } = await api.post(`/admin/officers/${encodeURIComponent(officer.id)}/activation-link`);
      const nextInvite = data?.data || null; setInvite(nextInvite);
      let copiedNow = false; let clipboardBlocked = false;
      if (nextInvite?.inviteUrl) {
        try { await navigator.clipboard.writeText(nextInvite.inviteUrl); setCopied(true); copiedNow = true; window.setTimeout(() => setCopied(false), 1800); }
        catch { clipboardBlocked = true; }
      }
      await load();
      if (clipboardBlocked) setError('A fresh link was prepared, but copying was blocked. Select it from the confirmation box.');
      else if (copiedNow) onNotice('A fresh activation link was copied. The previous pending link has been replaced.');
    } catch (requestError) { setError(requestError.response?.data?.message || 'A new activation link could not be created.'); }
    finally { setOfficerBusy(''); }
  }
  async function resendOfficerInvite(officer) {
    setOfficerBusy(officer.id); setError('');
    try { const { data } = await api.post(`/admin/officers/${encodeURIComponent(officer.id)}/resend-invite`); setInvite(data?.data || null); await load(); onNotice(data?.data?.emailSent ? 'A fresh activation email was sent.' : 'SMTP is unavailable; a fresh activation link is ready to copy.'); }
    catch (requestError) { setError(requestError.response?.data?.message || 'The invitation email could not be resent.'); }
    finally { setOfficerBusy(''); }
  }
  async function changeOfficerStatus(officer, status) {
    const officerName = officer.officerName || 'This officer';
    const municipality = officer.assignedMunicipality || 'their municipality';
    setOfficerConfirmation({
      title: status === 'suspended' ? 'Revoke LGU Officer Access?' : 'Restore LGU Officer Access?',
      message: status === 'suspended' ? `${officerName} (${municipality}) will immediately lose access to the LGU Command Center.` : `${officerName} (${municipality}) will regain access to the LGU Command Center.`,
      confirmLabel: status === 'suspended' ? 'Revoke Access' : 'Restore Access',
      variant: status === 'suspended' ? 'danger' : 'primary',
      status,
      officer,
    });
  }
  async function confirmOfficerStatus() {
    if (!officerConfirmation) return;
    const { officer, status } = officerConfirmation;
    setOfficerBusy(officer.id); setError('');
    try { await api.patch(`/admin/officers/${encodeURIComponent(officer.id)}/status`, { status }); await load(); onNotice(status === 'suspended' ? 'Municipal LGU access revoked.' : 'Municipal LGU access restored.'); }
    catch (requestError) { setError(requestError.response?.data?.message || 'Municipal officer access could not be updated.'); }
    finally { setOfficerBusy(''); setOfficerConfirmation(null); }
  }
  return <div className="admin-invite-layout">
    <section className="panel"><h2>Invite a municipal LGU admin</h2><p className="panel-subtitle">Only the Provincial Super-Admin can issue these one-time invitations. The officer sets their own password from the link, which expires after 24 hours.</p>
      <form className="admin-officer-form" onSubmit={submit}>
        <label className="field-label">Officer / office name<input className="field-input" required minLength="2" maxLength="100" value={form.officerName} onChange={event => setForm({ ...form, officerName: event.target.value })} /></label>
        <label className="field-label">Official email<input className="field-input" type="email" required maxLength="254" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} /></label>
        <label className="field-label">Assigned Iloilo municipality<select className="field-select" value={form.assignedMunicipality} onChange={event => setForm({ ...form, assignedMunicipality: event.target.value })}>{municipalities.map(place => <option key={place} value={place}>{place}</option>)}</select></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Creating secure invite…' : 'Send LGU Invite'}</button>
      </form>
      {invite?.inviteUrl && <div className="lgu-invite-confirmation" role="status"><strong>{invite.emailSent ? 'Invite email sent via SMTP.' : 'Invite is ready to share.'}</strong><p>{invite.message}</p><div className="lgu-invite-copy-row"><input aria-label="LGU activation link" className="field-input" readOnly value={invite.inviteUrl} onFocus={event => event.target.select()} /><button className="secondary-button" type="button" onClick={copyLink}>{copied ? 'Copied' : 'Copy activation link'}</button></div><small>Single-use · expires {new Date(invite.officer?.inviteExpires).toLocaleString()}</small></div>}
    </section>
    <section className="panel"><div className="admin-ledger-heading"><div><h2>Municipal LGU officers</h2><p className="panel-subtitle">Pending invitations and active municipal admin accounts across Iloilo.</p></div><button className="secondary-button compact" type="button" onClick={load} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh list'}</button></div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {loading ? <p className="panel-subtitle" role="status">Loading municipal admins…</p> : officers.length ? <div className="admin-account-cards">{officers.map(officer => { const status = officer.verificationStatus === 'verified' ? 'Active' : officer.verificationStatus === 'suspended' ? 'Suspended' : officer.inviteExpires && new Date(officer.inviteExpires) < new Date() ? 'Invite expired' : 'Pending activation'; return <article className="admin-account-card" key={officer.id}><div className="admin-account-card-head"><div className="admin-account-avatar admin-officer-avatar">{String(officer.officerName || 'LG').trim().charAt(0).toUpperCase()}</div><div className="admin-account-card-title"><strong>{asText(officer.officerName, 'LGU officer')}</strong><div><span className="admin-role-tag">Municipal LGU Admin</span><span className={`admin-status-badge ${status === 'Active' ? 'verified' : status === 'Suspended' ? 'suspended' : 'pending'}`}>{status}</span></div></div></div><div className="admin-account-card-meta"><span>{asText(officer.email)} · {asText(officer.assignedMunicipality)}</span><span>{officer.createdAt ? `Added ${new Date(officer.createdAt).toLocaleDateString()}` : 'Date unavailable'}</span></div><div className="admin-account-card-actions">{status !== 'Active' && status !== 'Suspended' && <><button type="button" className="secondary-button compact" disabled={officerBusy === officer.id} onClick={() => copyOfficerInvite(officer)}>{officerBusy === officer.id ? 'Preparing…' : 'Copy Invite Link'}</button><button type="button" className="primary-button compact" disabled={officerBusy === officer.id} onClick={() => resendOfficerInvite(officer)}>{officerBusy === officer.id ? 'Sending…' : 'Resend SMTP Email'}</button></>}{status === 'Active' && <button type="button" className="secondary-button compact admin-suspend-button" disabled={officerBusy === officer.id} onClick={() => changeOfficerStatus(officer, 'suspended')}>Revoke Access</button>}{status === 'Suspended' && <button type="button" className="primary-button compact" disabled={officerBusy === officer.id} onClick={() => changeOfficerStatus(officer, 'verified')}>Restore Access</button>}</div></article>; })}</div> : <div className="empty-state"><h3>No municipal officers yet</h3><p>Invited officers will appear here until they activate their accounts.</p></div>}
    </section>
    <ConfirmModal isOpen={Boolean(officerConfirmation)} title={officerConfirmation?.title || ''} message={officerConfirmation?.message || ''} confirmLabel={officerConfirmation?.confirmLabel} variant={officerConfirmation?.variant || 'primary'} isLoading={Boolean(officerBusy)} onConfirm={confirmOfficerStatus} onCancel={() => { if (!officerBusy) setOfficerConfirmation(null); }} />
  </div>;
}
function statusLabel(value) {
  const status = value === 'verified' ? 'verified' : ['rejected', 'suspended'].includes(value) ? value : 'pending';
  return status.charAt(0).toUpperCase() + status.slice(1);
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

function PartnerProgressSection({ title, partners, target, nameKey, busy, onCertification, onPreview }) {
  return <section className="panel admin-partner-progress-section"><div className="admin-ledger-heading"><div><h2>{title}</h2><p className="panel-subtitle">Verified partners ranked by completed rescue packs.</p></div><span className="admin-count">{partners.length} partners</span></div>{partners.length ? <div className="admin-partner-progress-list">{partners.map(partner => { const rescues = Math.max(0, Number(partner?.rescues) || 0); const progress = Math.min(100, rescues / target * 100); const eligible = rescues >= target; const name = partner?.[nameKey] || 'Verified partner'; return <article className="admin-partner-progress-row" key={partner?.id || name}><div className="admin-partner-progress-head"><div><strong>{asText(name, 'Verified partner')}</strong><small>{locationText(partner?.barangay, 'General Area')}, {locationText(partner?.municipality, 'Iloilo City')}</small></div><b>{formatNumber(rescues)} / {formatNumber(target)} packs</b></div><div className="admin-grid-bar-track" role="progressbar" aria-label={`${name} progress to zero-waste certificate`} aria-valuemin="0" aria-valuemax={target} aria-valuenow={Math.min(target, rescues)}><span style={{ width: `${progress}%` }} /></div><div className="admin-partner-progress-foot"><span>{formatNumber(Math.round(progress))}% · {formatNumber(Number((rescues * 0.5).toFixed(2)), 2)} kg food diverted</span>{eligible ? <span className="admin-status-badge verified">{partner?.zeroWasteCertified ? 'Certified Zero-Waste Partner' : 'Certificate eligible'}</span> : <span className="admin-progress-remaining">{formatNumber(target - rescues)} packs to certificate</span>}</div><div className="admin-account-card-actions">{eligible && <><button type="button" className="secondary-button compact" onClick={() => onPreview(partner, target)}>Preview Certificate</button><button type="button" className={partner?.zeroWasteCertified ? 'secondary-button compact' : 'primary-button compact'} disabled={busy === partner?.id} onClick={() => onCertification(partner, !partner?.zeroWasteCertified)}>{partner?.zeroWasteCertified ? 'Revoke certificate' : 'Issue certificate badge'}</button></>}</div></article>; })}</div> : <div className="empty-state"><p>Verified partners will appear here as they post and rescue surplus food.</p></div>}</section>;
}

export default function AdminQueue({ session = {}, onNotice = () => {}, onSessionUpdate }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState('overview');
  const [overviewMapView, setOverviewMapView] = useState('map');
  const [focusedArea, setFocusedArea] = useState(null);
  const [overview, setOverview] = useState({});
  const [verifications, setVerifications] = useState([]);
  const [flaggedBatches, setFlaggedBatches] = useState([]);
  const [activeBatches, setActiveBatches] = useState([]);
  const [activeBatchesAvailable, setActiveBatchesAvailable] = useState(false);
  const [menroStats, setMenroStats] = useState([]);
  const [leaderboard, setLeaderboard] = useState(emptyLeaderboard);
  const [verificationCounts, setVerificationCounts] = useState({ pending: 0, verified: 0, rejected: 0, all: 0 });
  const [statusFilter, setStatusFilter] = useState('pending');
  const [accountSearch, setAccountSearch] = useState(''); const [roleFilter, setRoleFilter] = useState('all');
  const [flaggedFilter, setFlaggedFilter] = useState('all');
  const [ledgerMunicipality, setLedgerMunicipality] = useState('all'); const [certificatePartner, setCertificatePartner] = useState(null);
  const [selected, setSelected] = useState(null); const [documentUrl, setDocumentUrl] = useState(''); const [rejectionReason, setRejectionReason] = useState('');
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(''); const [error, setError] = useState(''); const [waking, setWaking] = useState(false);
  const [confirmation, setConfirmation] = useState(null); const [confirmationBusy, setConfirmationBusy] = useState(false); const [confirmReason, setConfirmReason] = useState('');

  const load = useCallback(async ({ manual = false } = {}) => {
    setLoading(true); setError(''); setWaking(false);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const [overviewResponse, verificationsResponse, flaggedResponse, leaderboardResponse, batchResponse] = await Promise.all([
          api.get('/admin/overview'), api.get('/admin/verifications?status=all'), api.get('/admin/flagged'), api.get('/admin/leaderboard'),
          api.get('/batches', { params: { limit: 100 } }).catch(() => null),
        ]);
        const overviewData = responseData(overviewResponse);
        const verificationData = responseData(verificationsResponse);
        const flaggedData = responseData(flaggedResponse);
        const leaderboardData = responseData(leaderboardResponse);
        const batchData = responseData(batchResponse);
        const ledger = asArray(overviewData.ledger);
        const features = asArray(overviewData.heatmap?.features).filter(feature => feature?.geometry?.type === 'Point');
        setOverview({ ...overviewData, ledger, heatmap: { ...asObject(overviewData.heatmap), features } });
        setMenroStats(ledger);
        setVerifications(asArray(verificationData.applicants));
        setVerificationCounts({ pending: Number(verificationData.counts?.pending) || 0, verified: Number(verificationData.counts?.verified) || 0, rejected: Number(verificationData.counts?.rejected) || 0, all: Number(verificationData.counts?.all) || 0 });
        setFlaggedBatches(asArray(flaggedData.batches));
        setActiveBatches(asArray(batchData.batches));
        setActiveBatchesAvailable(Boolean(batchResponse));
        setLeaderboard({ merchants: asArray(leaderboardData.merchants), ngos: asArray(leaderboardData.ngos) });
        setLoading(false); setWaking(false); return true;
      } catch (loadError) {
        if (isAuthError(loadError)) { setLoading(false); navigate('/login', { replace: true }); return false; }
        if (isWakeError(loadError) && attempt === 0) { setWaking(true); await delay(1700); continue; }
        setError(isWakeError(loadError)
          ? 'The server is still waking up. Please retry in a moment.'
          : loadError?.response?.data?.message || 'Admin command center could not load.');
        setLoading(false); setWaking(false); return false;
      }
    }
    setLoading(false); return false;
  }, [navigate]);

  useEffect(() => { load(); }, [load]);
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
      setSelected(null); setRejectionReason(''); await load();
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
      await load();
      onNotice(`${applicant.storeName || applicant.organizationName || 'Partner account'} was deleted.`);
    } catch (actionError) { onNotice(actionError.response?.data?.message || 'The account could not be deleted.'); }
    finally { setBusy(''); }
  }

  async function reviewFlag(batchId, action) {
    if (!batchId) return;
    if (['suspend', 'recall'].includes(action)) {
      const batch = flaggedBatches.find(item => String(item?._id) === String(batchId));
      const merchantName = batch?.merchantId?.storeName || 'The listing merchant';
      setConfirmation({ title: action === 'recall' ? 'Issue Emergency Safety Recall?' : 'Suspend Merchant?', message: action === 'recall' ? `Hide “${batch?.itemName || 'this listing'}” and cancel its active pickup passes?` : `Suspend ${merchantName} and withdraw its active listings?`, confirmLabel: action === 'recall' ? 'Recall & cancel passes' : 'Suspend merchant', variant: 'danger', run: () => saveFlagReview(batchId, action) });
      return;
    }
    return saveFlagReview(batchId, action);
  }

  async function saveFlagReview(batchId, action) {
    if (!batchId) return;
    setBusy(batchId);
    try { await api.patch(`/admin/flagged/${encodeURIComponent(batchId)}`, { action }); await load(); onNotice(action === 'restore' ? 'Listing restored.' : action === 'dismiss' ? 'Reports dismissed, reporter strikes recorded, and listing restored.' : action === 'recall' ? 'Safety recall issued and pending pickup passes cancelled.' : 'Merchant suspended and active listings withdrawn.'); }
    catch (actionError) { onNotice(actionError.response?.data?.message || 'The flagged listing action could not be saved.'); }
    finally { setBusy(''); }
  }

  async function confirmAdminAction() {
    if (!confirmation?.run || confirmationBusy) return;
    setConfirmationBusy(true);
    try { await confirmation.run(confirmReason.trim()); }
    finally { setConfirmationBusy(false); setConfirmation(null); setConfirmReason(''); }
  }

  async function setCertification(row, certified) {
    if (!row?.id) return;
    setBusy(row.id);
    try { await api.patch(`/admin/leaderboard/${encodeURIComponent(row.id)}/certification`, { certified }); await load(); onNotice(certified ? 'Zero-waste recognition issued.' : 'Zero-waste recognition revoked.'); }
    catch (actionError) { onNotice(actionError.response?.data?.message || 'Recognition status could not be changed.'); }
    finally { setBusy(''); }
  }

  async function exportLedger(municipality = ledgerMunicipality) {
    try {
      const { data } = await api.get('/admin/export-menro', { responseType: 'blob', params: municipality === 'all' ? {} : { municipality } });
      const url = URL.createObjectURL(data); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `salbarkain-impact-${municipality === 'all' ? 'all-areas' : municipality.toLowerCase().replace(/\s+/g, '-')}.csv`; anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (exportError) { onNotice(exportError.response?.data?.message || 'The impact report could not be downloaded.'); }
  }

  const jurisdiction = asText(overview.jurisdiction?.label, session.assignedMunicipality === 'ALL' || !session.assignedMunicipality ? 'All partner areas' : `Municipality of ${session.assignedMunicipality}`);
  const kpis = asObject(overview.kpis); const features = asArray(overview.heatmap?.features);
  const pendingCount = Number(kpis.pendingReviewsCount ?? verifications.filter(user => (user?.verificationStatus || (user?.verified ? 'verified' : 'pending')) === 'pending').length) || 0;
  const safetyReviewCount = flaggedBatches.filter(batch => batch?.foodSafetyFlagged).length;
  const scopedActiveBatches = activeBatches.filter(batch => session.assignedMunicipality === 'ALL' || !session.assignedMunicipality || String(batch?.merchantId?.municipality || '').trim().toLowerCase() === String(session.assignedMunicipality).trim().toLowerCase());
  const barangayRows = useMemo(() => {
    const rows = new Map();
    for (const item of asArray(menroStats)) {
      const barangay = locationText(item?.barangay, 'General Area');
      const municipality = locationText(item?.municipality, 'Iloilo City');
      const key = `${municipality.toLowerCase()}|${barangay.toLowerCase()}`;
      rows.set(key, { key, barangay, municipality, mealsSaved: Number(item?.mealsSaved) || 0, foodDivertedKg: Number(item?.foodDivertedKg) || 0, activeStores: 0, coordinates: null });
    }
    for (const feature of features) {
      const props = asObject(feature?.properties);
      const coordinates = asArray(feature?.geometry?.coordinates);
      const lng = Number(coordinates[0]); const lat = Number(coordinates[1]);
      const barangay = locationText(props.barangay, 'General Area');
      const municipality = locationText(props.municipality, 'Iloilo City');
      const key = `${municipality.toLowerCase()}|${barangay.toLowerCase()}`;
      if (!rows.has(key)) rows.set(key, { key, barangay, municipality, mealsSaved: 0, foodDivertedKg: 0, activeStores: 0, coordinates: null });
      if (!rows.get(key).coordinates && isWithinIloilo(lat, lng)) rows.get(key).coordinates = [lat, lng];
    }
    for (const batch of scopedActiveBatches) {
      const barangay = locationText(batch?.merchantId?.barangay, 'General Area');
      const municipality = locationText(batch?.merchantId?.municipality, 'Iloilo City');
      const key = `${municipality.toLowerCase()}|${barangay.toLowerCase()}`;
      if (!rows.has(key)) rows.set(key, { key, barangay, municipality, mealsSaved: 0, foodDivertedKg: 0, activeStores: 0, coordinates: null });
      const coordinates = asArray(batch?.merchantId?.location?.coordinates);
      if (!rows.get(key).coordinates && coordinates.length === 2 && isWithinIloilo(Number(coordinates[1]), Number(coordinates[0]))) rows.get(key).coordinates = [Number(coordinates[1]), Number(coordinates[0])];
      const activeMerchantIds = rows.get(key).activeMerchantIds || new Set();
      activeMerchantIds.add(String(batch?.merchantId?._id || batch?.merchantId?.id || batch?.merchantId?.storeName || ''));
      rows.get(key).activeMerchantIds = activeMerchantIds;
    }
    return [...rows.values()].map(row => ({ ...row, activeStores: row.activeMerchantIds?.size || 0 })).sort((a, b) => b.foodDivertedKg - a.foodDivertedKg || b.activeStores - a.activeStores).slice(0, 6);
  }, [menroStats, features, scopedActiveBatches]);
  const maxBarangayKg = Math.max(1, ...barangayRows.map(row => row.foodDivertedKg));
  const filteredAccounts = useMemo(() => verifications.filter(user => {
    const status = user?.verificationStatus || (user?.verified ? 'verified' : 'pending');
    const matchesStatus = statusFilter === 'rejected-suspended' ? status === 'rejected' || status === 'suspended' : statusFilter === 'all' || status === statusFilter;
    const matchesRole = roleFilter === 'all' || user?.role === (roleFilter === 'merchants' ? 'merchant' : 'ngo');
    const haystack = [user?.storeName, user?.organizationName, user?.name, user?.municipality, user?.barangay, user?.address].filter(Boolean).join(' ').toLowerCase();
    return matchesStatus && matchesRole && (!accountSearch.trim() || haystack.includes(accountSearch.trim().toLowerCase()));
  }), [verifications, statusFilter, roleFilter, accountSearch]);
  const visibleLedger = useMemo(() => ledgerMunicipality === 'all' ? menroStats : menroStats.filter(row => row?.municipality === ledgerMunicipality), [menroStats, ledgerMunicipality]);
  const ledgerTotals = useMemo(() => visibleLedger.reduce((total, row) => ({ meals: total.meals + (Number(row?.mealsSaved) || 0), foodKg: total.foodKg + (Number(row?.foodDivertedKg) || 0), co2Kg: total.co2Kg + (Number(row?.co2PreventedKg) || 0) }), { meals: 0, foodKg: 0, co2Kg: 0 }), [visibleLedger]);
  const filteredFlaggedBatches = useMemo(() => flaggedBatches.filter(batch => flaggedFilter === 'all' || (flaggedFilter === 'safety' ? batch?.foodSafetyFlagged : !batch?.foodSafetyFlagged)), [flaggedBatches, flaggedFilter]);

  return <main className="dashboard-shell admin-command-center">
    <header className="admin-command-header"><div><p className="eyebrow">SalbarKain admin console</p><h1>SalbarKain Admin</h1><p>Partner verification, food safety reports, and barangay impact across all partners.</p></div><span className="admin-jurisdiction">{jurisdiction}</span></header>
    <div className="admin-tabs" role="tablist" aria-label="Admin command center sections">{TABS.filter(([key]) => key !== 'officers' || session.assignedMunicipality === 'ALL').map(([key, label]) => { const count = key === 'verifications' ? pendingCount : key === 'flagged' ? flaggedBatches.length : 0; return <button key={key} type="button" role="tab" aria-selected={tab === key} className={`filter-pill ${tab === key ? 'active' : ''}`} onClick={() => { if (key === 'verifications') setStatusFilter('pending'); setTab(key); }}><span>{label}</span>{count > 0 && <span className="admin-tab-count" aria-label={`${count} items need review`}>{formatNumber(count)}</span>}</button>; })}<button type="button" className="secondary-button" onClick={() => load({ manual: true })} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button></div>
    {waking && <div className="alert-banner admin-wake-banner" role="status"><span>Waking up the server—retrying…</span><button className="secondary-button compact" onClick={() => load({ manual: true })} disabled={loading}>Retry now</button></div>}
    {error && <div className="alert-banner admin-error-banner" role="alert"><span>{error}</span><button className="secondary-button compact" onClick={() => load({ manual: true })} disabled={loading}>Retry</button></div>}
    {loading ? <AdminSkeleton /> : <>
      {tab === 'overview' && <>
        <section className="admin-kpi-grid">
          <article className="panel admin-kpi"><span>Total meals rescued</span><strong>{formatNumber(kpis.mealsSaved)} packs</strong><small className="admin-kpi-note admin-kpi-positive">+100% landfill diverted</small></article>
          <article className="panel admin-kpi"><span>Food waste diverted</span><strong>{formatNumber(kpis.foodDivertedKg, 1)} kg</strong><small className="admin-kpi-note">RA 9003 organic diversion tally</small></article>
          <article className="panel admin-kpi"><span>CO₂e prevented</span><strong>{formatNumber(kpis.co2PreventedKg, 1)} kg</strong><small className="admin-kpi-note">UNEP 1.25 kg CO₂e / pack factor</small></article>
          <button type="button" className={`panel admin-kpi admin-kpi-action ${pendingCount > 0 ? 'is-pending' : ''}`} disabled={pendingCount === 0} onClick={() => { setStatusFilter('pending'); setTab('verifications'); }}><span>Pending KYB approvals</span><strong>{formatNumber(pendingCount)}</strong><small className="admin-kpi-note">{pendingCount > 0 ? 'Review now →' : 'No applications waiting'}</small></button>
        </section>

        <section className="admin-intelligence-grid">
          <article className="panel admin-intelligence-map">
            <div className="admin-intelligence-heading"><div><p className="eyebrow">Municipal intelligence</p><h2>Iloilo food rescue & surplus map</h2><p className="panel-subtitle">Verified partner locations and rescue activity.</p></div><div className="admin-map-toggle" role="group" aria-label="Overview map display"><button type="button" className={overviewMapView === 'map' ? 'active' : ''} aria-pressed={overviewMapView === 'map'} onClick={() => setOverviewMapView('map')}>Heatmap & pins</button><button type="button" className={overviewMapView === 'grid' ? 'active' : ''} aria-pressed={overviewMapView === 'grid'} onClick={() => setOverviewMapView('grid')}>Barangay grid</button></div></div>
            {overviewMapView === 'map' ? <AdminMapBoundary fallback={<div className="admin-barangay-grid" role="status"><p className="admin-grid-note">Live map is unavailable right now. Iloilo rescue data remains available below.</p>{barangayRows.length ? barangayRows.map(row => <article key={row.key}><div><strong>{row.barangay}</strong><span>{row.municipality}</span></div><b>{formatNumber(row.foodDivertedKg, 1)} kg</b></article>) : <p className="admin-grid-note">No barangay activity has been recorded yet. The overview and export remain available.</p>}</div>}><div className="admin-command-map-wrap"><MapContainer center={focusedArea?.coordinates || ILOILO_CENTER} zoom={focusedArea?.coordinates ? 14 : 12} {...ILOILO_MAP_OPTIONS} scrollWheelZoom={false} className="admin-command-map"><OfflineIloiloLayer /><ReliableTileLayer /><RefreshOverviewMap /><FocusMapArea area={focusedArea} /><HotspotCircles features={features} /><MapPins features={features} /></MapContainer>{!features.length && <div className="admin-map-empty-note">No partner coordinates yet · showing the Iloilo offline guide</div>}</div></AdminMapBoundary> : <div className="admin-barangay-grid">{barangayRows.length ? barangayRows.map(row => <button type="button" className="admin-grid-cell" key={row.key} onClick={() => { setFocusedArea(row); setOverviewMapView('map'); }}><div><strong>{row.barangay}</strong><span>{row.municipality}</span></div><b>{formatNumber(row.foodDivertedKg, 1)} kg</b><div className="admin-grid-bar-track"><span style={{ width: `${Math.max(row.foodDivertedKg ? 7 : 0, row.foodDivertedKg / maxBarangayKg * 100)}%` }} /></div><small>{formatNumber(row.mealsSaved)} packs rescued · {activeBatchesAvailable ? formatNumber(row.activeStores) : '—'} active stores</small><span className="admin-grid-open">View on map →</span></button>) : <div className="admin-grid-empty"><h3>No barangay activity yet</h3><p>Rescue totals and verified storefronts will appear here as partners use the network.</p></div>}</div>}
            <div className="admin-map-legend"><span><i className="admin-legend-pin" /> Verified partner</span><span><i className="admin-legend-hotspot" /> Rescue hotspot</span><span>{formatNumber(features.length)} partner locations</span></div>
          </article>

          <aside className="admin-intelligence-side">
            <section className="panel admin-breakdown-card"><div className="admin-section-heading"><div><p className="eyebrow">Area performance</p><h2>Barangay impact breakdown</h2></div><span className="admin-count">Top {barangayRows.length}</span></div>{barangayRows.length ? <ol className="admin-breakdown-list">{barangayRows.map((row, index) => <li key={row.key}><div className="admin-breakdown-top"><span className="admin-breakdown-rank">{index + 1}</span><div><strong>{row.barangay}</strong><small>{row.municipality}</small></div><b>{formatNumber(row.foodDivertedKg, 1)} kg</b></div><div className="admin-grid-bar-track"><span style={{ width: `${Math.max(row.foodDivertedKg ? 7 : 0, row.foodDivertedKg / maxBarangayKg * 100)}%` }} /></div><small className="admin-breakdown-meta">{activeBatchesAvailable ? formatNumber(row.activeStores) : '—'} active stores · {formatNumber(row.mealsSaved)} packs rescued</small></li>)}</ol> : <div className="admin-grid-empty"><p>No barangay rescue records yet. The list fills as pickups are verified.</p></div>}</section>

            <section className="panel admin-action-card"><div><p className="eyebrow">For action</p><h2>Priority alerts</h2></div><ul className="admin-action-list"><li><span className={`admin-action-dot ${pendingCount ? 'urgent' : ''}`} /><div><strong>{pendingCount ? `${formatNumber(pendingCount)} merchant / NGO KYB ${pendingCount === 1 ? 'permit awaits' : 'permits await'} review` : 'No KYB permits awaiting review'}</strong><small>{pendingCount ? 'Account verification is needed before approved partners can post.' : 'Verification queue is clear.'}</small></div>{pendingCount > 0 && <button type="button" onClick={() => { setStatusFilter('pending'); setTab('verifications'); }}>Review</button>}</li><li><span className={`admin-action-dot ${safetyReviewCount ? 'urgent' : ''}`} /><div><strong>{safetyReviewCount ? `${formatNumber(safetyReviewCount)} listing${safetyReviewCount === 1 ? '' : 's'} need food-safety review` : '0 active food-safety alerts'}</strong><small>{safetyReviewCount ? 'Open Trust & Safety to inspect reported listings.' : 'No active food-safety reports require action.'}</small></div>{safetyReviewCount > 0 && <button type="button" onClick={() => setTab('flagged')}>Review</button>}</li></ul><div className="admin-export-action"><div><strong>Impact report</strong><small>Download current barangay totals as a CSV file.</small></div><button type="button" className="primary-button compact" onClick={exportLedger}>Export CSV</button></div></section>
          </aside>
        </section>
      </>}

      {tab === 'verifications' && <section className="panel"><div className="admin-ledger-heading"><div><h2>Partner documents & account status</h2><p className="panel-subtitle">Inspect permits, verify partners, and manage access.</p></div><span className="admin-count">{formatNumber(verificationCounts.all)} accounts</span></div>
        <div className="admin-status-filters" role="group" aria-label="Filter accounts by status">{[['pending', `Pending review (${formatNumber(verificationCounts.pending)})`], ['verified', `Verified (${formatNumber(verificationCounts.verified)})`], ['rejected-suspended', `Rejected / suspended (${formatNumber(verificationCounts.rejected)})`], ['all', `All accounts (${formatNumber(verificationCounts.all)})`]].map(([key, label]) => <button key={key} type="button" className={`filter-pill ${statusFilter === key ? 'active' : ''}`} aria-pressed={statusFilter === key} onClick={() => setStatusFilter(key)}>{label}</button>)}</div>
        <div className="admin-account-tools"><label className="field-label admin-account-search">Search partners<input className="field-input" type="search" value={accountSearch} onChange={event => setAccountSearch(event.target.value)} placeholder="Search store name, NGO, or barangay..." /></label><label className="field-label">Role<select className="field-input" value={roleFilter} onChange={event => setRoleFilter(event.target.value)}><option value="all">All Roles</option><option value="merchants">Merchants</option><option value="ngos">NGOs</option></select></label></div>
        {filteredAccounts.length ? <div className={`admin-account-columns ${roleFilter === 'all' ? '' : 'is-single'}`}>{[['merchant', 'Merchants'], ['ngo', 'NGOs & shelters']].filter(([role]) => roleFilter === 'all' || role === (roleFilter === 'merchants' ? 'merchant' : 'ngo')).map(([role, heading]) => { const rows = filteredAccounts.filter(user => (user?.role === 'ngo' ? 'ngo' : 'merchant') === role); return <section key={role} className="admin-account-column" aria-labelledby={`admin-column-${role}`}><h3 id={`admin-column-${role}`}>{heading} <span>{formatNumber(rows.length)}</span></h3>{rows.length ? <div className="admin-account-cards">{rows.map((user, index) => { const accountStatus = user?.verificationStatus || (user?.verified ? 'verified' : 'pending'); const name = user?.storeName || user?.organizationName || user?.name || 'Partner account'; const image = safeImageUrl(user?.storefrontPhotoUrl); return <article className="admin-account-card" key={user?.id || `account-${index}`}><div className="admin-account-card-head"><div className="admin-account-avatar">{image ? <img src={image} alt="" onError={event => { event.currentTarget.hidden = true; }} /> : <span>{String(name).trim().charAt(0).toUpperCase() || 'P'}</span>}</div><div className="admin-account-card-title"><strong>{name}</strong><div><span className="admin-role-tag">{user?.role === 'ngo' ? 'NGO / shelter' : 'Merchant'}</span><span className={`admin-status-badge ${accountStatus}`}>{statusLabel(accountStatus)}</span></div></div></div><div className="admin-account-card-meta"><span>{locationText(user?.barangay, 'General Area')}, {locationText(user?.municipality, 'Iloilo City')}</span><span>{user?.createdAt && Number.isFinite(new Date(user.createdAt).getTime()) ? `Registered ${new Date(user.createdAt).toLocaleDateString()}` : 'Registration date unavailable'}</span><strong>{formatNumber(user?.totalRescuesCompleted)} completed rescues</strong></div>{['rejected', 'suspended'].includes(accountStatus) && <p className="admin-account-reason"><span>{accountStatus === 'suspended' ? 'Suspension reason' : 'Rejection reason'}</span>{user?.rejectionReason || 'No reason was recorded.'}</p>}{['rejected', 'suspended'].includes(accountStatus) && !user?.hasVerificationDocument && <p className="admin-account-note">No permit on file, so it can’t be restored until the partner uploads one.</p>}<div className="admin-account-card-actions"><button type="button" className="secondary-button compact" onClick={() => { setSelected(user); setRejectionReason(''); }}>Inspect KYB Permit</button>{accountStatus === 'pending' && <><button type="button" className="primary-button compact" disabled={busy === user?.id || !user?.hasVerificationDocument} onClick={() => reviewApplicant('approve', user)}>{busy === user?.id ? 'Saving…' : 'Approve & Verify'}</button><button type="button" className="secondary-button compact admin-suspend-button" disabled={busy === user?.id} onClick={() => { setSelected(user); setRejectionReason(''); }}>Reject</button></>}{accountStatus === 'verified' && <button type="button" className="secondary-button compact admin-suspend-button" disabled={busy === user?.id} onClick={() => reviewApplicant('suspend', user)}>{busy === user?.id ? 'Saving…' : 'Suspend Account'}</button>}{['rejected', 'suspended'].includes(accountStatus) && <><button type="button" className="primary-button compact" disabled={busy === user?.id || !user?.hasVerificationDocument} onClick={() => reviewApplicant('approve', user)}>{busy === user?.id ? 'Saving…' : 'Re-Verify / Restore'}</button><button type="button" className="secondary-button compact admin-delete-button" disabled={busy === user?.id} onClick={() => requestDeletePartner(user)}>Delete account</button></>}</div></article>; })}</div> : <p className="admin-account-column-empty">No {role === 'ngo' ? 'NGOs or shelters' : 'merchants'} in this filter.</p>}</section>; })}</div> : <div className="empty-state"><h2>No matching partner accounts</h2><p>Adjust the status, search text, or role filter to see other applications.</p></div>}</section>}

      {tab === 'flagged' && <section className="panel">
        <div className="admin-ledger-heading"><div><h2>Trust, safety &amp; flagged listings</h2><p className="panel-subtitle">Review community reports and food-safety concerns before restoring a listing.</p></div><span className="admin-count">{formatNumber(flaggedBatches.length)} open reviews</span></div>
        <div className="admin-status-filters" role="group" aria-label="Filter flagged listings">{[['all', 'All reports'], ['community', 'Community reports'], ['safety', 'Food safety']].map(([key, label]) => <button key={key} type="button" className={'filter-pill ' + (flaggedFilter === key ? 'active' : '')} aria-pressed={flaggedFilter === key} onClick={() => setFlaggedFilter(key)}>{label}{key === 'safety' && safetyReviewCount > 0 ? ' (' + safetyReviewCount + ')' : ''}</button>)}</div>
        {filteredFlaggedBatches.length ? <div className="inventory-list">{filteredFlaggedBatches.map((batch, index) => <FlaggedListingCard key={batch?._id || ('flagged-' + index)} batch={batch} busy={busy === batch?._id} onReview={reviewFlag} />)}</div> : <div className="empty-state"><h2>{flaggedBatches.length ? 'No reports in this filter' : 'No flagged listings'}</h2><p>{flaggedBatches.length ? 'Choose another report type to review.' : 'Nothing hidden needs action.'}</p></div>}
      </section>}
      {tab === 'ledger' && <section className="panel"><div className="admin-ledger-heading"><div><h2>Barangay impact ledger</h2><p className="panel-subtitle">Completed rescues grouped by municipality and barangay.</p></div><div className="admin-ledger-actions"><label className="field-label">Municipality filter<select className="field-input" value={ledgerMunicipality} onChange={event => setLedgerMunicipality(event.target.value)}><option value="all">All municipalities</option>{[...new Set(menroStats.map(row => row?.municipality).filter(Boolean))].sort().map(municipality => <option key={municipality} value={municipality}>{municipality}</option>)}</select></label><button type="button" className="primary-button" onClick={() => exportLedger()}>Download CSV</button></div></div>{visibleLedger.length ? <div className="admin-table-wrap"><table className="admin-impact-table"><thead><tr><th>Municipality</th><th>Barangay</th><th>Completed rescues</th><th>Food diverted (kg)</th><th>CO₂e prevented (kg)</th></tr></thead><tbody>{visibleLedger.map((row, index) => <tr key={`${asText(row?.municipality, 'municipality')}-${asText(row?.barangay, 'barangay')}-${index}`}><td>{asText(row?.municipality)}</td><td>{asText(row?.barangay)}</td><td>{formatNumber(row?.mealsSaved)}</td><td>{formatNumber(row?.foodDivertedKg, 2)}</td><td>{formatNumber(row?.co2PreventedKg, 2)}</td></tr>)}</tbody><tfoot><tr><th colSpan="2">Total{ledgerMunicipality !== 'all' ? ` · ${ledgerMunicipality}` : ''}</th><th>{formatNumber(ledgerTotals.meals)} Rescues</th><th>{formatNumber(ledgerTotals.foodKg, 2)} kg</th><th>{formatNumber(ledgerTotals.co2Kg, 2)} kg CO₂e</th></tr></tfoot></table></div> : <div className="empty-state"><h2>No completed rescues yet</h2><p>Rescue totals will appear here after pickup passes are verified.</p></div>}</section>}


      {tab === 'leaderboard' && <div className="admin-partner-progress-grid"><PartnerProgressSection title="Top Merchants — Road to 50 Rescues" partners={asArray(leaderboard.merchants)} target={50} nameKey="storeName" busy={busy} onCertification={setCertification} onPreview={(partner, target) => setCertificatePartner({ partner, target })} /><PartnerProgressSection title="Top Verified NGOs — Road to 100 Rescues" partners={asArray(leaderboard.ngos)} target={100} nameKey="name" busy={busy} onCertification={setCertification} onPreview={(partner, target) => setCertificatePartner({ partner, target })} /></div>}
    </>}
    <VerificationDialog user={selected} documentUrl={documentUrl} rejectionReason={rejectionReason} setRejectionReason={setRejectionReason} busy={Boolean(busy === selected?.id)} onClose={() => { setSelected(null); setDocumentUrl(''); }} onDecision={reviewApplicant} onLocationCorrected={applicant => { if (applicant) setSelected(current => ({ ...current, ...applicant })); onNotice('Partner location corrected.'); void load(); }} />
    {certificatePartner && <div className="overlay admin-modal-overlay" role="presentation" onMouseDown={event => event.target === event.currentTarget && setCertificatePartner(null)}><section className="dialog admin-certificate-preview" role="dialog" aria-modal="true" aria-labelledby="certificate-preview-title"><button className="close-button" type="button" aria-label="Close certificate preview" onClick={() => setCertificatePartner(null)}>×</button><p className="eyebrow">SalbarKain · Iloilo zero-waste network</p><h2 id="certificate-preview-title">Certificate preview</h2><div className="admin-certificate-sheet"><span>VERIFIED COMMUNITY PARTNER</span><h3>Certified Zero-Waste Partner</h3><p>This recognizes</p><strong>{certificatePartner.partner?.storeName || certificatePartner.partner?.name || 'Verified partner'}</strong><p>for rescuing {formatNumber(certificatePartner.partner?.rescues)} food packs and diverting {formatNumber((Number(certificatePartner.partner?.rescues) || 0) * 0.5, 2)} kg of food from waste.</p><small>{locationText(certificatePartner.partner?.barangay, 'General Area')}, {locationText(certificatePartner.partner?.municipality, 'Iloilo City')} · Threshold {certificatePartner.target} packs</small></div><button type="button" className="secondary-button" onClick={() => setCertificatePartner(null)}>Close preview</button></section></div>}
    <ConfirmModal isOpen={Boolean(confirmation)} title={confirmation?.title || ''} message={confirmation?.message || ''} confirmLabel={confirmation?.confirmLabel} variant={confirmation?.variant || 'danger'} isLoading={confirmationBusy} confirmDisabled={Boolean(confirmation?.reasonLabel) && confirmReason.trim().length < 3} onConfirm={confirmAdminAction} onCancel={() => { if (!confirmationBusy) { setConfirmation(null); setConfirmReason(''); } }}>
      {confirmation?.reasonLabel && <label className="field-label confirm-modal-reason">{confirmation.reasonLabel}<textarea className="field-input" rows={3} maxLength={300} required value={confirmReason} onChange={event => setConfirmReason(event.target.value)} placeholder={confirmation.reasonPlaceholder} /><small>{confirmReason.trim().length < 3 ? 'At least 3 characters. Kept in the admin audit log.' : `${confirmReason.trim().length}/300 · Kept in the admin audit log.`}</small></label>}
    </ConfirmModal>
    <AccountSecurityCard email={session?.email} onSessionUpdate={onSessionUpdate} />
  </main>;
}
