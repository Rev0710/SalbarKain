import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Link, useLocation, useNavigate } from 'react-router-dom';
import { api, SESSION_ENDED_EVENT } from './utils/api.js';
import { getDeviceToken } from './utils/identity.js';
import MarketplacePage from './pages/MarketplacePage.jsx';
import ClaimDrawer from './components/ClaimDrawer.jsx';
import QrPassModal from './components/QrPassModal.jsx';
import Toast from './components/Toast.jsx';
import RescueToast from './components/RescueToast.jsx';
import Footer from './components/Footer.jsx';
import ConfirmModal from './components/ConfirmModal.jsx';
import InstallAppPrompt from './components/InstallAppPrompt.jsx';
import LandingPage from './pages/LandingPage.jsx';
import Logo from './components/Logo.jsx';
import './components/SiteHeader.css';
import { serverNow } from './utils/serverClock.js';
import { setIconBadge, turnOffPhoneAlerts } from './utils/pushAlerts.js';
import { safeImageUrl } from './utils/safeImageUrl.js';
import NotificationBell, { MessagesLink } from './components/NotificationBell.jsx';
import ResidentTabBar from './components/ResidentTabBar.jsx';
import { NGO_TABS, PartnerTabBar } from './components/WorkspaceNav.jsx';
import { announceInboxChange, canUseMessages, useInboxSummary } from './utils/inbox.js';

const PartnerDashboardPage = lazy(() => import('./pages/PartnerDashboardPage.jsx'));
const AdminQueue = lazy(() => import('./pages/AdminQueue.jsx'));
const ProfilePage = lazy(() => import('./pages/ProfilePage.jsx'));
const MyReportsPage = lazy(() => import('./pages/MyReportsPage.jsx'));
const MessagesPage = lazy(() => import('./pages/MessagesPage.jsx'));
const MapPage = lazy(() => import('./pages/MapPage.jsx'));
const StorePage = lazy(() => import('./pages/StorePage.jsx'));
// Pages and dialogs most visitors never open load on demand.
const AuthPage = lazy(() => import('./pages/AuthPage.jsx'));
const AdminLoginPage = lazy(() => import('./pages/AdminLoginPage.jsx'));
const AdminActivatePage = lazy(() => import('./pages/AdminActivatePage.jsx'));
const HowItWorksPage = lazy(() => import('./pages/HowItWorksPage.jsx'));
const AboutPage = lazy(() => import('./pages/AboutPage.jsx'));
const MyImpactModal = lazy(() => import('./components/MyImpactModal.jsx'));
const PICKUP_PASS_KEY = 'salbarkain_active_claim';
const LEGACY_PICKUP_PASS_KEY = 'salbarkain:pickupPass';

function readPickupPass() {
  try {
    const pass = JSON.parse(localStorage.getItem(PICKUP_PASS_KEY) || localStorage.getItem(LEGACY_PICKUP_PASS_KEY) || 'null');
    const deadline = new Date(pass?.pickupDeadline).getTime();
    if (!pass?.qrToken) return null;
    if (['completed', 'expired', 'recalled', 'cancelled'].includes(pass.status) || (Number.isFinite(deadline) && deadline <= serverNow())) {
      localStorage.removeItem(PICKUP_PASS_KEY);
      localStorage.removeItem(LEGACY_PICKUP_PASS_KEY);
      return null;
    }
    pass.status ||= 'pending';
    localStorage.setItem(PICKUP_PASS_KEY, JSON.stringify(pass));
    return pass;
  } catch { return null; }
}

function readNgoPasses() {
  try {
    const passes = JSON.parse(localStorage.getItem('salbarkain_ngo_active_claims') || '[]');
    if (!Array.isArray(passes)) return [];
    const active = passes.filter(pass => pass?.qrToken && pass.status === 'pending' && new Date(pass.pickupDeadline).getTime() > serverNow());
    localStorage.setItem('salbarkain_ngo_active_claims', JSON.stringify(active));
    return active;
  } catch { return []; }
}

function QrCodeIcon() {
  return <svg className="active-pass-qr-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3.5 3.5h7v7h-7zM13.5 3.5h7v7h-7zM3.5 13.5h7v7h-7zM13.5 13.5h2v2h-2zM18.5 13.5h2v2h-2zM13.5 18.5h2v2h-2zM17.5 17.5h3v3h-3z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg>;
}

