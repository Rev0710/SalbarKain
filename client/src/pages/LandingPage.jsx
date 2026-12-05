import { useEffect, useRef, useState } from 'react';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import { api } from '../utils/api.js';
import { useInstallPrompt } from '../utils/installPrompt.js';
import { LogoMark } from '../components/Logo.jsx';
import './LandingPage.css';

const FIGURES = [
  { value: '2.95M', label: 'tonnes of household food wasted in the Philippines every year', source: 'UNEP Food Waste Index 2024' },
  { value: '22.6%', label: 'of Filipino families went hungry at least once in the past three months', source: 'Social Weather Stations, September 2026' },
  { value: '288', label: 'tonnes of Iloilo City’s waste each day is biodegradable', source: 'UNDP Philippines' },
];

const WHO = [
  { role: 'user', name: 'Families and residents', note: 'Affordable meals close to home' },
  { role: 'ngo', name: 'NGOs and shelters', note: 'Free donations, first access' },
  { role: 'merchant', name: 'Bakeries and carinderias', note: 'Less waste, recovered income' },
  { role: null, name: 'Barangays and city offices', note: 'Clear data on rescued food (future pilot)' },
];

const HOW_LEFT = [
  { title: 'Stores post', detail: 'Before closing, verified partners list what’s left, with allergens and a pickup cutoff.' },
  { title: 'You reserve', detail: 'Hold up to five packs in a few taps. Shelters can claim donations in bulk.' },
];
const HOW_RIGHT = [
  { title: 'Pass in hand', detail: 'A QR code and a 6-character code, valid until the store’s cutoff.' },
  { title: 'Counted at the counter', detail: 'The store scans your pass, and the rescue joins your barangay’s record.' },
];

const PROMISES = [
  { kind: 'shield', swoosh: 'tan', title: 'Every partner is checked', detail: 'Stores upload a business permit and shelters their accreditation before they can post or receive food.' },
  { kind: 'scale', swoosh: 'amber', title: 'Fair for every neighbor', detail: 'Up to five packs per resident, and no one can hold a whole batch. Unclaimed food goes back on sale.' },
  { kind: 'flag', swoosh: 'forest', title: 'Unsafe food comes down fast', detail: 'People who picked up a batch can report a problem. Repeated verified reports hide it right away.' },
];

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Plate artwork lives in /public/plates (kept out of the offline precache).
const PLATE_FILES = {
  family: 'residents', city: 'iloilo-city', rescued: 'rescued-food', shelter: 'ngos-and-shelters',
  kitchen: 'community-kitchens', store: 'partner-stores', pass: 'pickup-pass',
  shield: 'verified-partners', scale: 'fair-share', flag: 'report-and-recall',
};

// A plate sits on a coloured crescent ("swoosh") that peeks out from one side.
// at: bl / br / tl / tr picks the side; tb draws two arcs, above and below.
// Each crescent rolls its own shape, tilt, size and pattern once, when the
// plate mounts: the page differs per visit but never reshuffles mid-read.
// Shapes and patterns are dealt from shuffled decks so neighbours don't repeat.
const SWOOSH_SHAPES = ['circle', 'blob', 'blob-2', 'pebble', 'squircle', 'arch'];
const SWOOSH_PATTERNS = ['dots', 'stripes', 'grid', 'waves', 'zigzag', 'rings'];
const decks = {};
function deal(name, items) {
  if (!decks[name]?.length) decks[name] = [...items].sort(() => Math.random() - .5);
  return decks[name].pop();
}
function rollSwoosh() {
  return {
    shape: deal('shape', SWOOSH_SHAPES),
    pattern: deal('pattern', SWOOSH_PATTERNS),
    style: { '--sr': `${Math.round(Math.random() * 50 - 25)}deg`, '--ss': (0.94 + Math.random() * 0.12).toFixed(3) },
  };
}

function Swoosh({ extra = '' }) {
  const [look] = useState(rollSwoosh);
  return <span className={`lp-swoosh lp-shape-${look.shape} lp-pattern-${look.pattern} ${extra}`} style={look.style} />;
}

