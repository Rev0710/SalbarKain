import { useEffect, useState } from 'react';
import { api } from '../utils/api.js';
import { currentSubscription, isInstalledApp, isIos, pushSupported, turnOffPhoneAlerts, turnOnPhoneAlerts } from '../utils/pushAlerts.js';

function Switch({ id, checked, disabled, onChange, label, hint }) {
  return <div className="alert-switch">
    <div><span id={`${id}-label`}>{label}</span>{hint && <small id={`${id}-hint`}>{hint}</small>}</div>
    <button type="button" role="switch" aria-checked={checked} aria-labelledby={`${id}-label`} aria-describedby={hint ? `${id}-hint` : undefined} disabled={disabled} className={`switch${checked ? ' is-on' : ''}`} onClick={() => onChange(!checked)}><span aria-hidden="true" /></button>
  </div>;
}

// Alert settings inside the notifications panel: phone alerts for this device,
// and (for buyers and NGOs) alerts when stores post new food.
export default function AlertSettings({ role }) {
  const [settings, setSettings] = useState(null);
  const [deviceOn, setDeviceOn] = useState(false);
  const [busy, setBusy] = useState(''); const [message, setMessage] = useState('');
  const supported = pushSupported();

  useEffect(() => {
    let alive = true;
    Promise.all([api.get('/push/settings').then(({ data }) => data.data).catch(() => null), currentSubscription()])
      .then(([loaded, subscription]) => { if (!alive) return; setSettings(loaded); setDeviceOn(Boolean(subscription && typeof Notification !== 'undefined' && Notification.permission === 'granted')); });
    return () => { alive = false; };
  }, []);

  async function setPhone(on) {
    setBusy('phone'); setMessage('');
    try {
      if (on) { await turnOnPhoneAlerts(settings?.publicKey); setMessage('Phone alerts are on for this device.'); }
      else { await turnOffPhoneAlerts(); setMessage('Phone alerts are off for this device.'); }
      setDeviceOn(on);
    } catch (error) {
      setMessage(error.response?.data?.message || error.message || 'Alerts could not be changed.');
    } finally { setBusy(''); }
  }

  async function setNewFood(on) {
    setBusy('food'); setMessage('');
    try {
      await api.patch('/push/preferences', { newListingAlerts: on });
      setSettings(current => ({ ...current, newListingAlerts: on }));
    } catch (error) {
      setMessage(error.response?.data?.message || 'Your choice could not be saved.');
    } finally { setBusy(''); }
  }

  if (!settings) return null;
  const phoneHint = !supported ? (isIos() && !isInstalledApp() ? 'On iPhone: Share → Add to Home Screen, then turn this on from the app.' : 'This browser can’t show phone alerts.')
    : !settings.publicKey ? 'Not set up on the server yet.'
    : 'Orders, messages and payments, even when the app is closed.';
  return <div className="alert-settings" aria-label="Alert settings" role="group">
    <Switch id="alert-phone" label="Phone alerts on this device" hint={phoneHint} checked={deviceOn} disabled={!supported || !settings.publicKey || busy === 'phone'} onChange={setPhone} />
    {['user', 'ngo'].includes(role) && <Switch id="alert-food" label="New food from stores" hint="When a store posts surplus you can reserve." checked={settings.newListingAlerts !== false} disabled={busy === 'food'} onChange={setNewFood} />}
    {message && <p className="alert-settings-note" role="status">{message}</p>}
  </div>;
}
