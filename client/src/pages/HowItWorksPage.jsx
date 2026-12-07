import { useRef } from 'react';
import { Link } from 'react-router-dom';
import '@fontsource/instrument-serif/400.css';
import { LogoMark } from '../components/Logo.jsx';
import { Plate, InlinePlate, Arrow, ScrubWords, useReveal, useScrubWords } from '../components/EditorialKit.jsx';
import './LandingPage.css';
import './PublicPages.css';

const STEPS = [
  { kind: 'store', swoosh: 'forest', title: 'Food partners post', detail: 'Verified merchants add a photo, portions, price, pickup cutoff, and clear storage and allergen information. Smart Restock reuses yesterday’s details.' },
  { kind: 'family', swoosh: 'amber', title: 'Neighbors reserve', detail: 'Buyers sign in with a free account, browse nearby listings, reserve as many packs as the store allows per buyer, and keep a QR pickup pass that lasts until the store’s cutoff.' },
  { kind: 'shelter', swoosh: 'tan', title: 'NGOs collect', detail: 'Verified shelters can reserve donation batches and get first access during optional 15-minute priority windows.' },
];

const SAFETY = [
  { kind: 'rescued', swoosh: 'forest', title: 'Clear handling details', detail: 'Every batch lists storage type, consume-within guidance, allergens, ingredients when supplied, and the merchant’s safe-until time.' },
  { kind: 'pass', swoosh: 'amber', title: 'Pickup cutoff enforced', detail: 'New listings need a future pickup window. Claims and merchant scans stop when the pickup or food-safe cutoff has passed.' },
  { kind: 'ensaymada', swoosh: 'forest', title: 'Pay at the counter', detail: 'Paid batches are settled at the verified storefront. SalbarKain takes no in-app payments and sends no buyer-store DMs.' },
];

const LOOP = 'Bread left on the shelf at closing time is on a family’s table by morning, and every pack that changes hands is counted.';

export default function HowItWorksPage() {
  const rootRef = useRef(null);
  const loopRef = useRef(null);
  const motion = useReveal(rootRef);
  useScrubWords(loopRef);

  return <main ref={rootRef} className={`lp pg ${motion ? 'lp-motion' : ''}`} id="main-content">
    <section className="lp-frame pg-hero" aria-labelledby="pg-title">
      <p className="lp-kicker"><LogoMark className="lp-kicker-mark" />Three steps, one local loop</p>
      <h1 id="pg-title" className="lp-display pg-hero-title">
        <span className="lp-line">Good food</span>
        <span className="lp-line">finds a table <InlinePlate kind="pandesal" /></span>
      </h1>
      <div className="pg-hero-foot">
        <Plate kind="donut" swoosh="forest" at="bl" className="pg-hero-plate" eager />
        <div className="pg-hero-copy">
          <p className="pg-lede">SalbarKain connects verified food partners with neighbors and shelters before safe pickup time runs out.</p>
          <div className="pg-actions">
            <Link className="lp-pill pg-pill" to="/">Explore live batches</Link>
            <Link className="lp-underline" to="/about">Why we started <Arrow /></Link>
          </div>
        </div>
      </div>
    </section>

    {/* Steps: the title stays pinned on the left while the steps scroll past on the right. */}
    <section className="lp-frame pg-steps" aria-labelledby="pg-steps-title">
      <div className="pg-steps-head">
        <h2 id="pg-steps-title" className="lp-display pg-section-title" data-reveal>How it works</h2>
        <p className="lp-small" data-reveal>From the store’s closing shelf to a neighbor’s table, usually within the same evening.</p>
      </div>
      <ol className="pg-step-list">
        {STEPS.map((step, index) => <li className="pg-step" key={step.title} data-reveal>
          <Plate kind={step.kind} swoosh={step.swoosh} at={index % 2 ? 'tr' : 'bl'} className="pg-step-plate" />
          <div className="pg-step-copy">
            <span className="pg-step-num" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
            <h3>{step.title}</h3>
            <p>{step.detail}</p>
          </div>
        </li>)}
      </ol>
    </section>

    <section className="lp-band" aria-labelledby="pg-safety-title">
      <div className="lp-frame">
        <div className="pg-band-head">
          <h2 id="pg-safety-title" className="lp-display pg-section-title" data-reveal>Food safety stays visible</h2>
          <p className="lp-small" data-reveal>Three rules every listing follows, so buyers and shelters know exactly what they are picking up.</p>
        </div>
        <div className="pg-cards">
          {SAFETY.map((item, index) => <article className="pg-card" key={item.title} data-reveal style={{ '--d': `${index * 90}ms` }}>
            <Plate kind={item.kind} swoosh={item.swoosh} at="tl" className="pg-card-plate" />
            <h3>{item.title}</h3>
            <p>{item.detail}</p>
          </article>)}
        </div>
      </div>
    </section>

    <section className="lp-frame lp-manifesto" aria-label="The loop in one line">
      <p ref={loopRef} className="lp-manifesto-text"><ScrubWords text={LOOP} /></p>
    </section>

    <section className="lp-frame lp-closing" aria-labelledby="pg-closing-title">
      <h2 id="pg-closing-title" className="lp-display lp-closing-title">Ready when the shop <InlinePlate kind="store" /> closes</h2>
      <p className="lp-closing-lede">See what’s left near you tonight. A free buyer account lets you reserve it and keep your pickup pass on your phone.</p>
      <div className="lp-pills">
        <Link className="lp-pill pg-pill" to="/">Explore live batches</Link>
        <Link className="lp-pill lp-pill-outline pg-pill" to="/about">About SalbarKain</Link>
      </div>
    </section>
  </main>;
}
