// The circle that drops in under the header while the page is pulled down,
// then spins while it refreshes. Pair it with usePullToRefresh.
export default function PullIndicator({ distance, phase, threshold, label = 'Updating' }) {
  const progress = Math.min(1, distance / threshold);
  return <>
    <div className={`pull-indicator is-${phase}`} style={{ '--pull': `${distance}px`, '--pull-progress': progress }} aria-hidden="true">
      <svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v5h-5" /></svg>
    </div>
    <p className="sr-only" role="status" aria-live="polite">{phase === 'refreshing' ? label : ''}</p>
  </>;
}
