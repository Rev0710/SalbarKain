import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../utils/api.js';
import { ILOILO_LOCALITIES } from '../utils/iloiloPlaces.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import './ProfilePage.css';
import PhoneInput from '../components/PhoneInput.jsx';
import { isValidLocalMobile, toInternationalMobile, toLocalMobile } from '../utils/phone.js';
import PasswordChecklist from '../components/PasswordChecklist.jsx';
import { PASSWORD_HINT, PASSWORD_MIN, isStrongPassword } from '../utils/passwordPolicy.js';

const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function errorMessage(error, fallback) {
  return error?.response?.data?.message || error?.message || fallback;
}

function cleanPlace(value) {
  return value && value !== 'Unspecified' ? value : '';
}

// Shrinks a phone photo to at most 512px on the long side before upload, so a
// 4 MB camera picture becomes a ~60 KB avatar.
async function resizeForAvatar(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.86));
    return blob ? new File([blob], 'avatar.jpg', { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}

function Status({ state }) {
  if (!state?.text) return null;
  return <p className={state.type === 'error' ? 'profile-status is-error' : 'profile-status'} role={state.type === 'error' ? 'alert' : 'status'}>{state.text}</p>;
}

function Avatar({ user, preview = '', size = 'large' }) {
  // `preview` is the photo just chosen, shown while it uploads.
  const photo = preview || safeImageUrl(user?.avatarUrl);
  const [failedPhoto, setFailedPhoto] = useState('');
  const initial = (user?.name || 'R').trim().charAt(0).toUpperCase();
  // A photo that cannot load falls back to the initial, not a broken-image icon.
  return photo && failedPhoto !== photo
    ? <img className={`profile-avatar profile-avatar-${size}`} src={photo} alt="" onError={() => setFailedPhoto(photo)} />
    : <span className={`profile-avatar profile-avatar-${size} profile-avatar-fallback`} aria-hidden="true">{initial}</span>;
}

export default function ProfilePage({ session, onSessionUpdate, onSignOut }) {
  const [user, setUser] = useState(session);
  const [loadError, setLoadError] = useState('');
  const [details, setDetails] = useState({ name: session?.name || '', phone: session?.phone || '', municipality: cleanPlace(session?.municipality), barangay: cleanPlace(session?.barangay) });
  const [detailsState, setDetailsState] = useState(null);
  const [detailsBusy, setDetailsBusy] = useState(false);
  const [photoState, setPhotoState] = useState(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoPreview, setPhotoPreview] = useState('');
  const [emailForm, setEmailForm] = useState({ email: '', currentPassword: '' });
  const [emailState, setEmailState] = useState(null);
  const [emailBusy, setEmailBusy] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [passwordState, setPasswordState] = useState(null);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const fileInput = useRef(null);

  useEffect(() => {
    let active = true;
    api.get('/auth/me').then(({ data }) => {
      if (!active) return;
      const fresh = data.data.user;
      setUser(fresh);
      setDetails({ name: fresh.name || '', phone: fresh.phone || '', municipality: cleanPlace(fresh.municipality), barangay: cleanPlace(fresh.barangay) });
      onSessionUpdate(fresh);
    }).catch(error => { if (active) setLoadError(errorMessage(error, 'Your profile could not load. Showing the details saved on this device.')); });
    return () => { active = false; };
    // Load once when the page opens.
  }, []);

  function applyUser(next) {
    setUser(next);
    onSessionUpdate(next);
  }

  async function saveDetails(event) {
    event.preventDefault();
    const localPhone = toLocalMobile(details.phone);
    if (localPhone && !isValidLocalMobile(localPhone)) { setDetailsState({ type: 'error', text: 'Enter all 10 digits of your mobile number after +63 (starting with 9), or leave it blank.' }); return; }
    setDetailsBusy(true); setDetailsState(null);
    try {
      const form = new FormData();
      form.append('name', details.name.trim());
      form.append('phone', toInternationalMobile(localPhone));
      form.append('municipality', details.municipality);
      form.append('barangay', details.barangay.trim());
      const { data } = await api.patch('/auth/me', form);
      applyUser(data.data.user);
      setDetailsState({ type: 'ok', text: 'Details saved.' });
    } catch (error) {
      setDetailsState({ type: 'error', text: errorMessage(error, 'Your details could not be saved. Try again.') });
    } finally { setDetailsBusy(false); }
  }

  async function choosePhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type)) { setPhotoState({ type: 'error', text: 'Choose a JPG, PNG, or WebP photo.' }); return; }
    if (file.size > PHOTO_MAX_BYTES) { setPhotoState({ type: 'error', text: 'Choose a photo under 5 MB.' }); return; }
    setPhotoBusy(true); setPhotoState({ type: 'ok', text: 'Uploading photo…' });
    let previewUrl = '';
    try {
      const resized = await resizeForAvatar(file);
      // Show the chosen photo right away; the saved one replaces it after upload.
      previewUrl = URL.createObjectURL(resized);
      setPhotoPreview(previewUrl);
      const form = new FormData();
      form.append('avatar', resized);
      const { data } = await api.patch('/auth/me', form);
      applyUser(data.data.user);
      setPhotoState({ type: 'ok', text: 'Photo updated.' });
    } catch (error) {
      setPhotoState({ type: 'error', text: errorMessage(error, 'The photo could not be uploaded. Try again.') });
    } finally {
      setPhotoBusy(false);
      setPhotoPreview('');
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    }
  }

  async function removePhoto() {
    setPhotoBusy(true); setPhotoState(null);
    try {
      const form = new FormData();
      form.append('removeAvatar', 'true');
      const { data } = await api.patch('/auth/me', form);
      applyUser(data.data.user);
      setPhotoState({ type: 'ok', text: 'Photo removed.' });
    } catch (error) {
      setPhotoState({ type: 'error', text: errorMessage(error, 'The photo could not be removed. Try again.') });
    } finally { setPhotoBusy(false); }
  }

  async function changeEmail(event) {
    event.preventDefault();
    setEmailBusy(true); setEmailState(null);
    try {
      const { data } = await api.patch('/auth/me/email', { email: emailForm.email.trim(), currentPassword: emailForm.currentPassword });
      applyUser(data.data.user);
      setEmailForm({ email: '', currentPassword: '' });
      setEmailState({ type: 'ok', text: `Email changed. Sign in with ${data.data.user.email} from now on.` });
    } catch (error) {
      setEmailState({ type: 'error', text: errorMessage(error, 'Your email could not be changed. Try again.') });
    } finally { setEmailBusy(false); }
  }

  async function changePassword(event) {
    event.preventDefault();
    setPasswordState(null);
    if (!isStrongPassword(passwordForm.newPassword)) { setPasswordState({ type: 'error', text: PASSWORD_HINT }); return; }
    if (passwordForm.newPassword !== passwordForm.confirmPassword) { setPasswordState({ type: 'error', text: 'The new passwords don’t match.' }); return; }
    setPasswordBusy(true);
    try {
      const { data } = await api.patch('/auth/me/password', { currentPassword: passwordForm.currentPassword, newPassword: passwordForm.newPassword });
      onSessionUpdate({ token: data.data.token });
      setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setPasswordState({ type: 'ok', text: 'Password changed. Other devices signed in to this account have been signed out.' });
    } catch (error) {
      setPasswordState({ type: 'error', text: errorMessage(error, 'Your password could not be changed. Try again.') });
    } finally { setPasswordBusy(false); }
  }

  const place = [cleanPlace(user?.barangay), cleanPlace(user?.municipality)].filter(Boolean).join(', ');

  return <main className="dashboard-shell profile-shell">
    <section className="profile-hero" aria-labelledby="profile-title">
      <div className="profile-photo-block">
        <div className="profile-avatar-wrap">
          <Avatar user={user} preview={photoPreview} />
          <button type="button" className="profile-avatar-edit" onClick={() => fileInput.current?.click()} disabled={photoBusy} aria-label={user?.avatarUrl ? 'Change photo' : 'Add photo'}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.6l1.4-2h5l1.4 2h1.6A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" /><circle cx="12" cy="12.5" r="3.4" /></svg>
          </button>
        </div>
        <div className="profile-photo-actions">
          <input ref={fileInput} id="profile-photo-input" className="sr-only" type="file" tabIndex={-1} aria-label="Choose a profile photo" accept={PHOTO_TYPES.join(',')} onChange={choosePhoto} disabled={photoBusy} />
          <button type="button" className="secondary-button" onClick={() => fileInput.current?.click()} disabled={photoBusy}>{photoBusy ? 'Saving…' : user?.avatarUrl ? 'Change photo' : 'Add photo'}</button>
          {user?.avatarUrl && <button type="button" className="profile-link-button" onClick={removePhoto} disabled={photoBusy}>Remove</button>}
        </div>
      </div>
      <div className="profile-identity">
        <h1 id="profile-title">{user?.name || 'Your profile'}</h1>
        <p className="profile-meta"><span className="profile-role">Buyer</span>{user?.email}{place ? <> · {place}</> : null}</p>
        <Status state={photoState} />
        {loadError && <p className="profile-status is-error" role="alert">{loadError}</p>}
        <Link className="profile-reports-link" to="/my-reports">My reports</Link>
      </div>
    </section>

    <section className="panel profile-section" aria-labelledby="profile-details-title">
      <h2 id="profile-details-title">Your details</h2>
      <p className="panel-subtitle">Your name and mobile number fill in your pickup reservations. Your town helps you find food near you.</p>
      <form className="profile-form" onSubmit={saveDetails}>
        <label className="field-label">Full name<input className="field-input" required minLength={2} maxLength={100} autoComplete="name" value={details.name} onChange={event => setDetails(current => ({ ...current, name: event.target.value }))} /></label>
        <label className="field-label">Mobile number <span className="profile-optional">Optional</span><PhoneInput value={details.phone} onChange={phone => setDetails(current => ({ ...current, phone }))} /></label>
        <label className="field-label">City or town<select className="field-select" value={details.municipality} onChange={event => setDetails(current => ({ ...current, municipality: event.target.value }))}><option value="">Not set</option>{ILOILO_LOCALITIES.map(town => <option key={town} value={town}>{town}</option>)}</select></label>
        <label className="field-label">Barangay <span className="profile-optional">Optional</span><input className="field-input" maxLength={100} autoComplete="address-level3" placeholder="e.g. Ungka, Jaro" value={details.barangay} onChange={event => setDetails(current => ({ ...current, barangay: event.target.value }))} /></label>
        <div className="profile-form-footer"><button className="primary-button" type="submit" disabled={detailsBusy}>{detailsBusy ? 'Saving…' : 'Save details'}</button><Status state={detailsState} /></div>
      </form>
    </section>

    <div className="profile-columns">
      <section className="panel profile-section" aria-labelledby="profile-email-title">
        <h2 id="profile-email-title">Email</h2>
        <p className="panel-subtitle">You sign in with <strong>{user?.email}</strong>. To change it, enter the new address and your current password.</p>
        <form className="profile-form profile-form-single" onSubmit={changeEmail}>
          <label className="field-label">New email<input className="field-input" type="email" required autoComplete="email" placeholder="you@example.com" value={emailForm.email} onChange={event => setEmailForm(current => ({ ...current, email: event.target.value }))} /></label>
          <label className="field-label">Current password<input className="field-input" type="password" required autoComplete="current-password" value={emailForm.currentPassword} onChange={event => setEmailForm(current => ({ ...current, currentPassword: event.target.value }))} /></label>
          <div className="profile-form-footer"><button className="secondary-button" type="submit" disabled={emailBusy}>{emailBusy ? 'Changing…' : 'Change email'}</button><Status state={emailState} /></div>
        </form>
      </section>

      <section className="panel profile-section" aria-labelledby="profile-password-title">
        <h2 id="profile-password-title">Password</h2>
        <p className="panel-subtitle">{PASSWORD_HINT} Changing it signs you out on your other devices.</p>
        <form className="profile-form profile-form-single" onSubmit={changePassword}>
          <label className="field-label">Current password<input className="field-input" type="password" required autoComplete="current-password" value={passwordForm.currentPassword} onChange={event => setPasswordForm(current => ({ ...current, currentPassword: event.target.value }))} /></label>
          <label className="field-label">New password<input className="field-input" type="password" required minLength={PASSWORD_MIN} maxLength={72} autoComplete="new-password" value={passwordForm.newPassword} onChange={event => setPasswordForm(current => ({ ...current, newPassword: event.target.value }))} />{passwordForm.newPassword && <PasswordChecklist value={passwordForm.newPassword} />}</label>
          <label className="field-label">Confirm new password<input className="field-input" type="password" required autoComplete="new-password" value={passwordForm.confirmPassword} onChange={event => setPasswordForm(current => ({ ...current, confirmPassword: event.target.value }))} /></label>
          <div className="profile-form-footer"><button className="secondary-button" type="submit" disabled={passwordBusy}>{passwordBusy ? 'Changing…' : 'Change password'}</button><Status state={passwordState} /></div>
        </form>
      </section>
    </div>
    {onSignOut && <section className="panel profile-section profile-signout" aria-labelledby="profile-signout-title">
      <div>
        <h2 id="profile-signout-title">Sign out</h2>
        <p className="panel-subtitle">Your reservations and pickup passes stay saved.</p>
      </div>
      <button type="button" className="profile-signout-button" onClick={onSignOut}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="M14 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></svg>
        Sign out
      </button>
    </section>}
  </main>;
}