function Plate({ kind, className = '', eager = false, swoosh = 'amber', at = 'bl' }) {
  return <div className={`lp-plate lp-swoosh-${swoosh} lp-at-${at} ${className}`} aria-hidden="true">
    <Swoosh />
    {at === 'tb' && <Swoosh extra="lp-swoosh-2" />}
    <img className="lp-plate-img" src={`/plates/${PLATE_FILES[kind]}.png`} alt="" width="720" height="713" loading={eager ? 'eager' : 'lazy'} decoding="async" draggable="false" />
  </div>;
}

// Small plate set into a headline; uses the 200px cut of the artwork.
// letter: the plate stands in for the letter O inside a word.
function InlinePlate({ kind, letter = false }) {
  return <span className={`lp-inline-plate ${letter ? 'lp-inline-o' : ''}`} aria-hidden="true"><img src={`/plates/${PLATE_FILES[kind]}-sm.png`} alt="" width="200" height="198" decoding="async" draggable="false" /></span>;
}

function Arrow() {
  return <svg className="lp-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 12L12 4M5 4h7v7" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>;
}

function InstallApp() {
  const { state, install } = useInstallPrompt();
  const [message, setMessage] = useState('');
  if (state === 'installed') return <p className="lp-small">SalbarKain is installed on this device. Open it from your home screen anytime.</p>;
  if (state === 'ios') return <p className="lp-small">On iPhone or iPad: tap <strong>Share</strong> in Safari, then <strong>Add to Home Screen</strong>.</p>;
  if (state === 'prompt') return <div className="lp-install-actions">
    <button type="button" className="lp-underline" onClick={async () => { const outcome = await install(); setMessage(outcome === 'accepted' ? 'Installing SalbarKain on this device.' : 'You can install it later from this page.'); }}>Install the app</button>
    {message && <p className="lp-small" role="status">{message}</p>}
  </div>;
  return <p className="lp-small">Open this page in Chrome, Edge or Safari on your phone and choose <strong>Add to Home Screen</strong>.</p>;
}

function useReveal(rootRef) {
  const [motion, setMotion] = useState(false);
  useEffect(() => {
    const root = rootRef.current;
    if (!root || reducedMotion() || !('IntersectionObserver' in window)) return undefined;
    setMotion(true);
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => { if (entry.isIntersecting) { entry.target.classList.add('is-in'); observer.unobserve(entry.target); } });
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.1 });
    root.querySelectorAll('[data-reveal], .lp-plate').forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, [rootRef]);
  return motion;
}

function useScrubWords(ref) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const words = [...element.querySelectorAll('[data-word]')];
    if (reducedMotion()) { words.forEach(word => { word.style.opacity = '1'; }); return undefined; }
    let frame = 0;
    const update = () => {
      frame = 0;
      const rect = element.getBoundingClientRect();
      const viewport = window.innerHeight;
      const progress = Math.min(1, Math.max(0, (viewport * 0.85 - rect.top) / (rect.height + viewport * 0.3)));
      const lit = progress * words.length;
      words.forEach((word, index) => { word.style.opacity = String(0.18 + 0.82 * Math.min(1, Math.max(0, lit - index))); });
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => { window.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule); if (frame) window.cancelAnimationFrame(frame); };
  }, [ref]);
}

const MANIFESTO = 'We picture an Iloilo where the bread left on a shelf at eight in the evening becomes breakfast for a family by morning, and where every rescued pack is counted, so the whole city can see what it saved.';

