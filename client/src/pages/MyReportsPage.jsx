import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../utils/api.js';
import { announceInboxChange } from '../utils/inbox.js';
import { getDeviceToken } from '../utils/identity.js';
import MyReportsLog from '../components/reports/MyReportsLog.jsx';

// Buyers and NGOs: every listing they reported and what the team decided.
// Opening the page marks the team's answers as seen.
export default function MyReportsPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const marked = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // The device token lets reports sent from this phone before signing in show here too.
      const { data: body } = await api.get('/reports/mine', { params: { deviceToken: getDeviceToken() } });
      setData(body?.data || { reports: [] });
      setError('');
      if (!marked.current && body?.data?.counts?.unseen) {
        marked.current = true;
        try { await api.post('/reports/mine/seen'); announceInboxChange(); } catch { /* shown as new again next time */ }
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Your reports could not load. Check your connection and try again.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  return <main className="my-reports-page" aria-labelledby="my-reports-title">
    <header className="my-reports-head">
      <h1 id="my-reports-title">My reports</h1>
      <p>Listings you reported to the SalbarKain team, and what we decided. We also notify you when a report is reviewed.</p>
    </header>
    <MyReportsLog kind="listing" data={data} loading={loading} error={error} onRetry={() => void load()} headingLevel={1} />
  </main>;
}
