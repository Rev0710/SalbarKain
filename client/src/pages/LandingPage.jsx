import { useEffect, useState } from 'react';
import { api } from '../utils/api.js';
import { useInstallPrompt } from '../utils/installPrompt.js';
import './LandingPage.css';

const STEPS = [
  { when: 'Before closing', title: 'Stores post what’s left', detail: 'Verified bakeries and carinderias list leftover packs with the price, allergens, and the time you need to pick up by.' },
  { when: 'In a few taps', title: 'You reserve up to 5 packs', detail: 'Pick something nearby and get a pickup pass with a QR code and a 6-character code. The food is held for you.' },
  { when: 'At the counter', title: 'Show your pass, take it home', detail: 'The store scans your code before handing over the food, so every rescue is real and counted for your barangay.' },
];

const SAFEGUARDS = [
  { title: 'Every store and shelter is checked', detail: 'Partners upload a permit or accreditation, and the SalbarKain team reviews it before they can post or receive food.' },
  { title: 'Allergens and storage on every listing', detail: 'You see what’s inside, how it was stored, and how soon to eat it before you reserve.' },
  { title: 'Unsafe food comes down fast', detail: 'People who picked up a batch can report a problem. Two verified reports hide it and cancel pending pickups.' },
  { title: 'Your details stay small', detail: 'We ask for a name, email, and mobile number for pickups. Stores see your first name and a masked code, not your full pass.' },
];

function EveningShelf() {
  return <svg className="lp-scene" viewBox="0 0 480 420" role="img" aria-labelledby="lp-scene-title">
    <title id="lp-scene-title">Leftover pandesal moves from a bakery shelf into a bayong while a pickup pass appears.</title>
    <rect className="lp-scene-sky" x="0" y="0" width="480" height="420" rx="28" />
    <g className="lp-scene-window" aria-hidden="true">
      <rect x="300" y="40" width="140" height="96" rx="10" />
      <path d="M370 40v96M300 88h140" />
    </g>
    <g className="lp-clock" aria-hidden="true">
      <circle cx="92" cy="86" r="46" />
      <path className="lp-clock-hour" d="M92 86V62" />
      <path className="lp-clock-minute" d="M92 86h30" />
      <circle cx="92" cy="86" r="5" className="lp-clock-pin" />
    </g>
    <path className="lp-shelf" d="M36 196h236" aria-hidden="true" />
    <g aria-hidden="true">
      <g className="lp-bun lp-bun-1"><ellipse cx="82" cy="176" rx="30" ry="20" /><path d="M64 172c8-7 28-7 36 0" /></g>
      <g className="lp-bun lp-bun-2"><ellipse cx="152" cy="176" rx="30" ry="20" /><path d="M134 172c8-7 28-7 36 0" /></g>
      <g className="lp-bun lp-bun-3"><ellipse cx="222" cy="176" rx="30" ry="20" /><path d="M204 172c8-7 28-7 36 0" /></g>
    </g>
    <g className="lp-pass" aria-hidden="true">
      <rect x="52" y="246" width="196" height="132" rx="16" />
      <g className="lp-qr">
        <rect x="70" y="266" width="22" height="22" /><rect x="118" y="266" width="22" height="22" /><rect x="70" y="314" width="22" height="22" />
        <rect x="98" y="270" width="10" height="10" /><rect x="98" y="292" width="10" height="10" /><rect x="110" y="304" width="10" height="10" />
        <rect x="98" y="318" width="10" height="10" /><rect x="122" y="318" width="18" height="10" /><rect x="128" y="300" width="10" height="10" />
      </g>
      <text x="152" y="290" className="lp-pass-label">Pickup by</text>
      <text x="152" y="314" className="lp-pass-time">8:30 PM</text>
      <text x="70" y="362" className="lp-pass-code">K7M9P2</text>
    </g>
    <g className="lp-bayong" aria-hidden="true">
      <path className="lp-bayong-handle" d="M300 262c0-44 104-44 104 0" />
      <path className="lp-bayong-body" d="M276 262h152l-14 122H290Z" />
      <path className="lp-bayong-weave" d="M282 290h140M285 316h134M288 342h128M291 368h122M310 262l-6 122M342 262v122M374 262l6 122M404 262l-8 122" />
      <g className="lp-bayong-fill">
        <ellipse cx="320" cy="262" rx="26" ry="14" /><ellipse cx="352" cy="256" rx="26" ry="14" /><ellipse cx="384" cy="262" rx="26" ry="14" />
      </g>
    </g>
  </svg>;
}

