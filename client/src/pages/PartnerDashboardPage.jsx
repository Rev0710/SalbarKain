import { useCallback, useEffect, useState } from 'react';
import { api } from '../utils/api.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import QrPassModal from '../components/QrPassModal.jsx';
import { getDeviceToken } from '../utils/identity.js';
import { InventorySkeletons } from '../components/LoadingSkeletons.jsx';
import ImpactHeatmap from '../components/ImpactHeatmap.jsx';
import ImpactExport from '../components/ImpactExport.jsx';
import WorkspaceMap from '../components/WorkspaceMap.jsx';
import NgoDashboard from './NgoDashboard.jsx';
import MerchantDashboard from './MerchantDashboard.jsx';
import { serverNow } from '../utils/serverClock.js';

function VerificationUploadPanel() {
  const [document, setDocument] = useState(null); const [storefront, setStorefront] = useState(null); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [done, setDone] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setError(''); setDone(false);
    if (!document) { setError('Choose a permit or organization verification document.'); return; }
    const form = new FormData(); form.append('verificationDoc', document); if (storefront) form.append('storefrontPhoto', storefront);
    setBusy(true);
    try { await api.patch('/auth/verification', form, { headers: { 'Content-Type': 'multipart/form-data' } }); }
    catch (err) { setError(err.response?.data?.message || 'Your verification documents could not be submitted.'); setBusy(false); return; }
    setDocument(null); setStorefront(null); setDone(true); setBusy(false);
    formElement.reset();
  }
  return <section className="panel verification-upload"><h2>Submit verification documents</h2><p className="panel-subtitle">For checking, a clear photo is okay. Upload a permit/organization document or any photo; an admin can review it.</p><form className="form-stack" onSubmit={submit}><label className="field-label">Permit / verification document<input className="field-input" type="file" accept="application/pdf,image/*" required onChange={e => setDocument(e.target.files?.[0] || null)} /></label><label className="field-label">Storefront photo <span className="form-note">Optional</span><input className="field-input" type="file" accept="image/*" onChange={e => setStorefront(e.target.files?.[0] || null)} /></label>{error && !done && <p className="form-error" role="alert">{error}</p>}{done && <p className="verified-badge" role="status">Documents submitted for review.</p>}<button className="primary-button" disabled={busy}>{busy ? 'Submitting…' : 'Submit for review'}</button></form></section>;
}