function AppShell() {
  const location = useLocation(); const navigate = useNavigate();
  const [session, setSession] = useState(() => { try { return JSON.parse(localStorage.getItem('salbarkain:auth') || 'null'); } catch { return null; } });
  const [loginOpen, setLoginOpen] = useState(false); const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false); const [impactOpen, setImpactOpen] = useState(false); const [claimBatch, setClaimBatch] = useState(null); const [pickupPass, setPickupPass] = useState(null); const [savedPass, setSavedPass] = useState(readPickupPass); const [ngoPasses, setNgoPasses] = useState(readNgoPasses); const [notice, setNotice] = useState('');
  const [marketRefresh, setMarketRefresh] = useState(0);
  // Which screen the sign-in window opens on (e.g. "create a store account").
  const [authIntent, setAuthIntent] = useState({ mode: 'login', role: 'user' });
  const openAuth = useCallback((mode = 'login', role = 'user') => { setAuthIntent({ mode, role }); setMobileMenuOpen(false); setLoginOpen(true); }, []);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // New orders, payments and messages: header badges plus a toast as they arrive.
  const messagingOn = canUseMessages(session);
  const inbox = useInboxSummary(session, item => {
    if (item.type === 'message' && location.pathname === '/messages') return;
    setNotice(`${item.title} — ${item.body}`);
  });
  const view = location.pathname === '/about' ? 'about' : location.pathname === '/how-it-works' ? 'how' : location.pathname === '/admin' ? 'admin' : location.pathname === '/admin/login' ? 'adminLogin' : location.pathname === '/admin/activate' ? 'adminActivate' : location.pathname === '/login' ? 'login' : location.pathname === '/workspace' ? 'dashboard' : location.pathname === '/profile' ? 'profile' : location.pathname === '/messages' ? 'messages' : location.pathname === '/my-reports' ? 'myReports' : location.pathname === '/map' ? 'map' : /^\/stores\/[a-f0-9]{24}\/?$/i.test(location.pathname) ? 'store' : 'market';
  if (session?.token) api.defaults.headers.common.Authorization = `Bearer ${session.token}`; else delete api.defaults.headers.common.Authorization;
  useEffect(() => { if (['/login', '/profile', '/messages', '/map', '/my-reports'].includes(location.pathname) && !session) { setAuthIntent({ mode: 'login', role: 'user' }); setLoginOpen(true); } }, [location.pathname, session]);
  // Admins sign in on their own page (email, password and the admin code).
  useEffect(() => {
    if (location.pathname === '/admin' && !session) navigate('/admin/login', { replace: true });
    else if (location.pathname === '/admin/login' && session?.role === 'admin') navigate('/admin', { replace: true });
    else if (location.pathname === '/workspace' && session?.role === 'admin') navigate('/admin', { replace: true });
    else if (location.pathname === '/my-reports' && session?.role === 'merchant') navigate('/workspace?tab=reports', { replace: true });
    else if (location.pathname === '/my-reports' && session?.role === 'admin') navigate('/admin', { replace: true });
  }, [location.pathname, session, navigate]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setSavedPass(current => {
        if (!current) return current;
        const deadline = new Date(current.pickupDeadline).getTime();
        if (!Number.isFinite(deadline) || deadline > serverNow()) return current;
        localStorage.removeItem(PICKUP_PASS_KEY);
        localStorage.removeItem(LEGACY_PICKUP_PASS_KEY);
        return null;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const token = savedPass?.qrToken;
    if (!token) return undefined;
    let active = true;
    const verifyCachedPass = async () => {
      const deadline = new Date(savedPass.pickupDeadline).getTime();
      if (Number.isFinite(deadline) && deadline <= serverNow()) {
        if (active) handlePickupStatusChange({ status: 'expired' });
        return;
      }
      if (!navigator.onLine) return;
      try {
        const { data } = await api.get(`/claims/${encodeURIComponent(token)}/status`);
        if (!active) return;
        const status = data?.data?.status;
        if (['completed', 'expired', 'recalled', 'cancelled'].includes(status)) {
          handlePickupStatusChange({ status });
        } else if (status === 'pending') {
          setSavedPass(current => {
            if (!current || current.qrToken !== token || current.status === status) return current;
            const next = { ...current, status };
            localStorage.setItem(PICKUP_PASS_KEY, JSON.stringify(next));
            return next;
          });
        }
      } catch { /* Keep the saved pass available while the buyer is offline or the server is waking. */ }
    };
    void verifyCachedPass();
    const timer = window.setInterval(verifyCachedPass, 15_000);
    window.addEventListener('online', verifyCachedPass);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('online', verifyCachedPass); };
  }, [savedPass?.qrToken, savedPass?.pickupDeadline]);
  // A signed-in buyer sees the same pickup pass on every phone or computer they
  // sign in on: the pass is kept with the account, not only on this device.
  const buyerAccountId = session?.role === 'user' ? session.id : null;
  useEffect(() => {
    if (!buyerAccountId) return undefined;
    let active = true;
    const syncAccountPass = async () => {
      if (!navigator.onLine) return;
      try {
        const { data } = await api.get('/claims/mine');
        const serverPass = data?.data?.passes?.[0];
        if (!active || !serverPass?.qrToken) return;
        setSavedPass(current => {
          if (current?.qrToken && current.qrToken !== serverPass.qrToken) return current;
          const next = { ...(current || {}), ...serverPass, accountId: buyerAccountId };
          localStorage.setItem(PICKUP_PASS_KEY, JSON.stringify(next));
          return next;
        });
      } catch { /* Offline or the server is waking: keep what this device has. */ }
    };
    void syncAccountPass();
    const onVisible = () => { if (document.visibilityState === 'visible') void syncAccountPass(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', syncAccountPass);
    const timer = window.setInterval(syncAccountPass, 60_000);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', syncAccountPass); };
  }, [buyerAccountId]);
  useEffect(() => {
    if (session?.role !== 'ngo' || !ngoPasses.length) return undefined;
    let active = true;
    const refreshNgoPasses = async () => {
      const results = await Promise.all(ngoPasses.map(async pass => {
        if (new Date(pass.pickupDeadline).getTime() <= serverNow()) return { pass, status: 'expired' };
        if (!navigator.onLine) return { pass, status: 'pending' };
        try {
          const { data } = await api.get(`/claims/${encodeURIComponent(pass.qrToken)}/status`);
          return { pass, status: data?.data?.status || 'pending' };
        } catch { return { pass, status: 'pending' }; }
      }));
      if (!active) return;
      const terminal = new Set(['completed', 'expired', 'recalled', 'cancelled']);
      const next = results.filter(row => !terminal.has(row.status)).map(row => row.pass);
      if (next.length !== ngoPasses.length) {
        localStorage.setItem('salbarkain_ngo_active_claims', JSON.stringify(next));
        setNgoPasses(next);
      }
    };
    void refreshNgoPasses();
    const timer = window.setInterval(refreshNgoPasses, 15_000);
    window.addEventListener('online', refreshNgoPasses);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('online', refreshNgoPasses); };
  }, [session?.role, ngoPasses]);
  function handleLogin(data) { const next = { ...data.user, token: data.token }; api.defaults.headers.common.Authorization = `Bearer ${next.token}`; localStorage.setItem('salbarkain:auth', JSON.stringify(next)); setSession(next); setLoginOpen(false); setMobileMenuOpen(false); navigate(next.role === 'admin' ? '/admin' : next.role === 'user' ? '/' : '/workspace'); }
  function handleSessionProfileUpdate(profile) {
    setSession(current => {
      if (!current) return current;
      // A password change returns a fresh token; everything else keeps the current one.
      const next = { ...current, ...profile, token: profile.token || current.token };
      if (profile.token) api.defaults.headers.common.Authorization = `Bearer ${next.token}`;
      localStorage.setItem('salbarkain:auth', JSON.stringify(next));
      return next;
    });
  }
  // The server ended this sign-in: clear it and ask the person to sign in again.
  useEffect(() => {
    function sessionEnded(event) {
      if (!localStorage.getItem('salbarkain:auth')) return;
      const role = (() => { try { return JSON.parse(localStorage.getItem('salbarkain:auth'))?.role || 'user'; } catch { return 'user'; } })();
      delete api.defaults.headers.common.Authorization;
      localStorage.removeItem('salbarkain:auth');
      setSession(null);
      setNotice(event.detail?.message || 'Your session ended. Sign in again.');
      if (role === 'admin') { navigate('/admin/login', { replace: true }); return; }
      setAuthIntent({ mode: 'login', role });
      setLoginOpen(true);
    }
    window.addEventListener(SESSION_ENDED_EVENT, sessionEnded);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, sessionEnded);
  }, [navigate]);
  // Messages from the service worker: an alert arrived (refresh the counts) or
  // one was tapped while the app was open (go to its page).
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const onMessage = (event) => {
      if (event.data?.type === 'salbarkain:inbox-changed') announceInboxChange();
      if (event.data?.type === 'salbarkain:navigate' && typeof event.data.url === 'string' && event.data.url.startsWith('/')) navigate(event.data.url);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate]);
  // An admin whose access was refused (revoked or expired) goes back to the admin sign-in.
  const endAdminSession = useCallback((message) => {
    delete api.defaults.headers.common.Authorization;
    localStorage.removeItem('salbarkain:auth');
    setSession(null);
    setNotice(message || 'Sign in again to open the admin dashboard.');
    navigate('/admin/login', { replace: true });
  }, [navigate]);
  function requestLogout() { setMobileMenuOpen(false); setLogoutConfirmOpen(true); }
  function logout() {
    // This device stops getting the signed-out account's alerts and badge.
    void turnOffPhoneAlerts(session?.token).catch(() => {}); setIconBadge(0);
    // The account's pickup passes leave this device too; they come back when the
    // person signs in again here or on any other device.
    if (session?.id) {
      if (readPickupPass()?.accountId === session.id) { localStorage.removeItem(PICKUP_PASS_KEY); localStorage.removeItem(LEGACY_PICKUP_PASS_KEY); setSavedPass(null); setPickupPass(null); }
      const keptNgoPasses = readNgoPasses().filter(pass => pass.accountId !== session.id);
      localStorage.setItem('salbarkain_ngo_active_claims', JSON.stringify(keptNgoPasses)); setNgoPasses(keptNgoPasses);
    }
    delete api.defaults.headers.common.Authorization; localStorage.removeItem('salbarkain:auth'); setSession(null); setMobileMenuOpen(false); setLogoutConfirmOpen(false); navigate('/'); }
  function handlePickupStatusChange(result) {
    if (!['completed', 'expired', 'cancelled', 'recalled'].includes(result?.status)) return;
    const isNgoPass = result?.qrToken && readNgoPasses().some(pass => pass.qrToken === result.qrToken);
    if (result?.qrToken && savedPass?.qrToken && result.qrToken !== savedPass.qrToken && !isNgoPass) return;
    if (result?.qrToken) {
      const remainingNgoPasses = readNgoPasses().filter(pass => pass.qrToken !== result.qrToken);
      localStorage.setItem('salbarkain_ngo_active_claims', JSON.stringify(remainingNgoPasses));
      setNgoPasses(remainingNgoPasses);
    }
    if (!result?.qrToken || savedPass?.qrToken === result.qrToken) {
      localStorage.removeItem(PICKUP_PASS_KEY);
      localStorage.removeItem(LEGACY_PICKUP_PASS_KEY);
      setSavedPass(null);
    }
    setMarketRefresh(value => value + 1);
    if (result.status === 'completed') setNotice('Pickup verified. Your rescue is now part of the Iloilo community tally.');
  }
  async function submitClaim({ buyerName, phone, qty, quantity, safetyAcknowledged, paymentMethod, refundPolicyAccepted }) {
    try {
      const requestedQty = Number(quantity ?? qty ?? 1);
      const { data } = await api.post('/claims', { batchId: claimBatch._id || claimBatch.id, quantity: requestedQty, buyerName, phone, deviceToken: getDeviceToken(), safetyAcknowledged, ...(paymentMethod ? { paymentMethod } : {}), ...(refundPolicyAccepted ? { refundPolicyAccepted: true } : {}) });
      const claim = data.data.claim;
      const coordinates = claimBatch.merchantId?.location?.coordinates || null;
      const claimQuantity = Number(claim.quantity || claim.qty || requestedQty);
      const pass = { paymentMethod: claim.paymentMethod || 'store', paymentStatus: claim.paymentStatus || 'not_required', payment: claim.payment || null, canPayAtStore: claim.canPayAtStore !== false, id: claim.id, qrToken: claim.qrToken, batchId: claim.batchId, qty: claimQuantity, quantity: claimQuantity, priceAtClaim: claim.priceAtClaim, totalPrice: Number(claim.totalPrice ?? (Number(claim.priceAtClaim || 0) * claimQuantity)), pickupDeadline: claim.pickupDeadline, status: claim.status, itemName: claimBatch.itemName, storeName: claimBatch.merchantId?.storeName || 'Local food partner', storeAddress: claimBatch.merchantId?.address || '', storeContactNumber: claimBatch.merchantId?.contactNumber || '', pickupInstructions: claimBatch.merchantId?.pickupInstructions || '', storeLogoUrl: claimBatch.merchantId?.storefrontPhotoUrl || '', coordinates, batch: claimBatch, ...(session?.role === 'user' && session.id ? { accountId: session.id } : {}) };
      savePass(pass); setClaimBatch(null); setPickupPass(pass); setMarketRefresh(value => value + 1);
    } catch (error) {
      if (['BATCH_UNAVAILABLE', 'PICKUP_PASS_EXPIRED', 'BATCH_EXPIRED'].includes(error.response?.data?.code)) {
        setMarketRefresh(value => value + 1);
        setNotice('That batch just sold out or its pickup window ended. The marketplace is refreshing.');
      }
      throw error;
    }
  }
  function savePass(pass) { const activePass = { ...pass, status: pass.status || 'pending' }; localStorage.setItem(PICKUP_PASS_KEY, JSON.stringify(activePass)); localStorage.removeItem(LEGACY_PICKUP_PASS_KEY); setSavedPass(activePass); }
  const saveNgoPasses = useCallback((passes) => { const activePasses = Array.isArray(passes) ? passes.filter(pass => pass?.qrToken && pass.status === 'pending' && new Date(pass.pickupDeadline).getTime() > serverNow()) : []; localStorage.setItem('salbarkain_ngo_active_claims', JSON.stringify(activePasses)); setNgoPasses(current => current.length === activePasses.length && current.every((pass, index) => pass.qrToken === activePasses[index]?.qrToken) ? current : activePasses); }, []);
  const showActivePass = Boolean(savedPass?.qrToken && savedPass.status === 'pending' && Number.isFinite(new Date(savedPass.pickupDeadline).getTime()) && new Date(savedPass.pickupDeadline).getTime() > serverNow());
  const showNgoPasses = session?.role === 'ngo' && (session?.verificationStatus === 'verified' || session?.verified) && ngoPasses.length > 0;
  const activeNavPass = showActivePass ? savedPass : showNgoPasses ? ngoPasses[0] : null;
  // An unpaid online reservation has no usable pickup code yet, so the shortcut
  // must not show one; it leads back to the payment step instead.
  const navPassUnpaid = activeNavPass?.paymentStatus === 'awaiting_proof';
  const activeNavPassLabel = showNgoPasses && !showActivePass ? `Active QR Pass (${ngoPasses.length}) · ${activeNavPass?.qrToken}` : navPassUnpaid ? 'Finish payment for your reservation' : `Active QR Pass · ${activeNavPass?.qrToken}`;
  const openSavedPass = () => { if (activeNavPass) setPickupPass(activeNavPass); };
  // A pickup reminder opens /?pass=open (&passAction=onway|extend|cancel from the alert's buttons).
  const [passAction, setPassAction] = useState('');
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('pass') !== 'open') return;
    const action = ['onway', 'extend', 'cancel'].includes(params.get('passAction')) ? params.get('passAction') : '';
    params.delete('pass'); params.delete('passAction');
    navigate({ pathname: location.pathname, search: params.toString() ? `?${params}` : '' }, { replace: true });
    const local = session?.role === 'ngo' ? readNgoPasses()[0] : readPickupPass();
    if (local) { setPassAction(action); setPickupPass(local); return; }
    if (session && ['user', 'ngo'].includes(session.role)) {
      api.get('/claims/mine').then(({ data }) => {
        const fromAccount = data?.data?.passes?.[0];
        if (fromAccount) { const opened = { ...fromAccount, accountId: session.id }; if (session.role === 'user') savePass(opened); setPassAction(action); setPickupPass(opened); }
        else setNotice('That pickup pass is no longer active.');
      }).catch(() => setNotice('Your pickup pass could not be opened. Check your connection and try again.'));
    } else setNotice('That pickup pass is no longer active.');
  }, [location.search, session?.id]);
  if (view === 'adminActivate' || (view === 'adminLogin' && session?.role !== 'admin')) {
    return <div className="app-frame is-admin-side">
      <Suspense fallback={<main className="ad-login" aria-busy="true" />}>{view === 'adminActivate'
        ? <AdminActivatePage onLogin={handleLogin} />
        : <AdminLoginPage onLogin={handleLogin} />}</Suspense>
      <Toast message={notice} onDismiss={() => setNotice('')} />
    </div>;
  }
  const adminSide = view === 'admin' && session?.role === 'admin';
  // Merchant and NGO workspaces carry their own bottom bar on phones; NGOs keep it on Messages too.
  const partnerWorkspace = view === 'dashboard' && ['merchant', 'ngo'].includes(session?.role);
  const partnerBar = partnerWorkspace || (view === 'messages' && session?.role === 'ngo');
  return <div className={`app-frame min-h-screen flex flex-col bg-[#F8FAFC] ${showActivePass ? 'has-active-pass' : ''}${view === 'messages' ? ' is-messages' : ''}${adminSide ? ' is-admin-side' : ''}${session && (['market', 'profile', 'map'].includes(view) || (view === 'messages' && ['user', 'ngo'].includes(session.role)) || (partnerWorkspace && session.role === 'ngo')) ? ' rs-frame' : ''}${(session?.role === 'user' && ['market', 'profile', 'messages', 'map'].includes(view)) || partnerBar ? ' has-rs-tabbar' : ''}${partnerWorkspace ? ' pw-frame' : ''}`}>
    <header className="site-header site-header-editorial">
      <div className="nav-inner">
        <Link className="brand" to="/" aria-label="SalbarKain home"><Logo title="SalbarKain" /></Link>
        <nav className={`header-nav ${session ? 'is-signed-in' : ''}`} aria-label="Main navigation">
          <Link className={view === 'market' && location.pathname !== '/stores' ? 'nav-link is-current' : 'nav-link'} to="/">{session ? 'Explore' : 'Home'}</Link>
          <Link className={location.pathname === '/stores' || view === 'store' ? 'nav-link is-current' : 'nav-link'} to="/stores">Stores</Link>
          {session && <Link className={view === 'map' ? 'nav-link is-current' : 'nav-link'} to="/map">Map</Link>}
          <Link className={view === 'how' ? 'nav-link nav-link-info is-current' : 'nav-link nav-link-info'} to="/how-it-works">How it works</Link>
          <Link className={view === 'about' ? 'nav-link nav-link-info is-current' : 'nav-link nav-link-info'} to="/about">About</Link>
        </nav>
        <div className="header-actions">
          {activeNavPass && session?.role !== 'user' && <button type="button" className="active-pass-nav" onClick={openSavedPass} aria-label={navPassUnpaid ? 'Finish payment for your reservation' : `Reopen active pickup pass ${activeNavPass.qrToken}`} title={navPassUnpaid ? 'Pay and upload your receipt to get your pickup code' : 'Reopen your active pickup QR pass'}><QrCodeIcon /><span>{activeNavPassLabel}</span></button>}
          {messagingOn && <><MessagesLink unread={inbox.unreadMessages} current={view === 'messages'} /><NotificationBell role={session?.role} unreadNotifications={inbox.unreadNotifications} unreadMessages={inbox.unreadMessages} /></>}
          {session && <button className="text-button" onClick={() => setImpactOpen(true)}>My impact</button>}
          {session?.role === 'user' ? <>
            <Link className={`header-profile-pill ${view === 'profile' ? 'is-current' : ''}`} to="/profile" aria-label={`${(session.name || 'My profile').split(' ')[0]}, your buyer profile`} title="Your profile">
              {safeImageUrl(session.avatarUrl) ? <img className="header-profile-avatar" src={safeImageUrl(session.avatarUrl)} alt="" /> : <span className="header-profile-avatar" aria-hidden="true">{(session.name || 'R').trim().charAt(0).toUpperCase()}</span>}
              <span className="header-profile-name">{(session.name || 'My profile').split(' ')[0]}</span>
            </Link>
          </> : session ? <>
            {/* The role pill is the way back to the dashboard from anywhere (store page, messages, profile). */}
            <Link className={`header-role-link ${view === 'dashboard' || view === 'admin' ? 'is-current' : ''}`} to={session.role === 'admin' ? '/admin' : '/workspace'} aria-current={view === 'dashboard' || view === 'admin' ? 'page' : undefined} title={session.role === 'admin' ? 'Open the admin dashboard' : 'Open your dashboard'}>
              <span className={`role-pill role-${session.role}`}>{session.role === 'admin' ? 'Admin' : session.role === 'merchant' ? 'Merchant' : session.role === 'user' ? 'Buyer' : 'Verified NGO'}</span>
            </Link>
            <button className="text-button" onClick={requestLogout}>Sign out</button>
          </> : <><button className="text-button" onClick={() => openAuth('login')}>Sign in</button><button className="primary-button compact" onClick={() => openAuth('register', 'user')}>Create account</button></>}
        </div>
        <div className={`mobile-count ${session && ['merchant', 'admin', 'ngo'].includes(session.role) ? 'has-role-pill' : ''}`}>
          {activeNavPass && session?.role !== 'user' && <button type="button" className="active-pass-nav active-pass-nav-mobile" onClick={openSavedPass} aria-label={`${activeNavPassLabel}. Reopen pickup pass`} title="Reopen your active pickup QR pass"><QrCodeIcon /><span className="active-pass-label-long">{activeNavPassLabel}</span><span className="active-pass-label-short">{navPassUnpaid ? 'Finish payment' : `Active QR · ${activeNavPass.qrToken}`}</span></button>}
          {session && ['merchant', 'admin', 'ngo'].includes(session.role) && <Link className={`header-role-link header-role-mobile ${view === 'dashboard' || view === 'admin' ? 'is-current' : ''}`} to={session.role === 'admin' ? '/admin' : '/workspace'} aria-current={view === 'dashboard' || view === 'admin' ? 'page' : undefined} aria-label={session.role === 'admin' ? 'Admin dashboard' : session.role === 'merchant' ? 'Merchant dashboard' : 'NGO dashboard'}>
            <span className={`role-pill role-${session.role}`}>{session.role === 'admin' ? 'Admin' : session.role === 'merchant' ? 'Merchant' : 'NGO'}</span>
          </Link>}
          {messagingOn && <NotificationBell compact role={session?.role} unreadNotifications={inbox.unreadNotifications} unreadMessages={inbox.unreadMessages} />}
          {!session && <button type="button" className="mobile-signin" onClick={() => { setMobileMenuOpen(false); openAuth('login'); }}>Sign in</button>}
          <button type="button" className={`mobile-menu-toggle${session ? '' : ' is-compact'}`} aria-expanded={mobileMenuOpen} aria-controls="mobile-navigation" aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'} onClick={() => setMobileMenuOpen(open => !open)}>
            <span className="mobile-menu-label" aria-hidden="true">{mobileMenuOpen ? 'Close' : 'Menu'}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={mobileMenuOpen ? 'M6 6l12 12M18 6L6 18' : 'M3 9h18M9 15h12'} /></svg>
          </button>
          {mobileMenuOpen && <nav className="mobile-menu" id="mobile-navigation" aria-label="Mobile navigation">
            <Link to="/" onClick={() => setMobileMenuOpen(false)}>{session ? 'Explore' : 'Home'}</Link>
            <Link to="/stores" onClick={() => setMobileMenuOpen(false)}>Stores</Link>
            <Link to="/how-it-works" onClick={() => setMobileMenuOpen(false)}>How it works</Link>
            <Link to="/about" onClick={() => setMobileMenuOpen(false)}>About</Link>
            {session ? <>
              <Link to={session.role === 'admin' ? '/admin' : session.role === 'user' ? '/profile' : '/workspace'} onClick={() => setMobileMenuOpen(false)}>{session.role === 'admin' ? 'Admin dashboard' : session.role === 'merchant' ? 'Merchant workspace' : session.role === 'user' ? `My profile (${(session.name || 'Buyer').split(' ')[0]})` : 'NGO workspace'}</Link>
              {messagingOn && <Link to="/messages" onClick={() => setMobileMenuOpen(false)}>Messages{inbox.unreadMessages > 0 ? ` (${inbox.unreadMessages} unread)` : ''}</Link>}
              {session.role !== 'admin' && <Link to={session.role === 'merchant' ? '/workspace?tab=reports' : '/my-reports'} onClick={() => setMobileMenuOpen(false)}>My reports</Link>}
              <button type="button" onClick={() => { setMobileMenuOpen(false); setImpactOpen(true); }}>My impact</button>
              {session.role !== 'user' && <button type="button" onClick={requestLogout}>Sign out</button>}
            </> : <>
              <button className="primary-button" type="button" onClick={() => { setMobileMenuOpen(false); openAuth('register', 'user'); }}>Create account</button>
            </>}
          </nav>}
        </div>
      </div>
    </header>
    <div className="app-main flex-1 pb-20">
      {view === 'admin' ? session?.role === 'admin' ? <Suspense fallback={<main className="dashboard-shell"><p className="loading-line">Opening the admin dashboard…</p></main>}><AdminQueue session={session} onNotice={setNotice} onSessionUpdate={handleSessionProfileUpdate} onSessionEnded={endAdminSession} /></Suspense> : <main className="dashboard-shell"><section className="panel"><h1>Admin access required</h1><p className="panel-subtitle">{session ? 'You are signed in with a buyer or partner account. Sign out, then choose “Sign in as admin”.' : 'Opening the admin sign-in…'}</p>{session && <button className="primary-button" onClick={requestLogout}>Sign out</button>}</section></main> : view === 'dashboard' && session && !['user', 'admin'].includes(session.role) ? <Suspense fallback={<main className="dashboard-shell"><p className="loading-line">Opening your partner workspace…</p></main>}><PartnerDashboardPage session={session} onBrowse={() => navigate('/')} onNotice={setNotice} onSavePass={savePass} onPassStatusChange={handlePickupStatusChange} onSessionUpdate={handleSessionProfileUpdate} onPassesChange={saveNgoPasses} /></Suspense> : view === 'profile' && session?.role === 'user' ? <Suspense fallback={<main className="dashboard-shell"><p className="loading-line">Opening your profile…</p></main>}><ProfilePage session={session} onSignOut={requestLogout} onSessionUpdate={handleSessionProfileUpdate} /></Suspense> : view === 'myReports' ? session && ['user', 'ngo'].includes(session.role) ? <Suspense fallback={<main className="my-reports-page"><p className="loading-line">Opening your reports…</p></main>}><MyReportsPage /></Suspense> : <main className="my-reports-page"><p className="loading-line">{session ? 'Stores find their reports in the workspace.' : 'Sign in to see your reports.'}</p></main> : view === 'messages' ? <Suspense fallback={<main className="messages-shell"><p className="loading-line">Opening messages…</p></main>}><MessagesPage session={session} onSignIn={() => openAuth('login')} onBrowse={() => navigate(session?.role === 'ngo' ? '/workspace' : '/')} /></Suspense> : view === 'store' ? <Suspense fallback={<main className="market-shell rs"><p className="loading-line">Opening the store…</p></main>}><StorePage session={session} /></Suspense> : view === 'map' && session ? <Suspense fallback={<main className="market-shell rs"><p className="loading-line">Opening the map…</p></main>}><MapPage session={session} /></Suspense> : view === 'how' || view === 'about' ? <Suspense fallback={<main className="dashboard-shell"><p className="loading-line">Loading…</p></main>}>{view === 'how' ? <HowItWorksPage /> : <AboutPage />}</Suspense> : !session ? <LandingPage onSignIn={() => openAuth('login')} onRegister={role => openAuth('register', role)} /> : <MarketplacePage session={session} section={location.pathname === '/stores' ? 'stores' : 'food'} activeClaim={showActivePass ? savedPass : null} onShowPickupPass={openSavedPass} onClaim={setClaimBatch} onPartnerSignIn={() => setLoginOpen(true)} onNotice={setNotice} refreshTrigger={marketRefresh} />}
    </div>
    <RescueToast />
    {session?.role === 'user' && ['market', 'profile', 'messages', 'map'].includes(view) && <ResidentTabBar unreadMessages={inbox.unreadMessages} />}
    {session?.role === 'ngo' && view === 'messages' && <PartnerTabBar label="NGO workspace" tabs={NGO_TABS} current="messages" badges={{ messages: inbox.unreadMessages }} />}
    <Footer showAdminLink={!session} />
    {loginOpen && <Suspense fallback={null}><AuthPage key={`${authIntent.mode}-${authIntent.role}`} initialMode={authIntent.mode} initialRole={authIntent.role} onClose={() => setLoginOpen(false)} onLogin={handleLogin} /></Suspense>}
    <InstallAppPrompt disabled={adminSide || view === 'admin' || location.pathname.startsWith('/admin')} />
    <ConfirmModal isOpen={logoutConfirmOpen} icon="signout" title="Sign out?" message={session?.role === 'user' ? 'Your reservations and pickup passes stay saved. Sign back in any time to see them.' : 'You will need to sign back in to manage batches or verify pickups.'} confirmLabel="Sign out" cancelLabel="Cancel" onConfirm={logout} onCancel={() => setLogoutConfirmOpen(false)} />
    {impactOpen && <Suspense fallback={null}><MyImpactModal session={session} onClose={() => setImpactOpen(false)} /></Suspense>}
    {claimBatch && <ClaimDrawer batch={claimBatch} account={session?.role === 'user' ? session : null} verifiedNgo={session?.role === 'ngo' && (session?.verificationStatus === 'verified' || session?.verified === true)} onClose={() => setClaimBatch(null)} onSubmit={submitClaim} />}
    {pickupPass && <QrPassModal pass={pickupPass} initialAction={passAction} canMessage={session?.role === 'user' || session?.role === 'ngo'} onPassChange={savePass} onStatusChange={handlePickupStatusChange} onClose={(result) => { setPickupPass(null); setPassAction(''); if (result?.reserveAgain) { localStorage.removeItem(PICKUP_PASS_KEY); localStorage.removeItem(LEGACY_PICKUP_PASS_KEY); setSavedPass(null); navigate(`/?batch=${encodeURIComponent(result.reserveAgain)}&reserve=1`); return; } if (result?.cancelled) { localStorage.removeItem(PICKUP_PASS_KEY); localStorage.removeItem(LEGACY_PICKUP_PASS_KEY); setSavedPass(null); setMarketRefresh(value => value + 1); setNotice('Pickup cancelled. The portions are back in the marketplace.'); } else if (result?.status) { localStorage.removeItem(PICKUP_PASS_KEY); localStorage.removeItem(LEGACY_PICKUP_PASS_KEY); setSavedPass(null); } }} />}
    <Toast message={notice} onDismiss={() => setNotice('')} />
  </div>;
}

export default function App() { return <BrowserRouter><AppShell /></BrowserRouter>; }
