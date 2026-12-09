// Shared pieces of the editorial public pages (landing, How it works, About):
// plate artwork on random crescents, scroll reveals and the word scrub.
// Styles live in pages/LandingPage.css (.lp-*).
import { useEffect, useState } from 'react';

export const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Plate artwork lives in /public/plates (kept out of the offline precache).
export const PLATE_FILES = {
  family: 'residents', city: 'iloilo-city', rescued: 'rescued-food', shelter: 'ngos-and-shelters',
  kitchen: 'community-kitchens', store: 'partner-stores', pass: 'pickup-pass',
  shield: 'verified-partners', scale: 'fair-share', flag: 'report-and-recall',
  // Bakery pieces break up the run of plates. Vector art: one file serves every size.
  donut: 'donut.svg', pandesal: 'pandesal.svg', ensaymada: 'ensaymada.svg',
};
// Photos ship as WebP in three cuts (200 / 400 / 720 px); the PNG stays as the
// fallback src. Phones pick a small cut instead of the 400 KB original.
export function artSrc(kind, small = false) {
  const file = PLATE_FILES[kind];
  return file.endsWith('.svg') ? `/plates/${file}` : `/plates/${file}${small ? '-sm' : ''}.png`;
}
export function artSrcSet(kind, small = false) {
  const file = PLATE_FILES[kind];
  if (file.endsWith('.svg')) return undefined;
  return small ? `/plates/${file}-sm.webp 200w, /plates/${file}-md.webp 400w` : `/plates/${file}-sm.webp 200w, /plates/${file}-md.webp 400w, /plates/${file}.webp 720w`;
}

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

export function Plate({ kind, className = '', eager = false, swoosh = 'amber', at = 'bl', sizes = '(max-width: 700px) 72vw, 36vw' }) {
  return <div className={`lp-plate lp-swoosh-${swoosh} lp-at-${at} ${className}`} aria-hidden="true">
    <Swoosh />
    {at === 'tb' && <Swoosh extra="lp-swoosh-2" />}
    <img className="lp-plate-img" src={artSrc(kind)} srcSet={artSrcSet(kind)} sizes={sizes} alt="" width="720" height="713" loading={eager ? 'eager' : 'lazy'} decoding="async" draggable="false" />
  </div>;
}

// Small plate set into a headline; uses the 200px cut of the artwork.
// letter: the plate stands in for the letter O inside a word.
export function InlinePlate({ kind, letter = false }) {
  return <span className={`lp-inline-plate ${letter ? 'lp-inline-o' : ''}`} aria-hidden="true"><img src={artSrc(kind, true)} srcSet={artSrcSet(kind, true)} sizes="(max-width: 700px) 60px, 130px" alt="" width="200" height="198" decoding="async" draggable="false" /></span>;
}

export function Arrow() {
  return <svg className="lp-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 12L12 4M5 4h7v7" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>;
}

// Fades [data-reveal] blocks and plates in as they scroll into view.
// Returns true once motion is on, so the root can add .lp-motion.
export function useReveal(rootRef) {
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

// Lights the [data-word] spans of a paragraph one by one as it scrolls past.
export function useScrubWords(ref) {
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
      words.forEach((word, index) => { word.style.opacity = String(0.5 + 0.5 * Math.min(1, Math.max(0, lit - index))); });
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => { window.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule); if (frame) window.cancelAnimationFrame(frame); };
  }, [ref]);
}

// Splits a sentence into [data-word] spans for useScrubWords.
export function ScrubWords({ text }) {
  return text.split(' ').map((word, index) => <span key={`${word}-${index}`} data-word>{word} </span>);
}
