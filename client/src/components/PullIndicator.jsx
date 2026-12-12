// The SalbarKain logo that drops in under the header while the page is pulled
// down: its white ring fills as you pull, the food mark grows in, and it keeps
// spinning its ring while the page refreshes (same look as the opening splash).
// Pair it with usePullToRefresh.
const DOTS = ['M98.3 58.1a2.1 2.1 0 1 1 2.2 3.5 2.1 2.1 0 0 1-2.2-3.5Z', 'M57.2 57.7a2.7 2.7 0 1 1 2.4 5 2.7 2.7 0 0 1-2.4-5Z', 'M79.5 68.1a2.7 2.7 0 1 1 2.7 4.8 2.7 2.7 0 0 1-2.7-4.8Z', 'M44.3 66.9a2.6 2.6 0 1 1 2.7 4.8 2.6 2.6 0 0 1-2.7-4.8Z', 'M72 60.8a2.7 2.7 0 1 1 1.9 5.2A2.7 2.7 0 0 1 72 60.8Z'];

export default function PullIndicator({ distance, phase, threshold, label = 'Updating' }) {
  const progress = Math.min(1, distance / threshold);
  return <>
    <div className={`pull-indicator is-${phase}`} style={{ '--pull': `${distance}px`, '--pull-progress': progress }} aria-hidden="true">
      <svg className="pull-logo" viewBox="0 0 250 250">
        <circle cx="125" cy="125" r="125" fill="#123524" />
        <circle className="pull-ring-track" cx="125" cy="125" r="108" pathLength="1" />
        <circle className="pull-ring" cx="125" cy="125" r="108" pathLength="1" />
        <g className="pull-mark"><svg x="52" y="57" width="146" height="132" viewBox="0 0 137 123">
          <path d="M26.3 87.1C22.6 61.5 40.5 47 64.3 45.7c7.1-.4 12.1.9 18.7 3.4 17.9-6.4 30.3 6.1 33.2 23.4l14.9-2.5c.5 9 .2 17.6-4.4 25.5-6.8 11.8-18.3 12.4-30.3 14.4l-23.3 3.8-19.2 3.1c-4.4.7-9.1 1.7-13.5 1.7-17-.1-25.4-13.9-29.1-29l14.9-2.4Z" fill="#F4EAD5" />
          <path d="M25.3 87.9C21.6 61.8 39.7 47 63.8 45.7c7.2-.4 12.2.9 19 3.4 18.2-6.5 30.7 6.3 33.7 23.9l-15.2 2.5-75.9 12.4Z" fill="#F0A73B" />
          <path d="M83.1 49.8c17.9-6.4 30.2 6.1 33.1 23.4l-14.9 2.4c-1.6-11.3-8.1-20.6-18.2-25.8Z" fill="#B96A0D" />
          {DOTS.map(d => <path key={d} d={d} fill="#F3E7D2" />)}
          <path d="M30 97.2c6.7-1.3 14-2.3 20.7-3.4l39.7-6.5 15.9-2.6c2-.3 7.6-2 9 0 .2 1.1.1 1.5-.2 2.5-5.3 1.2-12.5 2.1-17.9 3l-33.3 5.4c-9.4 1.5-18.9 3.1-28.3 4.6-1.7.3-4.7 1.4-5.9-.5-.2-1.2-.1-1.4.2-2.5Z" fill="#858F7F" />
          <path d="M42.9 106.2c6.4-1 60.8-10.3 62.1-10 .7.2.8.4 1.2.9-.1.9 0 .5-.6 1.4-3.2.8-9.9 1.7-13.3 2.3l-24.7 4-16.3 2.7c-2.5.4-5.2.9-7.7 1.1-.7 0-.9-.3-1.3-.6-.1-.7.2-1.1.6-1.8Z" fill="#858F7F" />
          <path d="M61.9 9.4c.9-.2 4.1-.5 5.2-.6 11.9-1.3 23.9 1.1 34.5 6.7 2.5 1.3 8.2 4.3 9.2 7.1.7 2.2-1.2 5-3.4 5.5-2.6.7-7.2-2.9-9.5-4.2C74 10.2 38.5 19.8 25.1 43.9c-5.6 9.5-7.9 20.5-6.6 31.5.6 4.9 4 14.2-5 12.5-2.1-1.6-2.5-2.5-3.1-5.2-3.5-15.8-.5-32.3 8.2-45.9C28.7 21.1 44.1 13.2 61.9 9.4Z" fill="#E6583F" />
        </svg></g>
      </svg>
    </div>
    <p className="sr-only" role="status" aria-live="polite">{phase === 'refreshing' ? label : ''}</p>
  </>;
}