function AdminWorkspace({ onBrowse, onNotice }) {
  const [tab, setTab] = useState('applications'); const [applicants, setApplicants] = useState([]); const [flagged, setFlagged] = useState([]); const [selected, setSelected] = useState(null); const [documentUrl, setDocumentUrl] = useState(''); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState('');
  const reload = useCallback(async () => { setLoading(true); try { const [a, f] = await Promise.all([api.get('/admin/verifications'), api.get('/admin/flagged-batches')]); setApplicants(a.data.data.applicants || []); setFlagged(f.data.data.batches || []); } catch (err) { onNotice(err.response?.data?.message || 'Admin review data could not load.'); } finally { setLoading(false); } }, [onNotice]);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { let active = true; setDocumentUrl(''); if (selected?.hasVerificationDocument) api.get(`/admin/verifications/${selected.id}/document`).then(({ data }) => { if (active) setDocumentUrl(data.data.url); }).catch(() => { if (active) setDocumentUrl(''); }); return () => { active = false; }; }, [selected]);
  async function review(id, decision) { setBusy(id); try { await api.patch(`/admin/verifications/${id}`, { decision }); await reload(); setSelected(null); onNotice(decision === 'approve' ? 'Partner verified. Batch posting is now enabled.' : 'Application marked as rejected.'); } catch (err) { onNotice(err.response?.data?.message || 'The review could not be saved.'); } finally { setBusy(''); } }
  async function restore(id) { setBusy(id); try { await api.patch(`/admin/flagged-batches/${id}/restore`); await reload(); onNotice('Listing restored to the marketplace.'); } catch (err) { onNotice(err.response?.data?.message || 'The listing could not be restored.'); } finally { setBusy(''); } }
  return <main className="dashboard-shell"><div className="dashboard-heading"><div><p className="eyebrow">Admin workspace</p><h1>Partner and listing review</h1><p>Review permit documents and reports before they affect community access.</p></div><div className="flex gap-2"><ImpactExport onNotice={onNotice} /><button className="secondary-button" onClick={onBrowse}>View marketplace</button></div></div><div className="filter-row"><button className={`filter-pill ${tab === 'applications' ? 'active' : ''}`} onClick={() => setTab('applications')}>Verification queue ({applicants.length})</button><button className={`filter-pill ${tab === 'flagged' ? 'active' : ''}`} onClick={() => setTab('flagged')}>Flagged listings ({flagged.length})</button><button className="secondary-button" onClick={reload}>Refresh</button></div>{loading ? <section className="panel"><p>Loading review queue…</p></section> : tab === 'applications' ? <div className="admin-review-grid"><section className="panel"><h2>Applications</h2>{applicants.length ? applicants.map(user => <button key={user.id} className={`admin-applicant ${selected?.id === user.id ? 'selected' : ''}`} onClick={() => setSelected(user)}><strong>{user.storeName || user.organizationName}</strong><span>{user.role} · {user.verificationStatus}</span><small>{user.email}</small></button>) : <div className="empty-state"><h2>No applications to review</h2><p>New merchant and NGO applications will appear here.</p></div>}</section><section className="panel"><h2>Application details</h2>{!selected ? <p className="panel-subtitle">Select an applicant to review their details and submitted document.</p> : <><div className="admin-details"><div><strong>{selected.storeName || selected.organizationName}</strong><p>{selected.name} · {selected.role}</p><p>{selected.email} {selected.phone ? `· ${selected.phone}` : ''}</p><p>{selected.address}</p><p>{selected.barangay || "Unspecified"}, {selected.municipality || "Unspecified"}</p>{safeImageUrl(selected.storefrontPhotoUrl) && <img className="storefront-preview" src={safeImageUrl(selected.storefrontPhotoUrl)} alt="Submitted storefront" />}</div><div className="permit-viewer">{documentUrl ? <iframe title="Private verification document" src={documentUrl} /> : <p>{selected.hasVerificationDocument ? 'Opening private verification document…' : 'No permit document attached.'}</p>}</div></div>{!selected.hasVerificationDocument && <p className="form-note mt-3">Approval requires a permit or NGO verification document.</p>}<div className="flex gap-2 mt-4"><button className="primary-button" disabled={busy === selected.id || !selected.hasVerificationDocument} onClick={() => review(selected.id, 'approve')}>Approve</button><button className="secondary-button" disabled={busy === selected.id} onClick={() => review(selected.id, 'reject')}>Reject</button></div></>}</section></div> : <section className="panel"><h2>Listings hidden after three reports</h2>{flagged.length ? <div className="inventory-list">{flagged.map(batch => <article key={batch._id} className="inventory-row"><img src={safeImageUrl(batch.photoUrl) || '/demo-images/pandesal.svg'} alt="" /><div><h3>{batch.itemName}</h3><p>{batch.merchantId?.storeName || 'Local food partner'} · {batch.foodSafetyFlagged ? `${batch.spoilageReportCount} spoilage reports` : `${batch.reportCount} general reports`} · {batch.remainingQty} portions remaining</p></div><button className="secondary-button" disabled={busy === batch._id} onClick={() => restore(batch._id)}>Restore</button></article>)}</div> : <div className="empty-state"><h2>No flagged listings</h2><p>Listings reported by three unique devices appear here.</p></div>}</section>}</main>;
}

