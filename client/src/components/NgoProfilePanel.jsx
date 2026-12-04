import { useCallback, useEffect, useState } from 'react';
import { api } from '../utils/api.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { ILOILO_LOCALITIES, mismatchedLocality } from '../utils/iloiloPlaces.js';
import { isWithinIloilo } from '../utils/iloiloMap.js';
import LocationPicker from './LocationPicker.jsx';

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const clean = value => (typeof value === 'string' && !/^unspecified$/i.test(value.trim()) ? value.trim() : '');

function formFrom(profile) {
  const [lng, lat] = Array.isArray(profile?.location?.coordinates) ? profile.location.coordinates : ['', ''];
  return {
    organizationName: profile?.organizationName || '',
    contactPerson: profile?.contactPerson || profile?.name || '',
    contactNumber: profile?.contactNumber || '',
    municipality: ILOILO_LOCALITIES.includes(clean(profile?.municipality)) ? clean(profile.municipality) : 'Iloilo City',
    barangay: clean(profile?.barangay),
    address: clean(profile?.address),
    about: profile?.about || '',
    lat: lat === '' ? '' : Number(lat).toFixed(6),
    lng: lng === '' ? '' : Number(lng).toFixed(6),
  };
}

// An NGO's own profile: the details stores see when they donate, and the map
// pin used for donation pickups and distances.
export default function NgoProfilePanel({ onSessionUpdate }) {
  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState(() => formFrom(null));
  const [loadError, setLoadError] = useState('');
  const [photo, setPhoto] = useState(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [located, setLocated] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const { data } = await api.get('/ngos/profile');
      setProfile(data.data.profile);
      setForm(formFrom(data.data.profile));
    } catch (err) { setLoadError(err.response?.data?.message || 'Your organization profile could not load. Try again.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!photo) { setPhotoPreview(''); return undefined; }
    const url = URL.createObjectURL(photo); setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const set = (field, value) => setForm(current => ({ ...current, [field]: value }));
  const verified = profile?.verificationStatus === 'verified';
  // Checked against the accreditation papers, so they lock once verified.
  const identityLocked = ['verified', 'suspended'].includes(profile?.verificationStatus);
  const municipalityLocked = identityLocked && ILOILO_LOCALITIES.includes(clean(profile?.municipality));
  const mismatch = mismatchedLocality(`${form.barangay} ${form.address}`, form.municipality);
  const shownPhoto = safeImageUrl(photoPreview || profile?.storefrontPhotoUrl);

  const changePin = useCallback((latitude, longitude) => {
    if (!isWithinIloilo(Number(latitude), Number(longitude))) { setError('Place the pin inside Iloilo Province.'); return; }
    setForm(current => ({ ...current, lat: Number(latitude).toFixed(6), lng: Number(longitude).toFixed(6) }));
    setLocated(null); setError('');
  }, []);
  function locateMe() {
    if (!navigator.geolocation) { setError('This browser cannot share its location. Tap the map to place the pin.'); return; }
    navigator.geolocation.getCurrentPosition(position => {
      const point = { lat: position.coords.latitude, lng: position.coords.longitude };
      if (!isWithinIloilo(point.lat, point.lng)) { setError('Your current location is outside Iloilo Province. Tap the map to place the pin instead.'); return; }
      setForm(current => ({ ...current, lat: point.lat.toFixed(6), lng: point.lng.toFixed(6) })); setLocated(point); setError('');
    }, () => setError('Location permission was not given. Tap the map to place the pin.'), { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  }
  function choosePhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type)) { setError('Choose a JPG, PNG, or WebP photo.'); return; }
    if (file.size > PHOTO_MAX_BYTES) { setError('Choose a photo under 5 MB.'); return; }
    setError(''); setPhoto(file);
  }

  async function save(event) {
    event.preventDefault(); setError(''); setNotice('');
    if (!form.lat || !form.lng) { setError('Place your pickup pin on the map.'); return; }
    setSaving(true);
    const body = new FormData();
    if (!identityLocked) body.append('organizationName', form.organizationName.trim());
    if (!municipalityLocked) body.append('municipality', form.municipality);
    body.append('contactPerson', form.contactPerson.trim());
    body.append('contactNumber', form.contactNumber.trim());
    body.append('barangay', form.barangay.trim());
    body.append('address', form.address.trim());
    body.append('about', form.about.trim());
    body.append('latitude', form.lat);
    body.append('longitude', form.lng);
    if (photo) body.append('photo', photo);
    try {
      const { data } = await api.patch('/ngos/profile', body, { headers: { 'Content-Type': 'multipart/form-data' } });
      setProfile(data.data.profile);
      setForm(formFrom(data.data.profile));
      setPhoto(null);
      onSessionUpdate?.(data.data.user);
      setNotice('Organization profile saved.');
    } catch (err) { setError(err.response?.data?.message || 'Your profile could not be saved. Try again.'); }
    finally { setSaving(false); }
  }

  if (loadError) return <section className="panel" role="alert"><p className="form-error">{loadError}</p><button type="button" className="secondary-button mt-3" onClick={() => void load()}>Try again</button></section>;
  if (!profile) return <section className="panel"><p className="loading-line">Loading your organization profile…</p></section>;

  return <section className="panel ngo-profile-panel" aria-labelledby="ngo-profile-title">
    <div className="merchant-profile-heading"><div><p className="eyebrow">Organization settings</p><h2 id="ngo-profile-title">Organization profile</h2><p className="panel-subtitle">Stores see these details when they donate to you, and use your pin for pickups and distances.</p></div><span className={`merchant-profile-status ${verified ? 'verified' : 'pending'}`}>{verified ? 'Verified by SalbarKain Admin' : 'Awaiting verification'}</span></div>

    <div className="merchant-profile-identity">
      <div className="merchant-profile-photo">{shownPhoto ? <img src={shownPhoto} alt={`${profile.organizationName || 'Organization'} photo`} /> : <span className="ngo-profile-initial" aria-hidden="true">{(profile.organizationName || 'N').trim().charAt(0).toUpperCase()}</span>}</div>
      <div className="merchant-profile-facts"><h3>{profile.organizationName || 'Your organization'}</h3><p>{[clean(profile.barangay), clean(profile.municipality), 'Iloilo'].filter(Boolean).join(', ')}</p>{clean(profile.address) && <p>{clean(profile.address)}</p>}<p>{profile.email}</p></div>
    </div>

    <form className="form-stack merchant-profile-form" onSubmit={save}>
      <label className="field-label">Organization name<input className="field-input" type="text" minLength="2" maxLength="160" required disabled={identityLocked} value={form.organizationName} onChange={event => set('organizationName', event.target.value)} />{identityLocked && <span className="form-note">Locked after verification. Contact the SalbarKain admin team to change it.</span>}</label>
      <div className="field-row">
        <label className="field-label">Contact person<input className="field-input" type="text" minLength="2" maxLength="100" required autoComplete="name" value={form.contactPerson} onChange={event => set('contactPerson', event.target.value)} /></label>
        <label className="field-label">Contact number<input className="field-input" type="tel" maxLength="24" value={form.contactNumber} onChange={event => set('contactNumber', event.target.value)} placeholder="09XX XXX XXXX" /></label>
      </div>
      <div className="field-row">
        <label className="field-label">Municipality / City<select className="field-input" required disabled={municipalityLocked} value={form.municipality} onChange={event => set('municipality', event.target.value)}>{ILOILO_LOCALITIES.map(name => <option key={name} value={name}>{name}</option>)}</select>{municipalityLocked && <span className="form-note">Locked after verification.</span>}</label>
        <label className="field-label">Barangay<input className="field-input" type="text" maxLength="100" value={form.barangay} onChange={event => set('barangay', event.target.value)} placeholder="e.g. Molo" /></label>
      </div>
      <label className="field-label">Street / landmark address<input className="field-input" type="text" minLength="3" maxLength="300" required value={form.address} onChange={event => set('address', event.target.value)} placeholder="Street, building, or nearby landmark" /></label>
      {mismatch && <p className="form-note" role="status">Your barangay or address mentions {mismatch}, but the municipality is {form.municipality}. Check that they match.</p>}
      <div className="ngo-profile-pin">
        <div className="ngo-pin-heading"><span>Pickup map pin</span><button className="secondary-button compact" type="button" onClick={locateMe}>Use my location</button></div>
        <LocationPicker lat={form.lat} lng={form.lng} onChange={changePin} located={located} />
      </div>
      <label className="field-label">About your organization <span className="form-note">Optional · {300 - form.about.length} characters left</span><textarea className="field-input" rows="3" maxLength="300" value={form.about} onChange={event => set('about', event.target.value)} placeholder="e.g. We serve nightly meals to 40 children in Molo." /></label>
      <div className="ngo-profile-photo-row">
        <label className="secondary-button">{shownPhoto ? 'Change photo' : 'Add a photo'}<input className="sr-only" type="file" accept={PHOTO_TYPES.join(',')} onChange={choosePhoto} /></label>
        <span className="form-note">{photo ? 'New photo selected. Save to publish it.' : 'Logo or building photo · JPG, PNG or WebP · up to 5 MB'}</span>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="verified-badge" role="status">{notice}</p>}
      <button className="primary-button" disabled={saving}>{saving ? 'Saving profile…' : 'Save organization profile'}</button>
    </form>
  </section>;
}
