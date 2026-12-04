import { useEffect, useRef, useState } from 'react';

// Google's official "Sign in with Google" button (Google Identity Services).
// It only appears when VITE_GOOGLE_CLIENT_ID is set, and the script downloads
// only when the sign-in screen is opened.
const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID;
let scriptPromise = null;

function loadGoogleScript() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = () => (window.google?.accounts?.id ? resolve(window.google) : reject(new Error('Google script did not start')));
      script.onerror = () => { scriptPromise = null; reject(new Error('Google script failed to load')); };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

export default function GoogleSignInButton({ text = 'signin_with', onCredential, disabled = false }) {
  const slot = useRef(null);
  const callback = useRef(onCredential);
  const [failed, setFailed] = useState(false);

  useEffect(() => { callback.current = onCredential; }, [onCredential]);

  useEffect(() => {
    if (!CLIENT_ID) return undefined;
    let cancelled = false;
    loadGoogleScript().then((google) => {
      if (cancelled || !slot.current) return;
      google.accounts.id.initialize({
        client_id: CLIENT_ID,
        callback: (response) => { if (response?.credential) callback.current(response.credential); },
        ux_mode: 'popup',
        context: text === 'signup_with' ? 'signup' : 'signin',
      });
      slot.current.replaceChildren();
      google.accounts.id.renderButton(slot.current, {
        type: 'standard', theme: 'outline', size: 'large', shape: 'pill', text, logo_alignment: 'left',
        // Match the app's language; Google otherwise follows the browser or account language.
        locale: 'en',
        width: Math.max(220, Math.min(400, Math.round(slot.current.getBoundingClientRect().width) || 320)),
      });
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [text]);

  if (!CLIENT_ID) return null;
  return <div className={`auth-google${disabled ? ' is-busy' : ''}`}>
    <div className="auth-divider" role="separator"><span>or</span></div>
    <div ref={slot} className="auth-google-button" />
    {failed && <p className="form-error" role="alert">Google sign-in couldn’t load. Check your connection, or use your email and password.</p>}
  </div>;
}