function NgoWorkspace({ session, onBrowse, onNotice, onSavePass, onPassStatusChange, onPassesChange }) {
  const [batches, setBatches] = useState([]); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [claiming, setClaiming] = useState(null);
  const [passes, setPasses] = useState(() => { try { return JSON.parse(localStorage.getItem('salbarkain_ngo_active_claims') || '[]').filter(pass => pass?.qrToken && pass.status === 'pending' && new Date(pass.pickupDeadline).getTime() > serverNow()); } catch { return []; } });
  const [openPass, setOpenPass] = useState(null);
  const [ngoStats, setNgoStats] = useState({ completedPacks: 0, activePasses: 0 });
  const reload = useCallback(async () => { setLoading(true); try { const { data } = await api.get('/batches', { params: { limit: 100 } }); setBatches((data.data.batches || []).filter(batch => batch.isDonationOnly || batch.ngoPriorityUntil && new Date(batch.ngoPriorityUntil).getTime() > serverNow())); setError(''); } catch (err) { setError(err.response?.data?.message || 'Donation batches could not load.'); } finally { setLoading(false); } }, []);
  useEffect(() => { reload(); }, [reload]);
  const refreshNgoStats = useCallback(async () => {
    try {
      const { data } = await api.get('/claims/ngo-stats');
      const payload = data?.data || {};
      setNgoStats({ completedPacks: Number(payload.completedPacks ?? payload.rescuedPacks) || 0, activePasses: Number(payload.activePasses) || 0 });
    } catch { /* Keep the latest known totals if the API is waking or temporarily offline. */ }
  }, []);
  useEffect(() => { void refreshNgoStats(); }, [refreshNgoStats]);
  useEffect(() => {
    localStorage.setItem('salbarkain_ngo_active_claims', JSON.stringify(passes));
    onPassesChange?.(passes);
  }, [passes, onPassesChange]);
  useEffect(() => {
    if (!passes.length) return undefined;
    let active = true;
    const verifyPasses = async () => {
      const settled = await Promise.all(passes.map(async pass => {
        if (new Date(pass.pickupDeadline).getTime() <= serverNow()) return { pass, status: 'expired' };
        if (!navigator.onLine) return { pass, status: 'pending' };
        try {
          const { data } = await api.get(`/claims/${encodeURIComponent(pass.qrToken)}/status`);
          return { pass, status: data?.data?.status || 'pending' };
        } catch { return { pass, status: 'pending' }; }
      }));
      if (!active) return;
      for (const row of settled) if (['completed', 'expired', 'recalled', 'cancelled'].includes(row.status)) handlePassStatus(row.pass, { status: row.status });
    };
    void verifyPasses();
    const timer = window.setInterval(verifyPasses, 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [passes]);
  function rememberPass(pass) { setPasses(current => [...current.filter(existing => existing.qrToken !== pass.qrToken), pass].slice(-3)); }
  function handlePassStatus(pass, result) {
    onPassStatusChange?.(result);
    if (result?.status === 'completed') void refreshNgoStats();
    if (['completed', 'expired', 'recalled', 'cancelled'].includes(result?.status)) setPasses(current => current.filter(item => item.qrToken !== pass.qrToken));
  }
  function startClaim(batch) { setClaiming(batch); }
  if (!(session.verificationStatus === 'verified' || session.verified)) return <main className="dashboard-shell"><div className="dashboard-heading"><div><p className="eyebrow">NGO and shelter workspace</p><h1>{session.organizationName || 'Community partner'}</h1><p>Verified organizations can reserve free donation-only food batches.</p></div><button className="secondary-button" onClick={onBrowse}>View marketplace</button></div><section className="panel max-w-2xl"><span className="verified-badge">Verification {session.verificationStatus === 'rejected' ? 'needs attention' : 'pending'}</span><h2 className="mt-4">Your organization is awaiting verification</h2><p className="panel-subtitle">Your account can browse the marketplace, but donation-only claims are enabled only after verification.</p><VerificationUploadPanel /></section><WorkspaceMap role="ngo" /></main>;
  return <main className="dashboard-shell"><div className="dashboard-heading"><div><p className="eyebrow">NGO and shelter workspace</p><h1>{session.organizationName || 'Community partner'}</h1><p>Reserve free surplus in bulk for your pantry, shelter, or community kitchen.</p></div><div className="flex gap-2"><span className="verified-badge">✓ Verified partner</span><button className="secondary-button" onClick={onBrowse}>Marketplace</button></div></div>
    <section className="ngo-impact-strip"><div><span>Community Hunger Hero</span><strong>{Math.min(ngoStats.completedPacks, 100)} / 100 packs</strong><div className="merchant-progress" role="progressbar" aria-label="Community Hunger Hero progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.min(ngoStats.completedPacks, 100)}><span style={{ width: `${Math.min(100, (ngoStats.completedPacks / 100) * 100)}%` }} /></div></div><span>{passes.length} / 3 active pickup passes</span></section>
    {passes.length > 0 && <section className="panel ngo-active-pass-panel"><h2>Active pickup passes</h2><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{passes.map(pass => <article key={pass.qrToken} className="ngo-pass-row"><div><strong>{pass.itemName}</strong><span>{pass.qty} packs · {pass.storeName}</span><code>{pass.qrToken}</code></div><button type="button" className="secondary-button compact" onClick={() => setOpenPass(pass)}>Show QR</button></article>)}</div></section>}
    <section className="panel"><h2>Donation &amp; NGO priority batches</h2><p className="panel-subtitle">Verified shelters may reserve full available quantities, including during the 15-minute priority window.</p>{loading ? <InventorySkeletons count={4} /> : error ? <div className="scanner-feedback error" role="alert">{error}<button className="text-button ml-2" onClick={reload}>Try again</button></div> : batches.length === 0 ? <div className="empty-state"><h2>No NGO batches available</h2><p>Check back as closing time approaches. Donations and priority releases will appear here.</p></div> : <div className="grid gap-3 md:grid-cols-2">{batches.map(batch => <div key={batch._id} className="ngo-batch"><img src={safeImageUrl(batch.photoUrl) || '/demo-images/pandesal.svg'} alt={batch.itemName} loading="lazy" /><div><h3>{batch.itemName}</h3><p>{batch.merchantId?.storeName || 'Local food partner'} · {batch.remainingQty} portions left</p><span className="verified-badge">{batch.isDonationOnly ? 'Free donation' : 'NGO priority'}</span></div><button className="claim-button" disabled={claiming?._id === batch._id || passes.length >= 3 || Number(batch.remainingQty) <= 0} onClick={() => startClaim(batch)}>{passes.length >= 3 ? '3 passes active' : 'Claim in bulk'}</button></div>)}</div>}</section><WorkspaceMap role="ngo" />{claiming && <NgoClaimDialog batch={claiming} session={session} onSavePass={pass => { rememberPass(pass); onSavePass?.(pass); }} onPassStatusChange={handlePassStatus} onClose={() => setClaiming(null)} onComplete={async result => { setClaiming(null); await reload(); if (result?.status === 'completed') onNotice('Donation pickup verified and recorded.'); }} />}{openPass && <QrPassModal pass={openPass} onStatusChange={status => handlePassStatus(openPass, status)} onClose={() => setOpenPass(null)} />}</main>;
}

function NgoClaimDialog({ batch, session, onClose, onComplete, onSavePass, onPassStatusChange }) {
  const [qty, setQty] = useState(1); const [name, setName] = useState(session.name || session.organizationName || ''); const [phone, setPhone] = useState(''); const [acknowledged, setAcknowledged] = useState(false); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [pass, setPass] = useState(null);
  async function submit(e) { e.preventDefault(); setBusy(true); setError(''); try { const { data } = await api.post('/claims', { batchId: batch._id, quantity: Math.max(1, Math.min(Number(batch.remainingQty) || 1, Number(qty) || 1)), buyerName: name, phone, deviceToken: getDeviceToken(), safetyAcknowledged: acknowledged }); const claim = data.data.claim; const saved = { id: claim.id, qrToken: claim.qrToken, batchId: claim.batchId, qty: claim.quantity || claim.qty, quantity: claim.quantity || claim.qty, priceAtClaim: claim.priceAtClaim, pickupDeadline: claim.pickupDeadline, status: claim.status, itemName: batch.itemName, storeName: batch.merchantId?.storeName, batch }; onSavePass?.(saved); setPass(saved); } catch (err) { setError(err.response?.data?.message || 'Donation claim could not be reserved.'); } finally { setBusy(false); } }
  if (pass) return <QrPassModal pass={pass} onStatusChange={result => onPassStatusChange?.(pass, result)} onClose={result => onComplete(result)} />;
  return <div className="overlay" role="presentation" onMouseDown={e => e.target === e.currentTarget && onClose()}><section className="dialog w-full max-w-md" role="dialog" aria-modal="true" aria-labelledby="ngo-claim-title"><button className="close-button" onClick={onClose} aria-label="Close">×</button><p className="eyebrow">Verified NGO claim</p><h2 id="ngo-claim-title" className="mt-2 text-2xl font-semibold">Reserve free portions</h2><p className="mt-2 text-sm text-muted">{batch.itemName} · {batch.merchantId?.storeName}</p><section className="food-safety-block"><h3>Storage and allergens</h3><p>{batch.storageType === 'room_temp_baked' ? 'Room Temp / Baked Goods' : 'Refrigerated / Cooked Meal'} · {batch.consumeWithin || 'Check pickup details'}{batch.safeUntil ? ` · Safe until ${new Date(batch.safeUntil).toLocaleString()}` : ''}</p>{batch.keyIngredients && <p>Key ingredients: {batch.keyIngredients}</p>}<div className="allergen-tags">{(batch.allergens?.length ? batch.allergens : ['Safety details unavailable']).map(tag => <span key={tag} className="allergen-tag">{tag}</span>)}</div></section><form className="mt-6 grid gap-4" onSubmit={submit}><label className="field-label">Bulk quantity<input className="field-input" type="number" min="1" max={batch.remainingQty} step="1" inputMode="numeric" value={qty} onChange={e => setQty(Math.max(1, Math.min(Number(batch.remainingQty) || 1, Number(e.target.value) || 1)))} /><small>Up to {batch.remainingQty} portions available.</small></label><label className="field-label">Pickup contact name<input className="field-input" required minLength="2" value={name} onChange={e => setName(e.target.value)} /></label><label className="field-label">Mobile number<input className="field-input" type="tel" required value={phone} onChange={e => setPhone(e.target.value)} /></label><label className="safety-acknowledgement"><input type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} required /><span>We reviewed the storage instructions and allergen tags.</span></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="primary-button w-full" disabled={busy || !acknowledged}>{busy ? 'Reserving…' : 'Reserve free donation'}</button></form></section></div>;
}

export default function PartnerDashboardPage(props) { const [heatmapOpen, setHeatmapOpen] = useState(false); return props.session.role === 'admin' ? <><AdminWorkspace {...props} /><details className="dashboard-shell heatmap-toggle" onToggle={event => setHeatmapOpen(event.currentTarget.open)}><summary>Open rescue and demand heatmap</summary>{heatmapOpen && <ImpactHeatmap />}</details></> : props.session.role === 'merchant' ? <MerchantDashboard {...props} /> : <NgoDashboard {...props} />; }
