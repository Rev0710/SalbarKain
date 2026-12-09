import { useState } from 'react';
import { api } from '../utils/api.js';

export default function VerificationUploadPanel({ intro = 'For checking, a clear photo is okay. Upload a permit or organization document for admin review.' }) {
  const [document, setDocument] = useState(null);
  const [storefront, setStorefront] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setError('');
    setDone(false);
    if (!document) {
      setError('Choose a permit or organization verification document.');
      return;
    }

    const form = new FormData();
    form.append('verificationDoc', document);
    if (storefront) form.append('storefrontPhoto', storefront);
    setBusy(true);
    try {
      await api.patch('/auth/verification', form, { headers: { 'Content-Type': 'multipart/form-data' } });
      setDocument(null);
      setStorefront(null);
      setDone(true);
      formElement.reset();
    } catch (err) {
      setError(err.response?.data?.message || 'Your verification documents could not be submitted.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel verification-upload">
      <h2>Submit verification documents</h2>
      <p className="panel-subtitle">{intro}</p>
      <form className="form-stack" onSubmit={submit}>
        <label className="field-label">Permit / verification document
          <input className="field-input" type="file" accept="application/pdf,image/*" required onChange={event => setDocument(event.target.files?.[0] || null)} />
        </label>
        <label className="field-label">Storefront photo <span className="form-note">Optional</span>
          <input className="field-input" type="file" accept="image/*" onChange={event => setStorefront(event.target.files?.[0] || null)} />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        {done && <p className="verified-badge" role="status">Documents submitted for review.</p>}
        <button className="primary-button" disabled={busy}>{busy ? 'Submitting…' : 'Submit for review'}</button>
      </form>
    </section>
  );
}
