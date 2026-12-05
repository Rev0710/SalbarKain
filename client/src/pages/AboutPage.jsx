import { useRef } from 'react';
import { Link } from 'react-router-dom';
import '@fontsource/instrument-serif/400.css';
import { LogoMark } from '../components/Logo.jsx';
import { Plate, InlinePlate, Arrow, ScrubWords, useReveal, useScrubWords } from '../components/EditorialKit.jsx';
import './LandingPage.css';
import './PublicPages.css';

const FIGURES = [
  { value: '~288', unit: 'tons a day', label: 'Biodegradable and organic waste generated in Iloilo City', source: 'UNDP Philippines, 2026' },
  { value: '1,717', unit: 'metric tons a day', label: 'Food wasted in the Philippines', source: 'DOST-FNRI' },
  { value: '2.95M', unit: 'tonnes a year', label: 'Estimated Philippine food waste', source: 'UNEP' },
  { value: '20–23%', unit: 'of families', label: 'Reporting involuntary hunger (20.3%–22.6%)', source: 'SWS, 2026' },
];

const WHY = 'Every evening, safe food in Iloilo is thrown out a few streets away from families who would have eaten it. The gap is not the food. It is the hour, the distance and the trust in between.';

export default function AboutPage() {
  const rootRef = useRef(null);
  const whyRef = useRef(null);
  const motion = useReveal(rootRef);
  useScrubWords(whyRef);

  return <main ref={rootRef} className={`lp pg ${motion ? 'lp-motion' : ''}`} id="main-content">
    <section className="lp-frame pg-hero" aria-labelledby="pg-title">
      <p className="lp-kicker"><LogoMark className="lp-kicker-mark" />About SalbarKain</p>
      <h1 id="pg-title" className="lp-display pg-hero-title">
        <span className="lp-line">A neighborhood loop</span>
        <span className="lp-line"><span className="lp-sr">for surplus food</span><span aria-hidden="true">for surplus f<InlinePlate kind="ensaymada" letter />od</span></span>
      </h1>
      <div className="pg-hero-foot">
        <Plate kind="kitchen" swoosh="amber" at="br" className="pg-hero-plate" eager />
        <div className="pg-hero-copy">
          <p className="pg-lede">From <em>salbar</em>, “to save”, and <em>kain</em>, “to eat”. We help local merchants share safe unsold food with nearby households and verified community shelters.</p>
          <div className="pg-actions">
            <Link className="lp-pill pg-pill" to="/how-it-works">See how it works</Link>
            <Link className="lp-underline" to="/">Explore live batches <Arrow /></Link>
          </div>
        </div>
      </div>
    </section>

    <section className="lp-frame pg-split" aria-label="Mission and vision">
      <article className="pg-split-item" data-reveal>
        <p className="lp-caps pg-split-label">Our mission</p>
        <h2 className="pg-statement">Less waste, easier access.</h2>
        <p className="pg-split-text">Eliminate daily commercial food waste while making nutritious meals accessible to every household and shelter.</p>
        <Plate kind="rescued" swoosh="forest" at="bl" className="pg-split-plate" />
      </article>
      <article className="pg-split-item" data-reveal style={{ '--d': '120ms' }}>
        <p className="lp-caps pg-split-label">Our vision</p>
        <h2 className="pg-statement">Rescue food in every community.</h2>
        <p className="pg-split-text">Build zero-waste circular food ecosystems across every Philippine barangay and municipality.</p>
        <Plate kind="city" swoosh="tan" at="tr" className="pg-split-plate" />
      </article>
    </section>

    <section className="lp-frame lp-manifesto" aria-label="Why food rescue matters">
      <p ref={whyRef} className="lp-manifesto-text"><ScrubWords text={WHY} /></p>
    </section>

    <section className="lp-frame pg-figures-wrap" aria-labelledby="pg-figures-title">
      <div className="pg-band-head">
        <h2 id="pg-figures-title" className="lp-display pg-section-title" data-reveal>Why food rescue matters</h2>
        <p className="lp-small" data-reveal>Research figures supplied for the SalbarKain civic-tech pilot. Local totals vary by source, year and measurement method.</p>
      </div>
      <dl className="lp-figures pg-figures">
        {FIGURES.map((item, index) => <div className="lp-figure" key={item.label} data-reveal style={{ '--d': `${index * 80}ms` }}>
          <dt className="lp-display">{item.value}</dt>
          <dd><span className="pg-figure-unit">{item.unit}</span>{item.label}<cite>{item.source}</cite></dd>
        </div>)}
      </dl>
    </section>

    <section className="pg-model" aria-labelledby="pg-model-title">
      <div className="lp-frame pg-model-inner">
        <div className="pg-model-copy" data-reveal>
          <p className="lp-caps pg-model-label">How we keep it free</p>
          <h2 id="pg-model-title" className="lp-display pg-model-title">A ₱0-cost civic impact model</h2>
          <p className="pg-model-text">The platform uses free hosting tiers, open map data and a transparent impact ledger, so partners and the SalbarKain team can see the food rescued and the emissions diverted.</p>
          <Link className="lp-pill pg-pill pg-pill-cream" to="/how-it-works">See how it works</Link>
        </div>
        <Plate kind="pandesal" swoosh="amber" at="bl" className="pg-model-plate" />
      </div>
    </section>
  </main>;
}
