import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../utils/api.js';

const RANGES = [4, 8, 12];
const SERIES = [
  { key: 'posted', label: 'Posted', color: '#EFA739' },
  { key: 'pickedUp', label: 'Picked up', color: '#2D7A50' },
];
const number = (value, digits = 0) => new Intl.NumberFormat('en-PH', { maximumFractionDigits: digits }).format(Number(value) || 0);
const peso = (value) => `₱${number(value, 2)}`;
const weekLabel = (iso) => new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', timeZone: 'Asia/Manila' });

function useWidth() {
  const ref = useRef(null); const [width, setWidth] = useState(640);
  useEffect(() => {
    const element = ref.current; if (!element) return undefined;
    const update = () => setWidth(Math.max(260, Math.round(element.getBoundingClientRect().width)));
    update();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(element);
    return () => observer?.disconnect();
  }, []);
  return [ref, width];
}

function niceMax(value) {
  if (value <= 4) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].map(f => f * magnitude).find(s => value <= s * 4) || magnitude * 10;
  return step * 4;
}

// Posted vs picked up, week by week. Hover or focus a week for its numbers.
function WeeklyChart({ weeks }) {
  const [boxRef, width] = useWidth();
  const [active, setActive] = useState(null);
  const height = 220; const pad = { top: 12, right: 8, bottom: 28, left: 34 };
  const innerW = width - pad.left - pad.right; const innerH = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(1, ...weeks.flatMap(week => SERIES.map(series => week[series.key]))));
  const slot = innerW / weeks.length;
  const barW = Math.max(3, Math.min(16, (slot - 10) / 2));
  const y = (value) => pad.top + innerH - (value / max) * innerH;
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max];
  const labelEvery = slot < 38 ? Math.ceil(38 / slot) : 1;
  const bar = (x, value, color) => {
    const top = y(value); const h = pad.top + innerH - top;
    if (h <= 0) return null;
    const r = Math.min(4, h, barW / 2);
    return <path d={`M${x},${pad.top + innerH} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${pad.top + innerH} Z`} fill={color} />;
  };
  const current = active === null ? null : weeks[active];
  return <div className="sa-chart" ref={boxRef}>
    <svg width={width} height={height} role="img" aria-label={`Packs posted and picked up per week, last ${weeks.length} weeks. Use the table view for exact numbers.`}>
      {ticks.map(tick => <g key={tick}><line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} className="sa-grid" /><text x={pad.left - 6} y={y(tick)} dy="0.32em" textAnchor="end" className="sa-axis">{number(tick)}</text></g>)}
      {weeks.map((week, index) => {
        const x0 = pad.left + index * slot + (slot - (barW * 2 + 2)) / 2;
        return <g key={week.weekStart} className={`sa-week${active === index ? ' is-active' : ''}`} tabIndex={0} aria-label={`Week of ${weekLabel(week.weekStart)}: ${week.posted} posted, ${week.pickedUp} picked up`}
          onMouseEnter={() => setActive(index)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(index)} onBlur={() => setActive(null)}>
          <rect x={pad.left + index * slot} y={pad.top} width={slot} height={innerH} className="sa-hit" />
          {bar(x0, week.posted, SERIES[0].color)}
          {bar(x0 + barW + 2, week.pickedUp, SERIES[1].color)}
          {index % labelEvery === 0 && <text x={pad.left + index * slot + slot / 2} y={height - 8} textAnchor="middle" className="sa-axis">{weekLabel(week.weekStart)}</text>}
        </g>;
      })}
    </svg>
    {current && <div className="sa-tooltip" role="status" style={{ left: Math.min(width - 170, Math.max(0, pad.left + active * slot + slot / 2 - 85)) }}>
      <strong>Week of {weekLabel(current.weekStart)}</strong>
      <span><i style={{ background: SERIES[0].color }} />Posted <b>{number(current.posted)}</b></span>
      <span><i style={{ background: SERIES[1].color }} />Picked up <b>{number(current.pickedUp)}</b></span>
      <span>Reserved <b>{number(current.reserved)}</b></span>
      <span>Sell-through <b>{current.sellThrough === null ? '—' : `${current.sellThrough}%`}</b></span>
    </div>}
  </div>;
}

