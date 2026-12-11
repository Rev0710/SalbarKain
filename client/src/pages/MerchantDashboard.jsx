import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../utils/api.js';
import { formatCutoff } from '../utils/time.js';
import MerchantBatchForm from '../components/MerchantBatchForm.jsx';
import MerchantScanner from '../components/MerchantScanner.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';
import AccountSecurityCard from '../components/AccountSecurityCard.jsx';
import VerificationUploadPanel from '../components/VerificationUploadPanel.jsx';
import ReportProblemDialog from '../components/merchant/ReportProblemDialog.jsx';
import StandingPanel from '../components/merchant/StandingPanel.jsx';
import MyReportsLog from '../components/reports/MyReportsLog.jsx';
import Pager, { usePaged } from '../components/Pager.jsx';
import EditListingDialog from '../components/merchant/EditListingDialog.jsx';
import StoreAnalyticsPanel from '../components/merchant/StoreAnalyticsPanel.jsx';
import PaymentSettingsPanel from '../components/PaymentSettingsPanel.jsx';
import MerchantPaymentsPanel, { ReceiptViewer } from '../components/MerchantPaymentsPanel.jsx';
import { InventorySkeletons } from '../components/LoadingSkeletons.jsx';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { ILOILO_LOCALITIES } from '../utils/iloiloPlaces.js';
import { serverNow } from '../utils/serverClock.js';
import { Link, useSearchParams } from 'react-router-dom';
import { announceInboxChange, chatLink } from '../utils/inbox.js';
import usePullToRefresh from '../utils/usePullToRefresh.js';
import PullIndicator from '../components/PullIndicator.jsx';
import { MERCHANT_TABS, PartnerTabBar, WorkspaceTabs, workspaceTab } from '../components/WorkspaceNav.jsx';
import './PartnerWorkspace.css';

const ILOILO_MUNICIPALITIES = ILOILO_LOCALITIES;