export default function LandingPage({ onSignIn, onRegister }) {
  const rootRef = useRef(null);
  const manifestoRef = useRef(null);
  const motion = useReveal(rootRef);
  useScrubWords(manifestoRef);
  const [impact, setImpact] = useState(null);

  useEffect(() => {
    let active = true;
    api.get('/stats/impact').then(({ data }) => { if (active) setImpact(data?.data || null); }).catch(() => { /* The page works without live numbers. */ });
    return () => { active = false; };
  }, []);
  const packs = Number(impact?.mealsSaved) || 0;
  const kilos = Number(impact?.foodKg) || 0;

  return <main ref={rootRef} className={`lp ${motion ? 'lp-motion' : ''}`} id="main-content">
    {/* ---------- Vision hero ---------- */}
    <section className="lp-hero lp-frame" aria-labelledby="lp-title">
      <div className="lp-rail lp-rail-left" aria-hidden="true"><span>Iloilo City</span><i /></div>
      <div className="lp-rail lp-rail-right" aria-hidden="true"><i /><span>Since 2026</span></div>

      <p className="lp-kicker"><LogoMark className="lp-kicker-mark" />A surplus-food rescue platform for Iloilo</p>
      <h1 id="lp-title" className="lp-display lp-hero-title">
        <span className="lp-line"><span className="lp-sr">No good meal</span><span aria-hidden="true">No G<InlinePlate kind="family" letter />od meal</span></span>
        <span className="lp-line">left behind</span>
      </h1>

      <div className="lp-hero-row">
        <Plate kind="rescued" swoosh="forest" at="bl" className="lp-hero-plate-a" eager />
        <div className="lp-hero-copy">
          <div className="lp-rule-row"><span className="lp-num">Our vision</span></div>
          <p>Every evening, good food in Iloilo is thrown away while families nearby go without. SalbarKain connects stores that have food left with the neighbors and shelters who need it, before it reaches the bin.</p>
          <button type="button" className="lp-underline" onClick={onSignIn}>Already a member? Sign in</button>
        </div>
        <button type="button" className="lp-orb" onClick={() => onRegister('user')}><span>Join the<br />rescue</span></button>
        <div className="lp-hero-side">
          <Plate kind="city" swoosh="amber" at="br" className="lp-hero-plate-b" eager />
          <p className="lp-small">Built for Iloilo City<br />and nearby towns</p>
        </div>
      </div>
    </section>

    {/* ---------- Vision statement, editorial split ---------- */}
    <section className="lp-frame lp-vision" aria-labelledby="lp-vision-title">
      <div className="lp-vision-copy" data-reveal>
        <h2 id="lp-vision-title" className="lp-display lp-section-title">
          <span className="lp-line">Feed people,</span>
          <span className="lp-line">not the</span>
          <span className="lp-line">landfill <InlinePlate kind="store" /></span>
        </h2>
        <div className="lp-vision-foot">
          <img className="lp-thumb" src="/plates/ngos-and-shelters-sm.png" alt="" width="200" height="198" loading="lazy" decoding="async" />
          <p>SalbarKain, from <em>salbar</em> “to save” and <em>kain</em> “to eat”, turns closing-time surplus into a short, fair handoff that works on any phone.</p>
          <button type="button" className="lp-underline lp-caps" onClick={() => onRegister('user')}>Join free</button>
        </div>
      </div>
      <Plate kind="kitchen" swoosh="tan" at="br" className="lp-vision-plate" />
    </section>

    {/* ---------- The gap ---------- */}
    <section className="lp-frame lp-gap" aria-labelledby="lp-gap-title">
      <div className="lp-section-head">
        <span className="lp-num">01</span>
        <h2 id="lp-gap-title" className="lp-display lp-section-title">The gap we close</h2>
        <p className="lp-small">Context figures, not a measure of what one platform can rescue.</p>
      </div>
      <dl className="lp-figures">
        {FIGURES.map((figure, index) => <div key={figure.value} className="lp-figure" data-reveal style={{ '--d': `${index * 90}ms` }}>
          <dt className="lp-display">{figure.value}</dt>
          <dd>{figure.label}<cite>{figure.source}</cite></dd>
        </div>)}
      </dl>
    </section>

    {/* ---------- Who we help ---------- */}
    <section className="lp-frame lp-who" aria-labelledby="lp-who-title">
      <div className="lp-section-head">
        <span className="lp-num">02</span>
        <h2 id="lp-who-title" className="lp-display lp-section-title">Who we help</h2>
        <p className="lp-small">One platform, four kinds of neighbors.</p>
      </div>
      <div className="lp-who-grid">
        <Plate kind="family" swoosh="forest" at="bl" className="lp-who-plate-a" />
        <ul className="lp-list" data-reveal>
          {WHO.map(item => <li key={item.name}>
            {item.role
              ? <button type="button" onClick={() => onRegister(item.role)}><span><strong>{item.name}</strong><small>{item.note}</small></span><Arrow /></button>
              : <div className="lp-list-static"><span><strong>{item.name}</strong><small>{item.note}</small></span></div>}
          </li>)}
        </ul>
        <Plate kind="shelter" swoosh="tan" at="tr" className="lp-who-plate-b" />
        <p className="lp-who-note">Residents reserve food for less. Verified shelters receive donations for free. Stores recover income from food that would have been thrown out.</p>
        <Plate kind="store" swoosh="forest" at="tl" className="lp-who-plate-c" />
        <button type="button" className="lp-orb lp-orb-small" onClick={() => onRegister('merchant')}><span>Register<br />a store</span></button>
      </div>
    </section>

    {/* ---------- How we help ---------- */}
    <section className="lp-band" aria-labelledby="lp-how-title">
      <div className="lp-frame">
        <h2 id="lp-how-title" className="lp-display lp-section-title lp-center">How we help</h2>
        <div className="lp-how">
          <ol className="lp-how-col">
            {HOW_LEFT.map((step, index) => <li key={step.title} data-reveal style={{ '--d': `${index * 90}ms` }}>
              <p>{step.detail}</p>
              <h3><span>{String(index + 1).padStart(2, '0')}</span>{step.title}<Arrow /></h3>
            </li>)}
          </ol>
          <Plate kind="pass" swoosh="amber" at="tb" className="lp-how-plate" />
          <ol className="lp-how-col" start={3}>
            {HOW_RIGHT.map((step, index) => <li key={step.title} data-reveal style={{ '--d': `${(index + 2) * 90}ms` }}>
              <p>{step.detail}</p>
              <h3><span>{String(index + 3).padStart(2, '0')}</span>{step.title}<Arrow /></h3>
            </li>)}
          </ol>
        </div>
      </div>
    </section>

    {/* ---------- Manifesto ---------- */}
    <section className="lp-frame lp-manifesto" aria-label="What we picture">
      <p ref={manifestoRef} className="lp-manifesto-text">
        {MANIFESTO.split(' ').map((word, index) => <span key={`${word}-${index}`} data-word>{word} </span>)}
      </p>
      <p className="lp-live" aria-live="polite">{packs > 0
        ? <>So far, neighbors have picked up <strong>{packs.toLocaleString('en-PH')}</strong> {packs === 1 ? 'pack' : 'packs'} of rescued food, about <strong>{kilos.toLocaleString('en-PH', { maximumFractionDigits: 1 })} kg</strong> kept out of the bin.</>
        : 'Partner stores are setting up. Join now to see food as soon as it’s posted.'}</p>
    </section>

    {/* ---------- Promises ---------- */}
    <section className="lp-frame lp-promises" aria-labelledby="lp-promises-title">
      <h2 id="lp-promises-title" className="lp-display lp-section-title lp-center">Help you can trust</h2>
      <p className="lp-small lp-center lp-promises-lede">Rescue only works if people trust it. These rules are built into the platform, not left to chance.</p>
      <ul className="lp-promise-row">
        {PROMISES.map((item, index) => <li key={item.title} className={index === 1 ? 'is-feature' : ''} data-reveal style={{ '--d': `${index * 110}ms` }}>
          <div className="lp-promise-art">
            <Plate kind={item.kind} swoosh={item.swoosh} at="tl" />
            {index === 1 && <button type="button" className="lp-orb lp-orb-small lp-promise-orb" onClick={() => onRegister('user')}><span>Join the<br />rescue</span></button>}
          </div>
          <div className="lp-promise-text">
            <h3>{item.title}<svg className="lp-arrow lp-arrow-down" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 5v7H5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg></h3>
            <p>{item.detail}</p>
          </div>
        </li>)}
      </ul>
    </section>

    {/* ---------- Closing ---------- */}
    <section className="lp-frame lp-closing" aria-labelledby="lp-closing-title">
      <h2 id="lp-closing-title" className="lp-display lp-closing-title">Let’s rescue it <InlinePlate kind="pass" /> together</h2>
      <p className="lp-closing-lede">Create a free account to see what’s left near you tonight, or register your store or organization to start rescuing food with us.</p>
      <div className="lp-pills">
        <button type="button" className="lp-pill lp-pill-outline" onClick={() => onRegister('merchant')}>Register your store</button>
        <button type="button" className="lp-pill" onClick={() => onRegister('user')}>Join the rescue</button>
      </div>
      <p className="lp-closing-links">
        <button type="button" className="lp-underline" onClick={() => onRegister('ngo')}>Register your organization</button>
        <button type="button" className="lp-underline" onClick={onSignIn}>Sign in</button>
      </p>
      <div className="lp-install">
        <p><strong>Keep it on your phone.</strong> SalbarKain installs like an app, with no app store needed, and your pickup pass opens even with a weak signal.</p>
        <InstallApp />
      </div>
    </section>
  </main>;
}