// A store's own numbers: how much of what it posts gets picked up, how much
// food that saved and what it earned, week by week.
export default function StoreAnalyticsPanel({ refreshKey = 0 }) {
  const [weeks, setWeeks] = useState(8);
  const [data, setData] = useState(null); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [table, setTable] = useState(false);

  // quiet: a pull-to-refresh keeps the chart on screen while it updates.
  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    try {
      const response = await api.get('/merchants/analytics', { params: { weeks } });
      setData(response.data?.data || null); setError('');
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Your numbers could not load. Try again.');
    } finally { setLoading(false); }
  }, [weeks]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (refreshKey) void load({ quiet: true }); }, [refreshKey, load]);

  const totals = data?.totals; const rows = Array.isArray(data?.weeks) ? data.weeks : [];
  const empty = totals && totals.posted === 0 && totals.reserved === 0;

  return <section className="panel sa-panel" aria-labelledby="sa-title">
    <div className="merchant-queue-heading">
      <div><h2 id="sa-title">Your rescue numbers</h2><p className="panel-subtitle">How much of what you post gets picked up. Weeks run Monday to Sunday.</p></div>
      <div className="sa-range" role="group" aria-label="Time range">{RANGES.map(range => <button key={range} type="button" aria-pressed={weeks === range} className={weeks === range ? 'active' : ''} onClick={() => setWeeks(range)}>{range} weeks</button>)}</div>
    </div>
    {loading && !data ? <p className="loading-line">Loading your numbers…</p>
      : error ? <div className="merchant-inline-error" role="alert">{error}<button type="button" className="text-button" onClick={() => void load()}>Try again</button></div>
      : empty ? <div className="merchant-queue-empty"><strong>No listings in the last {weeks} weeks</strong><span>Post surplus from the Operations tab and your weekly numbers will show up here.</span></div>
      : totals && <>
        <div className="sa-tiles">
          <article><span>Sell-through</span><strong>{totals.sellThrough === null ? '—' : `${totals.sellThrough}%`}</strong><small>of posted packs picked up</small></article>
          <article><span>Packs picked up</span><strong>{number(totals.pickedUp)}</strong><small>{number(totals.unclaimed)} left unclaimed</small></article>
          <article><span>Food rescued</span><strong>{number(totals.foodKg, 1)} kg</strong><small>kept out of the bin</small></article>
          <article><span>Earned</span><strong>{peso(totals.earnings)}</strong><small>from completed pickups</small></article>
        </div>
        <div className="sa-chart-head">
          <ul className="sa-legend" aria-label="Legend">{SERIES.map(series => <li key={series.key}><i style={{ background: series.color }} aria-hidden="true" />{series.label}</li>)}</ul>
          <button type="button" className="text-button" aria-pressed={table} onClick={() => setTable(value => !value)}>{table ? 'Show chart' : 'Show as table'}</button>
        </div>
        {table ? <div className="sa-table-wrap"><table className="sa-table">
          <thead><tr><th scope="col">Week of</th><th scope="col">Posted</th><th scope="col">Reserved</th><th scope="col">Picked up</th><th scope="col">Sell-through</th><th scope="col">Food (kg)</th><th scope="col">Earned</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.weekStart}><th scope="row">{weekLabel(row.weekStart)}</th><td>{number(row.posted)}</td><td>{number(row.reserved)}</td><td>{number(row.pickedUp)}</td><td>{row.sellThrough === null ? '—' : `${row.sellThrough}%`}</td><td>{number(row.foodKg, 1)}</td><td>{peso(row.earnings)}</td></tr>)}</tbody>
        </table></div> : <WeeklyChart weeks={rows} />}
        {Array.isArray(data.topItems) && data.topItems.length > 0 && <div className="sa-top"><h3>Picked up most</h3><ol>{data.topItems.map(item => <li key={item.name}><span>{item.name}</span><b>{number(item.packs)} packs</b></li>)}</ol></div>}
      </>}
  </section>;
}