function formatMoney(value) {
  return new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function countdown(deadline, now) {
  const remaining = Math.max(0, new Date(deadline).getTime() - now);
  const minutes = Math.floor(remaining / 60000);
  const seconds = Math.floor((remaining % 60000) / 1000);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

async function downloadCertificate(storeName, completedRescues) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  pdf.setFillColor(248, 250, 252);
  pdf.rect(0, 0, width, height, 'F');
  pdf.setDrawColor(21, 128, 61);
  pdf.setLineWidth(1.1);
  pdf.rect(12, 12, width - 24, height - 24);
  pdf.setTextColor(21, 128, 61);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.text('SALBARKAIN · ILOILO FOOD RESCUE', width / 2, 45, { align: 'center' });
  pdf.setTextColor(15, 23, 42);
  pdf.setFontSize(30);
  pdf.text('Zero-Waste Partner', width / 2, 68, { align: 'center' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(14);
  pdf.text('This certificate recognizes', width / 2, 87, { align: 'center' });
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(23);
  pdf.text(String(storeName || 'Local food partner').slice(0, 58), width / 2, 103, { align: 'center' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(13);
  pdf.text(`for completing ${completedRescues} food rescues and helping reduce surplus waste.`, width / 2, 119, { align: 'center' });
  pdf.setTextColor(100, 116, 139);
  pdf.setFontSize(11);
  pdf.text(`Issued ${new Date().toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' })}`, width / 2, 143, { align: 'center' });
  pdf.save('salbarkain-zero-waste-partner.pdf');
}

function StorefrontIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="storefront-placeholder-icon"><path d="M3 10.5 5 4h14l2 6.5"/><path d="M4 10v10h16V10M3 10.5a3 3 0 0 0 5 2.2 3 3 0 0 0 4 0 3 3 0 0 0 4 0 3 3 0 0 0 5-2.2M9 20v-5h6v5"/></svg>;
}

function StoreProfilePanel({ profile, onSaved, onSessionUpdate, completedRescues, onLogoPreviewChange }) {
  const [form, setForm] = useState({ storeName: '', category: 'bakery', municipality: 'Iloilo City', barangay: '', address: '', contactNumber: '', defaultClosingTime: '20:30', defaultOpeningTime: '', pickupInstructions: '', defaultAllergens: ['None / Allergen-Free'] });
  const [photo, setPhoto] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [photoPreview, setPhotoPreview] = useState('');

  useEffect(() => {
    if (!profile) return;
    const municipality = typeof profile.municipality === 'string' ? profile.municipality.trim() : '';
    const barangay = typeof profile.barangay === 'string' ? profile.barangay.trim() : '';
    const address = typeof profile.address === 'string' ? profile.address.trim() : '';
    setForm({ storeName: profile.storeName || profile.organizationName || '', category: profile.category || 'bakery', municipality: ILOILO_MUNICIPALITIES.includes(municipality) ? municipality : 'Iloilo City', barangay: /^unspecified$/i.test(barangay) ? '' : barangay, address: /^unspecified$/i.test(address) ? '' : address, contactNumber: profile.contactNumber || '', defaultClosingTime: profile.defaultClosingTime || '20:30', defaultOpeningTime: profile.defaultOpeningTime || '', pickupInstructions: profile.pickupInstructions || '', defaultAllergens: profile.defaultAllergens?.length ? profile.defaultAllergens : ['None / Allergen-Free'] });
  }, [profile]);
  useEffect(() => {
    if (!photo) { setPhotoPreview(''); onLogoPreviewChange?.(''); return undefined; }
    const url = URL.createObjectURL(photo); setPhotoPreview(url); onLogoPreviewChange?.(url);
    return () => URL.revokeObjectURL(url);
  }, [photo, onLogoPreviewChange]);

  function toggleDefaultAllergen(tag) {
    setForm(current => {
      if (tag === 'None / Allergen-Free') return { ...current, defaultAllergens: ['None / Allergen-Free'] };
      const selected = current.defaultAllergens.filter(value => value !== 'None / Allergen-Free');
      return { ...current, defaultAllergens: selected.includes(tag) ? selected.filter(value => value !== tag) : [...selected, tag] };
    });
  }

  async function save(event) {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    const body = new FormData();
    body.append('storeName', form.storeName.trim());
    body.append('category', form.category);
    body.append('municipality', form.municipality);
    body.append('barangay', form.barangay.trim());
    body.append('address', form.address.trim());
    body.append('contactNumber', form.contactNumber);
    body.append('defaultClosingTime', form.defaultClosingTime);
    body.append('defaultOpeningTime', form.defaultOpeningTime || '');
    body.append('pickupInstructions', form.pickupInstructions);
    body.append('defaultAllergens', JSON.stringify(form.defaultAllergens));
    if (photo) body.append('storefrontPhoto', photo);
    try {
      const { data } = await api.patch('/merchants/profile', body, { headers: { 'Content-Type': 'multipart/form-data' } });
      const updatedProfile = data?.data?.profile || data?.data?.user;
      onSaved(updatedProfile);
      onSessionUpdate?.(data?.data?.user || updatedProfile);
      setPhoto(null);
      setNotice('Store profile saved. New batch forms will use these defaults.');
    } catch (err) { setError(err.response?.data?.message || 'Store profile could not be saved.'); }
    finally { setSaving(false); }
  }

  const verified = profile?.verificationStatus === 'verified';
  // Store name and municipality are checked against the permit, so they lock once verified.
  const identityLocked = ['verified', 'suspended'].includes(profile?.verificationStatus);
  const municipalityLocked = identityLocked && ILOILO_MUNICIPALITIES.includes(String(profile?.municipality || '').trim());
  const verifyingOffice = 'SalbarKain Admin';
  const profileMunicipality = typeof profile?.municipality === 'string' && profile.municipality.trim() && !/^unspecified$/i.test(profile.municipality.trim()) && profile.municipality !== 'Iloilo Province' ? profile.municipality.trim() : 'Iloilo City';
  const profileBarangay = typeof profile?.barangay === 'string' && profile.barangay.trim() && !/^unspecified$/i.test(profile.barangay.trim()) ? profile.barangay.trim() : '';
  return <section className="panel merchant-profile-panel" aria-labelledby="merchant-profile-title">
    <div className="merchant-profile-heading"><div><p className="eyebrow">Store settings</p><h2 id="merchant-profile-title">Store Profile</h2><p className="panel-subtitle">Keep your pickup details current. Buyers see the contact and handoff instructions on their pass.</p></div><span className={`merchant-profile-status ${verified ? 'verified' : 'pending'}`}>{verified ? `Verified by ${verifyingOffice}` : 'Pending admin review'}</span></div>
    <aside className="merchant-profile-aside" aria-label="Your store at a glance">
      <div className="merchant-profile-identity">
      <div className="merchant-profile-photo">{safeImageUrl(photoPreview || profile?.storefrontPhotoUrl) ? <img src={safeImageUrl(photoPreview || profile?.storefrontPhotoUrl)} alt={profile?.organizationName || profile?.storeName || 'Store'} onError={event => { event.currentTarget.hidden = true; event.currentTarget.nextElementSibling.hidden = false; }} /> : null}<span className="storefront-icon-fallback" hidden={Boolean(safeImageUrl(photoPreview || profile?.storefrontPhotoUrl))}><StorefrontIcon /></span></div>
      <div className="merchant-profile-facts"><h3>{profile?.storeName || 'Your store'}</h3><p>{({ bakery: 'Bakery', eatery: 'Carinderia / Eatery', grocery: 'Minimart / Grocery', other: 'Other food partner' })[profile?.category] || 'Food partner'}</p><p>{[profileBarangay, profileMunicipality, 'Iloilo'].filter(Boolean).join(', ')}</p>{profile?.address && !/^\s*unspecified\s*$/i.test(profile.address) && <p>{profile.address}</p>}{profile?.verificationDocUrl && <a href={profile.verificationDocUrl} target="_blank" rel="noreferrer">View uploaded business permit ↗</a>}</div>
    </div>
      <div className="merchant-profile-recognition"><div className="merchant-recognition-top"><strong>Zero-Waste Partner</strong><span className="merchant-recognition-count"><b>{Math.min(50, completedRescues)}</b>/50 rescues</span></div><span className="merchant-recognition-note">{completedRescues >= 50 ? 'Certificate unlocked. Download it below.' : `${Math.max(0, 50 - completedRescues)} more verified ${50 - completedRescues === 1 ? 'pickup' : 'pickups'} to earn the certificate.`}</span><div className="merchant-progress" role="progressbar" aria-label="Zero-Waste Partner milestone progress" aria-valuemin="0" aria-valuemax="50" aria-valuenow={Math.min(50, completedRescues)}><span style={{ width: `${Math.min(100, completedRescues / 50 * 100)}%` }} /></div>{completedRescues >= 50 && <button type="button" className="secondary-button" onClick={() => downloadCertificate(profile?.storeName, completedRescues)}>Download Zero-Waste Storefront Certificate (PDF)</button>}</div>
    </aside>
    <form className="form-stack merchant-profile-form" onSubmit={save}>
      <label className="field-label">Store name<input className="field-input" type="text" minLength="2" maxLength="120" required disabled={identityLocked} value={form.storeName} onChange={event => setForm(current => ({ ...current, storeName: event.target.value }))} />{identityLocked && <span className="form-note">Locked after verification. Contact the SalbarKain admin team to change your store name or municipality.</span>}</label>
      <label className="field-label">Business category<select className="field-input" required value={form.category} onChange={event => setForm(current => ({ ...current, category: event.target.value }))}><option value="bakery">Bakery</option><option value="eatery">Carinderia / Eatery</option><option value="grocery">Minimart / Grocery</option><option value="other">Other food partner</option></select></label>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><label className="field-label">Municipality / City<select className="field-input" required disabled={municipalityLocked} value={form.municipality} onChange={event => setForm(current => ({ ...current, municipality: event.target.value }))}>{ILOILO_MUNICIPALITIES.map(municipality => <option key={municipality} value={municipality}>{municipality}</option>)}</select></label><label className="field-label">Barangay<input className="field-input" type="text" maxLength="100" value={form.barangay} onChange={event => setForm(current => ({ ...current, barangay: event.target.value }))} placeholder="e.g., Ungka, Jaro or Ungka I" /></label></div>
      <label className="field-label">Street / landmark address<input className="field-input" type="text" maxLength="300" required value={form.address} onChange={event => setForm(current => ({ ...current, address: event.target.value }))} placeholder="Street, building, or nearby landmark" /></label>
      <label className="field-label">Storefront photo<input className="field-input" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setPhoto(event.target.files?.[0] || null)} /><span className="form-note">JPG, PNG or WebP · up to 5 MB</span></label>
      <div className="field-row"><label className="field-label">Store contact number<input className="field-input" type="tel" maxLength="24" value={form.contactNumber} onChange={event => setForm(current => ({ ...current, contactNumber: event.target.value }))} placeholder="09XX XXX XXXX" /></label><label className="field-label">Opens at<input className="field-input" type="time" value={form.defaultOpeningTime} onChange={event => setForm(current => ({ ...current, defaultOpeningTime: event.target.value }))} /></label><label className="field-label">Closes at<input className="field-input" type="time" required value={form.defaultClosingTime} onChange={event => setForm(current => ({ ...current, defaultClosingTime: event.target.value }))} /></label></div>
      <p className="form-note">Buyers see “Open now” or “Closed” from these hours, and pickup cutoffs can’t be later than your closing time.</p>
      <label className="field-label">Pickup counter instructions<textarea className="field-input" rows="3" maxLength="240" value={form.pickupInstructions} onChange={event => setForm(current => ({ ...current, pickupInstructions: event.target.value }))} placeholder="e.g. Ask for the SalbarKain counter near the bread display" /></label>
      <fieldset className="allergen-picker"><legend>Default batch allergen notices</legend><div>{['None / Allergen-Free', 'Shrimp / Seafood', 'Peanuts / Tree Nuts', 'Dairy', 'Eggs', 'Gluten / Wheat', 'Pork (Non-Halal)'].map(tag => <button key={tag} type="button" aria-pressed={form.defaultAllergens.includes(tag)} className={`allergen-choice ${form.defaultAllergens.includes(tag) ? 'selected' : ''}`} onClick={() => toggleDefaultAllergen(tag)}>{tag}</button>)}</div><p className="form-note">These tags are preselected when you post a new batch.</p></fieldset>
      {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="verified-badge" role="status">{notice}</p>}
      <button className="primary-button" disabled={saving}>{saving ? 'Saving profile…' : 'Save store settings'}</button>
    </form>
    <PaymentSettingsPanel settings={profile?.paymentSettings} onSaved={paymentSettings => onSaved({ ...profile, paymentSettings })} />
    <AccountSecurityCard email={profile?.email} onSessionUpdate={onSessionUpdate} />

  </section>;
}

function ngoArea(ngo) {
  return [ngo.barangay, ngo.municipality].filter(Boolean).join(', ') || 'Iloilo';
}

function ngoReservation(batch, now) {
  const until = batch?.reservedUntil ? new Date(batch.reservedUntil).getTime() : 0;
  if (!batch?.reservedForNgoId || !until || until <= now) return null;
  return { name: batch.reservedForNgoId.organizationName || 'the chosen NGO', until };
}

// Verified NGOs a store can donate to, nearest first, with how busy they are.
function VerifiedNgoDirectory({ ngos, loading, error, onRetry }) {
  return <section className="panel merchant-ngo-directory" aria-labelledby="merchant-ngo-title">
    <div className="merchant-section-heading"><div><p className="eyebrow">Donation partners</p><h2 id="merchant-ngo-title">Verified NGOs &amp; shelters</h2><p className="panel-subtitle">Choose one when you post a donation, or tap “Donate to an NGO” on a live batch to send its remaining packs.</p></div><span className="merchant-queue-count">{ngos.length} verified</span></div>
    {loading ? <p className="panel-subtitle">Loading verified NGOs…</p> : error ? <div className="merchant-inline-error" role="alert">{error}<button type="button" className="text-button" onClick={onRetry}>Try again</button></div> : ngos.length === 0 ? <div className="merchant-queue-empty"><strong>No verified NGOs yet</strong><span>Donation-only batches still reach every NGO once one is verified.</span></div> : <ul className="merchant-ngo-list">{ngos.map(ngo => <li key={ngo.id} className="merchant-ngo-row">
      <div><strong>{ngo.organizationName}</strong><span>{ngoArea(ngo)}{Number.isFinite(ngo.distanceKm) ? ` · ${ngo.distanceKm} km away` : ''}</span>{ngo.about && <span className="merchant-ngo-about">{ngo.about}</span>}{ngo.contactNumber && <a className="merchant-ngo-contact" href={`tel:${ngo.contactNumber}`}>{ngo.contactNumber}</a>}</div>
      <div className="merchant-ngo-meta"><span className={ngo.activePasses >= 3 ? 'is-full' : ''}>{ngo.activePasses}/3 pickups in progress</span><small>{ngo.completedPacks} packs collected</small></div>
    </li>)}</ul>}
  </section>;
}

function DonateBatchDialog({ batch, ngos, busy, error, onCancel, onConfirm }) {
  const available = ngos.filter(ngo => ngo.activePasses < 3);
  const [ngoId, setNgoId] = useState(available[0]?.id || '');
  if (!batch) return null;
  return <div className="overlay" role="presentation" onMouseDown={event => event.target === event.currentTarget && !busy && onCancel()}>
    <section className="dialog merchant-donate-dialog" role="dialog" aria-modal="true" aria-labelledby="donate-title">
      <button type="button" className="close-button" aria-label="Close" disabled={busy} onClick={onCancel}>×</button>
      <p className="eyebrow">Donate remaining packs</p><h2 id="donate-title">{batch.itemName} · {batch.remainingQty} {batch.remainingQty === 1 ? 'pack' : 'packs'}</h2>
      <p className="panel-subtitle">The batch becomes a free donation held for the NGO you choose for 30 minutes (or until your cutoff). They claim it and show their pickup pass at your counter. If they don’t claim it in time, any verified NGO can.</p>
      {ngos.length === 0 ? <p className="alert-banner">No verified NGOs are available yet.</p> : <fieldset className="merchant-donate-options"><legend className="sr-only">Choose an NGO</legend>{ngos.map(ngo => <label key={ngo.id} className={`merchant-donate-option ${ngo.activePasses >= 3 ? 'is-disabled' : ''}`}><input type="radio" name="donate-ngo" value={ngo.id} checked={ngoId === ngo.id} disabled={ngo.activePasses >= 3} onChange={() => setNgoId(ngo.id)} /><span><strong>{ngo.organizationName}</strong><small>{ngoArea(ngo)}{Number.isFinite(ngo.distanceKm) ? ` · ${ngo.distanceKm} km` : ''} · {ngo.activePasses >= 3 ? 'At its 3-pickup limit' : `${ngo.activePasses}/3 pickups in progress`}</small></span></label>)}</fieldset>}
      <p className="form-note">Buyers who already reserved packs from this batch keep their reservations.</p>
      {error && <p className="alert-banner" role="alert">{error}</p>}
      <div className="admin-modal-actions"><button type="button" className="primary-button" disabled={busy || !ngoId} onClick={() => onConfirm(ngoId)}>{busy ? 'Donating…' : 'Donate to this NGO'}</button><button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button></div>
    </section>
  </div>;
}

// Heading for each workspace section. Switching sections moves focus here, so
// screen readers announce where you are. "hidden" keeps it for screen readers
// only, when the panel below already shows its own title.
function SectionHead({ title, intro, hidden = false, children }) {
  return <div className={hidden ? 'sr-only' : 'pw-section-head'}>
    <div><h2 id="pw-section-title" tabIndex={-1}>{title}</h2>{intro && <p>{intro}</p>}</div>
    {children && <div className="pw-section-aside">{children}</div>}
  </div>;
}

const INSIGHT_VIEWS = [['weekly', 'Weekly numbers'], ['reviews', 'Reviews'], ['history', 'Handoff log']];

export default function MerchantDashboard({ session, onBrowse, onNotice, onSessionUpdate }) {
  const [batches, setBatches] = useState([]);
  const [restockBatch, setRestockBatch] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [inventoryView, setInventoryView] = useState('active');
  const [loadingBatches, setLoadingBatches] = useState(true);
  const [batchError, setBatchError] = useState('');
  const [completedRescues, setCompletedRescues] = useState(0);
  const [revenueRecovered, setRevenueRecovered] = useState(0);
  const [queue, setQueue] = useState([]);
  const [queueError, setQueueError] = useState('');
  const [queueLoading, setQueueLoading] = useState(true);
  const [now, setNow] = useState(serverNow());
  const [profile, setProfile] = useState(null);
  const [logoPreview, setLogoPreview] = useState('');
  const [profileError, setProfileError] = useState('');
  // The section comes from the address (/workspace?tab=…) so the bottom bar,
  // the back button and links from the marketplace all land in the right place.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab') || '';
  // My reports is its own section, opened from the header, the bell or the menu (not a bottom-bar tab).
  const tab = requestedTab === 'reports' ? 'reports' : workspaceTab(MERCHANT_TABS, requestedTab);
  const [insightsView, setInsightsView] = useState(() => (['reviews', 'history'].includes(requestedTab) ? requestedTab : 'weekly'));
  useEffect(() => { if (['reviews', 'history'].includes(requestedTab)) setInsightsView(requestedTab); }, [requestedTab]);
  // Receipt opened from the pickup list.
  const [receiptClaim, setReceiptClaim] = useState(null);
  const [reviewsData, setReviewsData] = useState({ averageRating: 0, totalReviews: 0, reviews: [] });
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const [reviewsError, setReviewsError] = useState('');
  const [handoffHistory, setHandoffHistory] = useState([]);
  const [historyError, setHistoryError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(false);
  // Standing from the server (confirmed reports, pauses, team messages). Its
  // status is fresher than the session's: a pause can start or end while signed in.
  const [standing, setStanding] = useState(null); const [standingLoading, setStandingLoading] = useState(true); const [standingError, setStandingError] = useState('');
  const reloadStanding = useCallback(() => api.get('/reports/mine')
    .then(({ data }) => { setStanding(data?.data || null); setStandingError(''); })
    .catch(err => setStandingError(err.response?.data?.message || 'Your account standing could not load.'))
    .finally(() => setStandingLoading(false)), []);
  useEffect(() => { void reloadStanding(); }, [reloadStanding]);
  const [problemOpen, setProblemOpen] = useState(false);
  const historyPages = usePaged(handoffHistory, 10);
  const reviewPages = usePaged(reviewsData?.reviews, 6);
  // The store answers a message from the team (on its own report or about a listing).
  const replyToTeam = useCallback(async (reportId, body) => {
    await api.post(`/reports/mine/${encodeURIComponent(reportId)}/reply`, { body });
    await reloadStanding();
  }, [reloadStanding]);
  // A late buyer: the store can give 15 more minutes (up to an hour), within closing and cutoff times.
  const [extendBusy, setExtendBusy] = useState('');
  async function giveMoreTime(claim) {
    if (extendBusy) return;
    setExtendBusy(claim.id);
    try {
      const { data } = await api.post(`/claims/merchant/${encodeURIComponent(claim.id)}/extend`);
      onNotice?.(data?.message || `${claim.buyerName} has 15 more minutes.`);
      await reloadQueue();
    } catch (error) {
      onNotice?.(error.response?.data?.message || 'More time could not be added. Try again.');
    } finally { setExtendBusy(''); }
  }
  // Opening My reports marks the team's answers as seen on the server. The ones
  // that were new stay marked "New answer" until the store leaves the section.
  const [visitNewIds, setVisitNewIds] = useState(null);
  useEffect(() => {
    if (tab !== 'reports') { setVisitNewIds(null); return; }
    void reloadStanding();
  }, [tab, reloadStanding]);
  useEffect(() => {
    if (tab !== 'reports' || visitNewIds || !standing) return;
    const ids = (standing.reports || []).filter(report => report.unseen).map(report => report.id);
    setVisitNewIds(ids);
    if (ids.length) api.post('/reports/mine/seen').then(() => { announceInboxChange(); void reloadStanding(); }).catch(() => {});
  }, [tab, standing, visitNewIds, reloadStanding]);
  const newAnswers = tab === 'reports' ? 0 : Number(standing?.counts?.unseen) || 0;
  const reportsView = useMemo(() => {
    if (!standing || !visitNewIds) return standing;
    const fresh = new Set(visitNewIds);
    return { ...standing, reports: (standing.reports || []).map(report => ({ ...report, unseen: fresh.has(report.id) })), counts: { ...(standing.counts || {}), unseen: fresh.size } };
  }, [standing, visitNewIds]);
  const accountStatus = standing?.standing?.status || session.verificationStatus || (session.verified ? 'verified' : 'pending');
  const isVerified = accountStatus === 'verified' || (!standing && session.verified === true);
  const [ngos, setNgos] = useState([]);
  const [ngosLoading, setNgosLoading] = useState(false);
  const [ngosError, setNgosError] = useState('');
  const [donateBatch, setDonateBatch] = useState(null);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [editTarget, setEditTarget] = useState(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const [donateBusy, setDonateBusy] = useState(false);
  const [donateError, setDonateError] = useState('');

  const reloadNgos = useCallback(async () => {
    if (!isVerified) return;
    setNgosLoading(true);
    try {
      const { data } = await api.get('/merchants/ngos');
      setNgos(Array.isArray(data?.data?.ngos) ? data.data.ngos : []);
      setNgosError('');
    } catch (err) { setNgosError(err.response?.data?.message || 'Verified NGOs could not load.'); }
    finally { setNgosLoading(false); }
  }, [isVerified]);

  const reloadBatches = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoadingBatches(true);
    try {
      const { data } = await api.get('/batches/mine');
      setBatches(Array.isArray(data?.data?.batches) ? data.data.batches : []);
      setBatchError('');
    } catch (err) {
      setBatchError(err.response?.data?.message || 'Your batches could not load.');
    } finally {
      setLoadingBatches(false);
    }
  }, []);

  const reloadQueue = useCallback(async () => {
    if (!isVerified) {
      setQueue([]);
      setQueueLoading(false);
      return;
    }
    try {
      const { data } = await api.get('/claims/merchant-active');
      setQueue(Array.isArray(data?.data?.claims) ? data.data.claims : []);
      setQueueError('');
    } catch (err) {
      setQueueError(err.response?.data?.message || 'Reservations could not load.');
    } finally {
      setQueueLoading(false);
    }
  }, [isVerified]);

  const reloadImpact = useCallback(async () => {
    if (!isVerified) return;
    try {
      const { data } = await api.get('/claims/merchant-impact');
      setCompletedRescues(Number(data?.data?.completedRescues) || 0);
      setRevenueRecovered(Number(data?.data?.revenueRecovered) || 0);
    } catch {
      setCompletedRescues(0);
      setRevenueRecovered(0);
    }
  }, [isVerified]);

  const reloadReviews = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setReviewsLoading(true);
    try {
      const { data } = await api.get('/merchants/reviews');
      setReviewsData({ averageRating: Number(data?.data?.averageRating) || 0, totalReviews: Number(data?.data?.totalReviews) || 0, reviews: Array.isArray(data?.data?.reviews) ? data.data.reviews : [] });
      setReviewsError('');
    } catch (err) { setReviewsError(err.response?.data?.message || 'Customer reviews could not load.'); }
    finally { setReviewsLoading(false); }
  }, []);
  const reloadHandoffHistory = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setHistoryLoading(true);
    try { const { data } = await api.get('/claims/merchant-history'); setHandoffHistory(Array.isArray(data?.data?.claims) ? data.data.claims : []); setHistoryError(''); }
    catch (err) { setHistoryError(err.response?.data?.message || 'Completed pickup logs could not load.'); }
    finally { setHistoryLoading(false); }
  }, []);

  useEffect(() => { void reloadBatches(); }, [reloadBatches]);
  useEffect(() => { void reloadNgos(); }, [reloadNgos]);
  const reloadProfile = useCallback(() => api.get('/merchants/profile')
    .then(({ data }) => { setProfile(data?.data?.profile || null); setProfileError(''); })
    .catch(err => setProfileError(err.response?.data?.message || 'Store profile could not load.')), []);
  useEffect(() => { void reloadProfile(); }, [reloadProfile]);
  useEffect(() => {
    void reloadQueue();
    const timer = window.setInterval(() => void reloadQueue(), 20_000);
    return () => window.clearInterval(timer);
  }, [reloadQueue]);
  useEffect(() => { void reloadImpact(); }, [reloadImpact]);
  useEffect(() => { if (tab === 'insights' && insightsView === 'reviews') void reloadReviews(); }, [tab, insightsView, reloadReviews]);
  useEffect(() => { if (tab === 'insights' && insightsView === 'history') void reloadHandoffHistory(); }, [tab, insightsView, reloadHandoffHistory]);
  // A new section starts at the top, with focus on its heading.
  const firstSection = useRef(true);
  useEffect(() => {
    if (firstSection.current) { firstSection.current = false; return; }
    window.scrollTo({ top: 0 });
    document.getElementById('pw-section-title')?.focus({ preventScroll: true });
  }, [tab]);
  // Pull down at the top (or keep scrolling up) to refresh, like the buyer side.
  const [refreshKey, setRefreshKey] = useState(0);
  const pull = usePullToRefresh(async () => {
    setRefreshKey(key => key + 1);
    await Promise.all([
      reloadQueue(), reloadImpact(), reloadBatches({ quiet: true }), reloadNgos(),
      tab === 'insights' && insightsView === 'reviews' ? reloadReviews({ quiet: true }) : null,
      tab === 'insights' && insightsView === 'history' ? reloadHandoffHistory({ quiet: true }) : null,
      tab === 'store' ? reloadProfile() : null,
      reloadStanding(),
    ]);
  });
  useEffect(() => {
    const timer = window.setInterval(() => setNow(serverNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const activeBatches = useMemo(() => batches.filter(batch =>
    ['active', 'sold_out'].includes(batch.status)
    && new Date(batch.expiresAt).getTime() > now
    && new Date(batch.safeUntil || batch.expiresAt).getTime() > now,
  ), [batches, now]);
  // Closed listings: Expired until the store removes them; Removed holds what was
  // taken off early and what the store tidied away.
  const isClosed = batch => ['expired', 'withdrawn'].includes(batch.status) || new Date(batch.expiresAt).getTime() <= now || new Date(batch.safeUntil || batch.expiresAt).getTime() <= now;
  const expiredBatches = useMemo(() => batches.filter(batch => isClosed(batch) && batch.status !== 'withdrawn' && !batch.archivedAt), [batches, now]);
  const removedBatches = useMemo(() => batches.filter(batch => batch.status === 'withdrawn' || (batch.archivedAt && isClosed(batch))), [batches, now]);
  const activePacks = activeBatches.reduce((total, batch) => total + Math.max(0, Number(batch.remainingQty) || 0), 0);
  const [inventorySort, setInventorySort] = useState('newest');
  const [inventoryPage, setInventoryPage] = useState(1);
  const [archiveBusy, setArchiveBusy] = useState('');
  const [clearConfirm, setClearConfirm] = useState(false);
  const INVENTORY_PAGE = 5;
  const sortedBatches = useMemo(() => {
    const list = [...(inventoryView === 'active' ? activeBatches : inventoryView === 'removed' ? removedBatches : expiredBatches)];
    const stamp = batch => new Date(batch.createdAt || batch.expiresAt).getTime();
    if (inventorySort === 'oldest') list.sort((a, b) => stamp(a) - stamp(b));
    else if (inventorySort === 'name') list.sort((a, b) => String(a.itemName).localeCompare(String(b.itemName)));
    else if (inventorySort === 'ending' && inventoryView === 'active') list.sort((a, b) => new Date(a.expiresAt) - new Date(b.expiresAt));
    else list.sort((a, b) => stamp(b) - stamp(a));
    return list;
  }, [inventoryView, inventorySort, activeBatches, expiredBatches, removedBatches]);
  const inventoryPages = Math.max(1, Math.ceil(sortedBatches.length / INVENTORY_PAGE));
  const currentInventoryPage = Math.min(inventoryPage, inventoryPages);
  const listedBatches = sortedBatches.slice((currentInventoryPage - 1) * INVENTORY_PAGE, currentInventoryPage * INVENTORY_PAGE);
  function showInventory(view) { setInventoryView(view); setInventoryPage(1); setClearConfirm(false); }
  async function setArchived(batch, archived) {
    if (archiveBusy) return;
    setArchiveBusy(batch._id);
    try {
      await api.patch(`/batches/${encodeURIComponent(batch._id)}/archive`, { archived });
      setBatches(current => current.map(item => (item._id === batch._id ? { ...item, archivedAt: archived ? new Date().toISOString() : null } : item)));
      onNotice?.(archived ? `${batch.itemName} moved to Removed.` : `${batch.itemName} is back in Expired.`);
    } catch (error) {
      onNotice?.(error.response?.data?.message || 'That listing could not be moved. Try again.');
    } finally { setArchiveBusy(''); }
  }
  async function removeAllExpired() {
    if (archiveBusy) return;
    setArchiveBusy('all');
    try {
      const { data } = await api.post('/batches/archive-expired');
      const stamp = new Date().toISOString();
      setBatches(current => current.map(item => (isClosed(item) && item.status !== 'withdrawn' && !item.archivedAt ? { ...item, archivedAt: stamp } : item)));
      onNotice?.(`${data?.data?.archived ?? 'All'} expired ${data?.data?.archived === 1 ? 'listing' : 'listings'} moved to Removed.`);
      setInventoryPage(1); setClearConfirm(false);
    } catch (error) {
      onNotice?.(error.response?.data?.message || 'Expired listings could not be moved. Try again.');
    } finally { setArchiveBusy(''); }
  }
  const milestoneProgress = Math.min(100, (completedRescues / 50) * 100);

  async function createBatch(form) {
    await api.post('/batches', form, { headers: { 'Content-Type': 'multipart/form-data' } });
    setRestockBatch(null);
    setPreviewUrl('');
    await reloadBatches();
    onNotice?.('Your surplus batch is live on the marketplace.');
  }

  async function confirmRemoval() {
    if (!removeTarget) return;
    setRemoveBusy(true); setRemoveError('');
    try {
      const { data } = await api.delete(`/batches/${encodeURIComponent(removeTarget._id)}`);
      const cancelled = Number(data?.data?.cancelledPasses) || 0;
      setRemoveTarget(null);
      await reloadBatches();
      onNotice?.(cancelled > 0
        ? `${removeTarget.itemName} was removed. ${cancelled} waiting pickup ${cancelled === 1 ? 'pass was' : 'passes were'} cancelled.`
        : `${removeTarget.itemName} was removed from the marketplace.`);
    } catch (err) { setRemoveError(err.response?.data?.message || 'This batch could not be removed. Try again.'); }
    finally { setRemoveBusy(false); }
  }

  async function confirmDonation(ngoId) {
    if (!donateBatch) return;
    setDonateBusy(true); setDonateError('');
    try {
      const { data } = await api.post(`/batches/${encodeURIComponent(donateBatch._id)}/donate`, { ngoId });
      const name = data?.data?.batch?.reservedForNgo?.organizationName || 'the NGO';
      setDonateBatch(null);
      await Promise.all([reloadBatches(), reloadNgos()]);
      onNotice?.(`Donated to ${name}. It is held for them for up to 30 minutes.`);
    } catch (err) { setDonateError(err.response?.data?.message || 'This batch could not be donated.'); }
    finally { setDonateBusy(false); }
  }

  function chooseRestock(batch) {
    setRestockBatch(batch);
    setPreviewUrl(typeof batch.photoUrl === 'string' ? batch.photoUrl.trim() : '');
    document.getElementById('merchant-batch-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function exportHandoffHistory() {
    const columns = ['Buyer Name', 'Pickup Code', 'Item', 'Quantity', 'Amount Collected', 'Verified At'];
    const escape = value => { const safe = String(value ?? '').replace(/^[\s]*([=+@-])/, "'$1"); return `"${safe.replace(/"/g, '""')}"`; };
    const rows = [columns, ...handoffHistory.map(row => [row.buyerName, row.pickupCodeHint || '', row.itemName, row.quantity, row.isDonationOnly || Number(row.totalPrice) === 0 ? 'Free NGO' : Number(row.totalPrice || 0).toFixed(2), new Date(row.completedAt).toLocaleString()])];
    const blob = new Blob([rows.map(row => row.map(escape).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = 'salbarkain-completed-handoffs.csv'; link.click(); URL.revokeObjectURL(url);
  }

  const proofsToCheck = queue.filter(claim => claim.paymentStatus === 'proof_submitted').length;
  const badges = { counter: queue.length, payments: proofsToCheck };
  const storeName = profile?.storeName || session.storeName || 'Your store';
  const storePlace = [profile?.barangay, profile?.municipality].map(value => (typeof value === 'string' ? value.trim() : '')).filter(value => value && !/^unspecified$/i.test(value) && value !== 'Iloilo Province').join(', ');
  const logoUrl = safeImageUrl(logoPreview || profile?.storefrontPhotoUrl);
  const pausedUntil = standing?.standing?.pausedByReports && standing?.standing?.suspendedUntil ? new Date(standing.standing.suspendedUntil).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  const verificationBanner = !isVerified && <div className={`alert-banner verification-banner ${accountStatus === 'suspended' ? 'is-paused' : ''}`} role={accountStatus === 'suspended' ? 'status' : undefined}>{accountStatus === 'suspended'
    ? pausedUntil
      ? <><strong>Your store is paused until {pausedUntil}.</strong> {standing.standing.confirmedReports} reports were confirmed by the admin team, so your listings are off the marketplace. Posting opens again on its own when the pause ends. <button type="button" className="text-button" onClick={() => setSearchParams({ tab: 'store' })}>See account standing</button></>
      : <><strong>Your store is suspended by the admin team.</strong> Check your notifications for the reason, or use Report a problem to reach the team.</>
    : <><strong>Verification {accountStatus === 'rejected' ? 'needs attention' : 'pending'}.</strong> {accountStatus === 'rejected' ? 'The review team couldn’t approve your documents. Upload a clearer permit below.' : 'You sent your permit when you applied. Your listing and pickup tools unlock after the review team approves your account.'}</>}</div>;

  return <main className="dashboard-shell merchant-dashboard pw">
    <PullIndicator {...pull} label="Updating your workspace" />
    <header className="pw-head">
      <div className="pw-head-id">
        <div className="pw-avatar merchant-heading-logo">{logoUrl ? <><img src={logoUrl} alt="" onError={event => { event.currentTarget.hidden = true; event.currentTarget.nextElementSibling.hidden = false; }} /><span className="storefront-icon-fallback" hidden><StorefrontIcon /></span></> : <span className="storefront-icon-fallback"><StorefrontIcon /></span>}</div>
        <div className="pw-head-copy">
          <p className="pw-kicker">Merchant workspace</p>
          <h1>{storeName}</h1>
          <p className="pw-head-meta"><span className={`pw-status ${isVerified ? 'is-ok' : accountStatus === 'suspended' ? 'is-paused' : 'is-waiting'}`}>{isVerified ? 'Verified store' : accountStatus === 'suspended' ? (pausedUntil ? `Paused until ${pausedUntil}` : 'Suspended') : accountStatus === 'rejected' ? 'Needs attention' : 'Verification pending'}</span>{storePlace && <span>{storePlace}</span>}</p>
        </div>
      </div>
      <div className="pw-head-actions"><Link to="/workspace?tab=reports" className={`secondary-button pw-head-action ${tab === 'reports' ? 'is-current' : ''}`} aria-current={tab === 'reports' ? 'page' : undefined} aria-label={newAnswers ? `My reports, ${newAnswers} new ${newAnswers === 1 ? 'answer' : 'answers'}` : 'My reports'}>My reports{newAnswers > 0 && <span className="pw-head-badge" aria-hidden="true">{newAnswers}</span>}</Link><button type="button" className="secondary-button pw-head-action" onClick={() => setProblemOpen(true)}>Report a problem</button><button type="button" className="secondary-button pw-head-action" onClick={onBrowse}>View marketplace</button></div>
    </header>

    <WorkspaceTabs label="Merchant workspace" tabs={MERCHANT_TABS} current={tab} badges={badges} />

    {tab === 'reports' ? <section className="pw-section" aria-labelledby="pw-section-title">
      <SectionHead title="My reports" intro="Problems you reported to the SalbarKain team, where each one stands, and the team’s answers. To send a new one, use Report a problem at the top." />
      <MyReportsLog kind="system" data={reportsView} loading={standingLoading} error={standingError} onRetry={() => { setStandingLoading(true); void reloadStanding(); }} onReportProblem={() => setProblemOpen(true)} onReply={replyToTeam} />
    </section> : tab === 'payments' ? <section className="pw-section" aria-labelledby="pw-section-title">
      <SectionHead title="Payments" hidden />
      <MerchantPaymentsPanel onChanged={() => void reloadQueue()} refreshKey={refreshKey} />
    </section> : tab === 'insights' ? <section className="pw-section" aria-labelledby="pw-section-title">
      <SectionHead title="Insights" intro="How your listings do, what buyers say, and every pickup you verified." />
      <div className="pw-segment" role="group" aria-label="Choose what to see">{INSIGHT_VIEWS.map(([value, label]) => <button key={value} type="button" aria-pressed={insightsView === value} className={insightsView === value ? 'is-current' : ''} onClick={() => setInsightsView(value)}>{label}</button>)}</div>
      {insightsView === 'weekly' ? <StoreAnalyticsPanel refreshKey={refreshKey} /> : insightsView === 'history' ? <section className="panel" aria-labelledby="merchant-handoff-history-title"><div className="merchant-queue-heading"><div><h3 id="merchant-handoff-history-title">Completed handoffs</h3><p className="panel-subtitle">A permanent record of pickups verified by your store.</p></div><button type="button" className="primary-button compact" disabled={!handoffHistory.length} onClick={exportHandoffHistory}>Export CSV</button></div>{historyLoading ? <p className="panel-subtitle">Loading completed pickups…</p> : historyError ? <div className="merchant-inline-error" role="alert">{historyError}<button type="button" className="text-button" onClick={() => void reloadHandoffHistory()}>Try again</button></div> : handoffHistory.length ? <div className="admin-table-wrap pw-table-wrap" tabIndex={0} role="region" aria-label="Completed handoffs"><table className="admin-impact-table"><thead><tr><th>Buyer</th><th>Pickup code</th><th>Item &amp; quantity</th><th>Amount collected</th><th>Verified date &amp; time</th></tr></thead><tbody>{historyPages.rows.map(row => <tr key={row.id}><td>{row.buyerName}</td><td><code>{row.pickupCodeHint}</code>{row.needsLguReview && <small className="block pw-review-note">Admin review</small>}</td><td>{row.itemName} · {row.quantity}</td><td>{row.isDonationOnly ? 'Free NGO' : formatMoney(row.totalPrice)}</td><td>{new Date(row.completedAt).toLocaleString('en-PH')}</td></tr>)}</tbody></table></div> : null}{!historyLoading && !historyError && handoffHistory.length ? <Pager paged={historyPages} label="Handoff pages" noun="pickups" /> : !historyLoading && !historyError ? <div className="merchant-queue-empty"><strong>No completed pickups yet</strong><span>Verified handoffs will be recorded here.</span></div> : null}</section> : <section className="panel merchant-customer-reviews" aria-labelledby="merchant-reviews-title">
        <div className="merchant-queue-heading"><div><h3 id="merchant-reviews-title">Customer reviews</h3><p className="panel-subtitle">Feedback from buyers whose pickup was confirmed at your counter.</p></div></div>
        <div className="merchant-reviews-summary"><strong>★ {reviewsData.averageRating.toFixed(1)}</strong><span>average from {reviewsData.totalReviews} {reviewsData.totalReviews === 1 ? 'review' : 'reviews'}</span></div>
        {reviewsLoading ? <p className="panel-subtitle">Loading customer feedback…</p> : reviewsError ? <div className="merchant-inline-error" role="alert">{reviewsError}<button className="text-button" onClick={() => void reloadReviews()}>Try again</button></div> : reviewsData.reviews.length === 0 ? <div className="merchant-queue-empty"><strong>No reviews yet</strong><span>After a verified pickup, buyers can rate their food and counter experience.</span></div> : <><div className="merchant-review-list">{reviewPages.rows.map(review => <article className="merchant-review-card" key={review.id}><div className="merchant-review-topline"><strong>{review.buyerFirstName}</strong><span className="merchant-review-stars" role="img" aria-label={`${review.rating} out of 5 stars`}>{'★'.repeat(review.rating)}{'☆'.repeat(5 - review.rating)}</span></div><div className="merchant-review-meta">{review.itemName} · {new Date(review.reviewedAt).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' })}</div><p className="merchant-review-comment">{review.reviewComment || 'Rating submitted without a written comment.'}</p></article>)}</div><Pager paged={reviewPages} label="Review pages" noun="reviews" /></>}
      </section>}
    </section> : tab === 'store' ? <section className="pw-section" aria-labelledby="pw-section-title">
      <SectionHead title="Store" hidden />
      {profileError && <div className="alert-banner" role="alert">{profileError} <button type="button" className="text-button" onClick={() => void reloadProfile()}>Try again</button></div>}
      <StandingPanel data={standing} loading={standingLoading} error={standingError} onRetry={() => { setStandingLoading(true); void reloadStanding(); }} onReply={replyToTeam} />
      <StoreProfilePanel profile={profile} onSaved={setProfile} onSessionUpdate={onSessionUpdate} completedRescues={completedRescues} onLogoPreviewChange={setLogoPreview} />
    </section> : tab === 'listings' ? <section className="pw-section" aria-labelledby="pw-section-title">
      <SectionHead title="Listings" intro="Post tonight’s surplus and manage what’s live on the marketplace."><span className="pw-chip">{activeBatches.length} live</span></SectionHead>
      {verificationBanner}
      <div className="merchant-work-grid">
        <div id="merchant-batch-form"><MerchantBatchForm onCreated={createBatch} onNotice={onNotice} disabled={!isVerified} restockBatch={restockBatch} previewUrl={previewUrl} storeProfile={profile} ngos={ngos} /></div>
        <section className="panel merchant-inventory-panel" aria-labelledby="merchant-inventory-title">
          <div className="merchant-inventory-heading"><div><h3 id="merchant-inventory-title">Your listed batches</h3><p className="panel-subtitle">Live food, closed listings you can repost, and what you removed.</p></div></div>
          <div className="merchant-inventory-toolbar">
            <div className="merchant-inventory-filters" role="group" aria-label="Show listings">
              {[['active', 'Active', activeBatches.length], ['expired', 'Expired', expiredBatches.length], ['removed', 'Removed', removedBatches.length]].map(([key, label, count]) => <button key={key} type="button" className={inventoryView === key ? 'active' : ''} aria-pressed={inventoryView === key} onClick={() => showInventory(key)}>{label} <span>{count}</span></button>)}
            </div>
            <label className="merchant-inventory-sort"><span>Sort</span><select value={inventorySort} onChange={event => { setInventorySort(event.target.value); setInventoryPage(1); }}>
              <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="name">Name A–Z</option>{inventoryView === 'active' && <option value="ending">Ending soonest</option>}
            </select></label>
          </div>
          {inventoryView === 'expired' && expiredBatches.length > 0 && <div className="merchant-inventory-bulk">{clearConfirm
            ? <><span>Move all {expiredBatches.length} expired {expiredBatches.length === 1 ? 'listing' : 'listings'} to Removed? You can still repost them from there.</span><button type="button" className="secondary-button compact" onClick={() => setClearConfirm(false)}>Keep them</button><button type="button" className="primary-button compact" disabled={archiveBusy === 'all'} onClick={() => void removeAllExpired()}>{archiveBusy === 'all' ? 'Moving…' : 'Move all'}</button></>
            : <><span>Done with these? Tidy them out of your way.</span><button type="button" className="secondary-button compact" onClick={() => setClearConfirm(true)}>Remove all expired</button></>}</div>}
          {loadingBatches ? <InventorySkeletons /> : batchError ? <div className="merchant-inline-error" role="alert">{batchError}<button type="button" className="text-button" onClick={() => void reloadBatches()}>Try again</button></div> : listedBatches.length === 0 ? <div className="merchant-queue-empty"><strong>{inventoryView === 'active' ? 'No live batches right now' : inventoryView === 'removed' ? 'Nothing removed' : 'No expired listings'}</strong><span>{inventoryView === 'active' ? 'Post tonight’s surplus and it will appear in the public marketplace.' : inventoryView === 'removed' ? 'Listings you take down or tidy away collect here. You can still repost them.' : 'Listings that close collect here so you can repost them next time.'}</span></div> : <><div className="inventory-list merchant-inventory-list">{listedBatches.map(batch => <article className="inventory-row merchant-inventory-row" key={batch._id}>
            <img src={safeImageUrl(batch.photoUrl) || '/demo-images/pandesal.svg'} alt="" loading="lazy" onError={event => { event.currentTarget.onerror = null; event.currentTarget.src = '/demo-images/pandesal.svg'; }} />
            <div><h4>{batch.itemName}</h4><p>{batch.remainingQty} of {batch.quantity} portions · {batch.isDonationOnly ? 'Free NGO donation' : `${formatMoney(batch.price)} · up to ${batch.maxPerBuyer || 5} per buyer`} · until {formatCutoff(batch.expiresAt)}</p></div>
            <span className={`status-tag ${batch.status}`}>{batch.status === 'withdrawn' ? 'Removed' : batch.archivedAt ? 'Archived' : batch.status === 'expired' || new Date(batch.expiresAt).getTime() <= now ? 'Expired' : batch.status === 'sold_out' ? 'Sold out' : 'Active'}</span>
            {(() => {
              const held = inventoryView === 'active' ? ngoReservation(batch, now) : null;
              const canDonate = inventoryView === 'active' && !held && batch.status === 'active' && Number(batch.remainingQty) > 0 && new Date(batch.expiresAt).getTime() > now;
              const openDonation = inventoryView === 'active' && !held && batch.isDonationOnly;
              const canRemove = inventoryView === 'active' && ['active', 'sold_out'].includes(batch.status);
              if (inventoryView === 'active' && !held && !canDonate && !openDonation && !canRemove) return null;
              return <div className="merchant-inventory-actions">
                {inventoryView !== 'active' && <button type="button" className="secondary-button compact" disabled={!isVerified} onClick={() => chooseRestock(batch)} aria-label={`Repost ${batch.itemName}`}>Repost</button>}
                {inventoryView === 'expired' && <button type="button" className="secondary-button compact merchant-remove-button" disabled={archiveBusy === batch._id} onClick={() => void setArchived(batch, true)} aria-label={`Remove ${batch.itemName} from Expired`}>{archiveBusy === batch._id ? 'Moving…' : 'Remove'}</button>}
                {inventoryView === 'removed' && batch.archivedAt && batch.status !== 'withdrawn' && <button type="button" className="secondary-button compact" disabled={archiveBusy === batch._id} onClick={() => void setArchived(batch, false)} aria-label={`Move ${batch.itemName} back to Expired`}>{archiveBusy === batch._id ? 'Moving…' : 'Back to Expired'}</button>}
                {held && <span className="merchant-donation-held"><span aria-hidden="true">✓</span> Donated to {held.name} · held until {new Date(held.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>}
                {openDonation && <span className="merchant-donation-held is-open">Open to all verified NGOs</span>}
                {canRemove && new Date(batch.expiresAt).getTime() > now && <button type="button" className="secondary-button compact" disabled={!isVerified} onClick={() => setEditTarget(batch)} aria-label={`Edit ${batch.itemName}`}>Edit</button>}
                {canRemove && <button type="button" className="secondary-button compact merchant-remove-button" onClick={() => { setRemoveError(''); setRemoveTarget(batch); }} aria-label={`Remove ${batch.itemName}`}>Remove</button>}
                {canDonate && <button type="button" className="secondary-button compact" disabled={!isVerified} onClick={() => { setDonateError(''); setDonateBatch(batch); }}>Donate to an NGO</button>}
              </div>;
            })()}
          </article>)}</div>
          {inventoryPages > 1 && <nav className="merchant-pager" aria-label="Listing pages">
            <button type="button" className="secondary-button compact" disabled={currentInventoryPage <= 1} onClick={() => setInventoryPage(page => Math.max(1, page - 1))}>Previous</button>
            <span aria-live="polite">Page {currentInventoryPage} of {inventoryPages} · {sortedBatches.length} listings</span>
            <button type="button" className="secondary-button compact" disabled={currentInventoryPage >= inventoryPages} onClick={() => setInventoryPage(page => Math.min(inventoryPages, page + 1))}>Next</button>
          </nav>}</>}
        </section>
      </div>
      {isVerified && <VerifiedNgoDirectory ngos={ngos} loading={ngosLoading} error={ngosError} onRetry={() => void reloadNgos()} />}
    </section> : <section className="pw-section" aria-labelledby="pw-section-title">
      <SectionHead title="Counter" intro="Scan pickup passes and see who is on the way. The list updates on its own."><span className="pw-chip"><span className="pw-live-dot" aria-hidden="true" />{queue.length} waiting</span></SectionHead>
      {verificationBanner}
      {/* Documents are sent when applying; a new upload is only needed if the team rejected them. */}
      {accountStatus === 'rejected' && <VerificationUploadPanel intro="Upload a clearer permit or verification photo so the review team can approve your store." />}
      <section className="merchant-kpis" aria-label="Store performance">
        <article className="merchant-kpi"><span>Meals rescued</span><strong>{completedRescues}</strong><small>{(completedRescues * 0.5).toFixed(1)} kg food diverted</small></article>
        <article className="merchant-kpi"><span>Revenue recovered</span><strong>{formatMoney(revenueRecovered)}</strong><small>From completed discounted pickups</small></article>
        <article className="merchant-kpi"><span>Active live packs</span><strong>{activePacks}</strong><small>Available portions on the marketplace</small></article>
        <article className="merchant-kpi merchant-milestone"><div className="merchant-milestone-title"><span>Zero-Waste Partner</span><strong>{completedRescues}/50</strong></div><small>{completedRescues >= 50 ? 'Milestone reached' : `${50 - completedRescues} rescues to certificate`}</small><div className="merchant-progress" role="progressbar" aria-label="Zero-Waste Partner milestone progress" aria-valuemin="0" aria-valuemax="50" aria-valuenow={Math.min(50, completedRescues)}><span style={{ width: `${milestoneProgress}%` }} /></div>{completedRescues >= 50 && <button className="secondary-button merchant-certificate" onClick={() => downloadCertificate(session.storeName, completedRescues)}>Download Certificate (PDF)</button>}</article>
      </section>
      <div className="merchant-operations-grid">
        <MerchantScanner onNotice={onNotice} onCompleted={() => Promise.all([reloadQueue(), reloadImpact(), reloadBatches({ quiet: true }), reloadHandoffHistory({ quiet: true })])} />
        <section className="panel merchant-queue-panel" aria-labelledby="merchant-queue-title">
          <div className="merchant-queue-heading"><div><h3 id="merchant-queue-title">Incoming reservations</h3><p className="panel-subtitle">Confirm pickup after payment at the counter.</p></div></div>
          {queueLoading ? <div className="merchant-queue-skeleton" aria-label="Loading reservations"><i /><i /><i /></div> : queueError ? <div className="merchant-inline-error" role="alert">{queueError}<button type="button" className="text-button" onClick={() => void reloadQueue()}>Try again</button></div> : queue.length === 0 ? <div className="merchant-queue-empty"><strong>No buyers waiting</strong><span>New pickup passes will appear here automatically.</span></div> : <div className="merchant-queue-list">{queue.map(claim => {
            const urgent = new Date(claim.pickupDeadline).getTime() - now <= 10 * 60 * 1000;
            return <article className="merchant-reservation" key={claim.id}>
              <div className="merchant-reservation-main"><strong>{claim.buyerName}</strong><span>{claim.itemName} · {claim.qty} {claim.qty === 1 ? 'portion' : 'portions'}</span></div>
              <div className="merchant-reservation-meta"><span className={`merchant-countdown ${urgent ? 'urgent' : ''}`} aria-label={`${countdown(claim.pickupDeadline, now)} left to pick up`}>{countdown(claim.pickupDeadline, now)}</span><strong>{claim.isFreeNgo ? 'Free NGO' : formatMoney(claim.totalToCollect)}</strong><small>{claim.isFreeNgo ? 'Donation pickup' : claim.paymentMethod !== 'online' ? 'Collect at counter' : claim.paymentStatus === 'awaiting_proof' ? 'Waiting for online payment' : claim.paymentStatus === 'payment_confirmed' ? 'Online payment confirmed' : claim.paymentStatus === 'proof_rejected' ? 'Payment not received' : `Receipt to check${claim.paymentReference ? ` · Ref ${claim.paymentReference}` : ''}`}</small>{claim.paymentProofUrl && <button type="button" className="text-button merchant-receipt-link" onClick={() => setReceiptClaim(claim)}>View receipt</button>}{claim.canMessage && <Link className="text-button merchant-receipt-link" to={chatLink(claim.id)}>Message buyer</Link>}</div>
              <div className="merchant-reservation-late">
                {claim.onMyWay && <span className="merchant-late-tag is-coming">On the way</span>}
                {claim.buyerExtended && <span className="merchant-late-tag">Asked for 15 more min</span>}
                {claim.storeExtensions > 0 && <span className="merchant-late-tag">You gave +{claim.storeExtensions * 15} min</span>}
                <button type="button" className="secondary-button compact merchant-give-time" disabled={!claim.canGiveMoreTime || extendBusy === claim.id} onClick={() => void giveMoreTime(claim)}>{extendBusy === claim.id ? 'Adding…' : claim.canGiveMoreTime ? 'Give 15 more minutes' : 'Extra time used'}</button>
              </div>
              <span className="merchant-awaiting-scan">Awaiting QR scan</span>
            </article>;
          })}</div>}
        </section>
      </div>
    </section>}

    <PartnerTabBar label="Merchant workspace" tabs={MERCHANT_TABS} current={tab} badges={badges} />
    <ReportProblemDialog open={problemOpen} page={MERCHANT_TABS.find(item => item.key === tab)?.label || ''} onClose={() => setProblemOpen(false)} onSent={() => void reloadStanding()} />
    <ConfirmModal isOpen={Boolean(removeTarget)} title={`Remove ${removeTarget?.itemName || 'this batch'}?`} message="It disappears from the marketplace and the maps right away. Anyone holding a pickup pass for it will see that pass cancelled, so only remove food you will not hand over." confirmLabel="Remove batch" variant="danger" isLoading={removeBusy} onConfirm={() => void confirmRemoval()} onCancel={() => { if (!removeBusy) setRemoveTarget(null); }}>
      {removeTarget && Number(removeTarget.quantity) > Number(removeTarget.remainingQty) && <p className="merchant-remove-note">{Number(removeTarget.quantity) - Number(removeTarget.remainingQty)} of {removeTarget.quantity} portions are already reserved or picked up. Pickups that already happened stay in your records.</p>}
      {removeError && <p className="merchant-remove-error" role="alert">{removeError}</p>}
    </ConfirmModal>
    {receiptClaim && <ReceiptViewer payment={{ id: receiptClaim.id, buyerName: receiptClaim.buyerName, total: receiptClaim.totalToCollect, quantity: receiptClaim.qty, itemName: receiptClaim.itemName, paymentReference: receiptClaim.paymentReference, paymentProofUrl: receiptClaim.paymentProofUrl, paymentStatus: receiptClaim.paymentStatus, status: 'pending', canMessage: receiptClaim.canMessage }} onClose={() => setReceiptClaim(null)} onReviewed={() => void reloadQueue()} />}
    {editTarget && <EditListingDialog key={editTarget._id} batch={editTarget} onClose={() => setEditTarget(null)} onSaved={updated => { setEditTarget(null); onNotice(`${updated.itemName} was updated.`); void reloadBatches(); }} />}
    {donateBatch && <DonateBatchDialog key={donateBatch._id} batch={donateBatch} ngos={ngos} busy={donateBusy} error={donateError} onCancel={() => setDonateBatch(null)} onConfirm={ngoId => void confirmDonation(ngoId)} />}
  </main>;
}