function InstallApp() {
  const { state, install } = useInstallPrompt();
  const [message, setMessage] = useState('');
  if (state === 'installed') return <p className="lp-install-note">SalbarKain is installed on this device. Open it from your home screen anytime.</p>;
  if (state === 'ios') return <p className="lp-install-note">On iPhone or iPad: tap the <strong>Share</strong> button in Safari, then <strong>Add to Home Screen</strong>.</p>;
  if (state === 'prompt') return <div className="lp-install-actions">
    <button type="button" className="lp-button lp-button-quiet" onClick={async () => { const outcome = await install(); setMessage(outcome === 'accepted' ? 'Installing SalbarKain on this device.' : 'You can install it later from this page.'); }}>Install the app</button>
    {message && <p className="lp-install-note" role="status">{message}</p>}
  </div>;
  return <p className="lp-install-note">Open this page in Chrome, Edge, or Safari on your phone and use <strong>Add to Home Screen</strong> or <strong>Install app</strong> from the browser menu.</p>;
}

export default function LandingPage({ onSignIn, onRegister }) {
  const [impact, setImpact] = useState(null);
  useEffect(() => {
    let active = true;
    api.get('/stats/impact').then(({ data }) => { if (active) setImpact(data?.data || null); }).catch(() => { /* The page works without live numbers. */ });
    return () => { active = false; };
  }, []);
  const packs = Number(impact?.mealsSaved) || 0;
  const kilos = Number(impact?.foodKg) || 0;

  return <main className="lp" id="main-content">
    <section className="lp-hero" aria-labelledby="lp-title">
      <div className="lp-hero-copy">
        <p className="lp-place">Iloilo City and nearby towns</p>
        <h1 id="lp-title" className="lp-title">Closing time is pickup&nbsp;time.</h1>
        <p className="lp-lede">Bakeries and carinderias post the food they have left before they close. Reserve it for less, pick it up with a QR pass, and keep good food out of the bin.</p>
        <div className="lp-actions">
          <button type="button" className="lp-button lp-button-primary" onClick={() => onRegister('user')}>Create a free account</button>
          <button type="button" className="lp-button lp-button-secondary" onClick={onSignIn}>Sign in</button>
        </div>
        <p className="lp-impact" aria-live="polite">{packs > 0
          ? <>So far, neighbors have picked up <strong>{packs.toLocaleString('en-PH')}</strong> {packs === 1 ? 'pack' : 'packs'} of rescued food, about <strong>{kilos.toLocaleString('en-PH', { maximumFractionDigits: 1 })} kg</strong> kept out of the bin.</>
          : 'Partner stores are setting up. Create an account now to see food as soon as it’s posted.'}</p>
      </div>
      <div className="lp-hero-art"><EveningShelf /></div>
    </section>

    <section className="lp-section lp-steps" aria-labelledby="lp-steps-title">
      <h2 id="lp-steps-title" className="lp-heading">How a pickup works</h2>
      <ol className="lp-step-list">
        {STEPS.map(step => <li key={step.title} className="lp-step">
          <span className="lp-step-when">{step.when}</span>
          <h3>{step.title}</h3>
          <p>{step.detail}</p>
        </li>)}
      </ol>
    </section>

    <section className="lp-section lp-audience" aria-labelledby="lp-audience-title">
      <h2 id="lp-audience-title" className="lp-heading">Who SalbarKain is for</h2>
      <dl className="lp-audience-list">
        <div className="lp-audience-row">
          <dt>Residents</dt>
          <dd><p>Find discounted food near you tonight, reserve it, and see how much you’ve helped rescue.</p><button type="button" className="lp-link" onClick={() => onRegister('user')}>Create a resident account</button></dd>
        </div>
        <div className="lp-audience-row">
          <dt>Bakeries, eateries, and groceries</dt>
          <dd><p>Sell or donate what’s left at the end of the day in under a minute, and confirm each pickup at your counter.</p><button type="button" className="lp-link" onClick={() => onRegister('merchant')}>Register your store</button></dd>
        </div>
        <div className="lp-audience-row">
          <dt>NGOs and shelters</dt>
          <dd><p>Get first access to free donations and priority batches, and receive food that stores send straight to you.</p><button type="button" className="lp-link" onClick={() => onRegister('ngo')}>Register your organization</button></dd>
        </div>
      </dl>
    </section>

    <section className="lp-section lp-safety" aria-labelledby="lp-safety-title">
      <h2 id="lp-safety-title" className="lp-heading">What keeps it safe</h2>
      <ul className="lp-safety-list">
        {SAFEGUARDS.map(item => <li key={item.title}><h3>{item.title}</h3><p>{item.detail}</p></li>)}
      </ul>
    </section>

    <section className="lp-section lp-install" aria-labelledby="lp-install-title">
      <div>
        <h2 id="lp-install-title" className="lp-heading">Keep it on your phone</h2>
        <p className="lp-install-lede">SalbarKain installs like an app on Android, iPhone, and computers, with no app store needed. Your pickup pass opens even with a weak signal.</p>
      </div>
      <InstallApp />
    </section>

    <section className="lp-closing" aria-labelledby="lp-closing-title">
      <h2 id="lp-closing-title">Something good is still on a shelf near you.</h2>
      <div className="lp-actions">
        <button type="button" className="lp-button lp-button-light" onClick={() => onRegister('user')}>Create a free account</button>
        <button type="button" className="lp-button lp-button-outline-light" onClick={onSignIn}>Sign in</button>
      </div>
    </section>
  </main>;
}
