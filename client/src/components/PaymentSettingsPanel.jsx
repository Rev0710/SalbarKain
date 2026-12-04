import { useEffect, useState } from 'react';
import { api } from '../utils/api.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';

const PROVIDERS = ['GCash', 'Maya', 'Bank transfer', 'Other'];
const QR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const QR_MAX_BYTES = 5 * 1024 * 1024;
const QR_READER_ID = 'payment-qr-check-reader';

// Look for a QR code in the chosen image, so a store does not publish a photo
// buyers cannot pay with. Loads the QR reader only when needed.
async function findQrCode(file) {
  const { Html5Qrcode } = await import('html5-qrcode');
  const reader = new Html5Qrcode(QR_READER_ID, { verbose: false });
  try { return Boolean(await reader.scanFile(file, false)); } catch { return false; } finally { reader.clear?.(); }
}

function fromSettings(settings = {}) {
  return {
    payAtStore: settings.payAtStore !== false,
    payOnline: Boolean(settings.payOnline),
    provider: settings.provider || 'GCash',
    accountName: settings.accountName || '',
    accountNumber: settings.accountNumber || '',
  };
}

// A store decides how buyers pay: at the counter, online to the store's own
// e-wallet / bank QR before pickup, or either. SalbarKain never holds the money.
export default function PaymentSettingsPanel({ settings, onSaved }) {
  const [form, setForm] = useState(() => fromSettings(settings));
  const [qrFile, setQrFile] = useState(null);
  const [qrPreview, setQrPreview] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // 'checking' | 'found' | 'missing' for a newly chosen image; '' otherwise.
  const [qrCheck, setQrCheck] = useState('');
  const [useAnyway, setUseAnyway] = useState(false);

  useEffect(() => { setForm(fromSettings(settings)); }, [settings]);
  useEffect(() => {
    if (!qrFile) { setQrPreview(''); return undefined; }
    const url = URL.createObjectURL(qrFile); setQrPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [qrFile]);

  const savedQr = safeImageUrl(settings?.qrUrl);
  const shownQr = qrPreview || savedQr;
  const set = (field, value) => setForm(current => ({ ...current, [field]: value }));

  function chooseQr(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!QR_TYPES.includes(file.type)) { setError('Choose a JPG, PNG, or WebP image of your QR code.'); return; }
    if (file.size > QR_MAX_BYTES) { setError('Choose a QR image under 5 MB.'); return; }
    setError(''); setQrFile(file); setUseAnyway(false); setQrCheck('checking');
    findQrCode(file).then(found => setQrCheck(found ? 'found' : 'missing')).catch(() => setQrCheck('missing'));
  }

  async function save(event) {
    event.preventDefault(); setError(''); setNotice('');
    if (!form.payAtStore && !form.payOnline) { setError('Turn on at least one way for buyers to pay.'); return; }
    if (form.payOnline && !shownQr) { setError('Upload your payment QR code to accept online payment.'); return; }
    if (form.payOnline && form.accountName.trim().length < 2) { setError('Enter the account name buyers will see when they pay.'); return; }
    if (qrFile && qrCheck === 'checking') { setError('Still checking the image for a QR code. Try again in a moment.'); return; }
    if (qrFile && qrCheck === 'missing' && !useAnyway) { setError('No QR code was found in that image. Upload your payment QR, or confirm below that this image is correct.'); return; }
    setSaving(true);
    const body = new FormData();
    body.append('payAtStore', String(form.payAtStore));
    body.append('payOnline', String(form.payOnline));
    body.append('provider', form.provider);
    body.append('accountName', form.accountName.trim());
    body.append('accountNumber', form.accountNumber.trim());
    if (qrFile) body.append('paymentQr', qrFile);
    try {
      const { data } = await api.patch('/merchants/payment', body, { headers: { 'Content-Type': 'multipart/form-data' } });
      setQrFile(null); setQrCheck(''); setUseAnyway(false);
      onSaved?.(data?.data?.paymentSettings);
      setNotice(form.payOnline ? 'Payment options saved. Buyers who choose to pay online get your QR on their pickup pass.' : 'Payment options saved.');
    } catch (err) { setError(err.response?.data?.message || 'Payment options could not be saved. Try again.'); }
    finally { setSaving(false); }
  }

  return <section className="panel payment-settings-card" aria-labelledby="payment-settings-title">
    <div><p className="eyebrow">Payments</p><h3 id="payment-settings-title">How buyers pay</h3><p className="panel-subtitle">Choose one or both. SalbarKain never holds the money: online payments go straight to your own account, and you check the buyer’s receipt at pickup.</p></div>
    <div id={QR_READER_ID} className="qr-file-reader" aria-hidden="true" />
    <form className="form-stack" onSubmit={save}>
      <div className="payment-choice-grid" role="group" aria-label="Accepted payment methods">
        <label className={`payment-choice${form.payAtStore ? ' is-on' : ''}`}>
          <input type="checkbox" checked={form.payAtStore} onChange={event => set('payAtStore', event.target.checked)} />
          <span><strong>Pay at the store</strong><small>Cash or e-wallet at your counter when they pick up.</small></span>
        </label>
        <label className={`payment-choice${form.payOnline ? ' is-on' : ''}`}>
          <input type="checkbox" checked={form.payOnline} onChange={event => set('payOnline', event.target.checked)} />
          <span><strong>Pay online before pickup</strong><small>Buyers scan your QR right after reserving.</small></span>
        </label>
      </div>
      {form.payOnline && <div className="payment-online-fields">
        <div className="payment-qr-row">
          <div className="payment-qr-frame">{shownQr ? <img src={shownQr} alt="Your payment QR code" /> : <span>No QR yet</span>}</div>
          <div className="payment-qr-actions">
            <label className="secondary-button payment-qr-upload">{shownQr ? 'Replace QR code' : 'Upload QR code'}<input className="sr-only" type="file" accept={QR_TYPES.join(',')} onChange={chooseQr} /></label>
            <p className="form-note">A screenshot of your GCash, Maya or bank “Receive money” QR. JPG, PNG or WebP, up to 5 MB.</p>
            {qrFile && qrCheck === 'checking' && <p className="form-note">Checking the image for a QR code…</p>}
            {qrFile && qrCheck === 'found' && <p className="form-note payment-qr-pending">✓ QR code found. Save to publish it.</p>}
            {qrFile && qrCheck === 'missing' && <div className="payment-qr-warning" role="alert">
              <p>We couldn’t find a QR code in this image. Buyers scan it to pay you, so use the QR from your {form.provider} “Receive money” screen.</p>
              <label><input type="checkbox" checked={useAnyway} onChange={event => setUseAnyway(event.target.checked)} /> This is my payment QR, use it anyway</label>
            </div>}
          </div>
        </div>
        <div className="field-row">
          <label className="field-label">Wallet or bank<select className="field-input" value={form.provider} onChange={event => set('provider', event.target.value)}>{PROVIDERS.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
          <label className="field-label">Account name<input className="field-input" type="text" maxLength="80" value={form.accountName} onChange={event => set('accountName', event.target.value)} placeholder="e.g. Juan D." /></label>
        </div>
        <label className="field-label">Account number <span className="form-note">Optional</span><input className="field-input" type="text" inputMode="tel" maxLength="40" value={form.accountNumber} onChange={event => set('accountNumber', event.target.value.replace(/[^0-9 +-]/g, ''))} placeholder="e.g. 0917 123 4567" /></label>
      </div>}
      {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="verified-badge" role="status">{notice}</p>}
      <button className="primary-button" disabled={saving}>{saving ? 'Saving…' : 'Save payment options'}</button>
    </form>
  </section>;
}
