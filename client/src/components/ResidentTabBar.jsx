import { Link, useLocation } from 'react-router-dom';

// Floating bottom bar for residents on phones: Home, Map, Messages, Profile.
// The current tab sits in a green circle that flows from tab to tab like a
// drop of liquid: it slides over, stretching sideways on the way, then settles
// with a small wobble. Hidden from 768px up, where the site header carries the
// same links.
const TABS = ['/', '/map', '/messages', '/profile'];
const ICONS = {
  home: <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />,
  map: <><path d="M9 4.5 3.5 6.8v12.7L9 17.2l6 2.3 5.5-2.3V4.5L15 6.8z" /><path d="M9 4.5v12.7M15 6.8v12.7" /></>,
  messages: <path d="M4.5 5.5h15v10h-9l-4.5 3.5v-3.5H4.5z" />,
  profile: <><circle cx="12" cy="9" r="3.5" /><path d="M5.5 19.5a6.5 6.5 0 0 1 13 0" /><circle cx="12" cy="12" r="9" /></>,
};

function Icon({ name }) {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[name]}</svg>;
}

export default function ResidentTabBar({ unreadMessages = 0 }) {
  const { pathname } = useLocation();
  const tab = (to, name, label, badge = 0) => <Link to={to} className={`rs-tab ${pathname === to ? 'is-current' : ''}`} aria-current={pathname === to ? 'page' : undefined} aria-label={badge ? `${label}, ${badge} unread` : label}>
    <span className="rs-tab-icon"><Icon name={name} />{badge > 0 && <span className="rs-tab-badge" aria-hidden="true">{badge > 9 ? '9+' : badge}</span>}</span><span className="rs-tab-label">{label}</span>
  </Link>;
  const index = TABS.indexOf(pathname);
  return <nav className="rs-tabbar" aria-label="Buyer navigation" style={{ '--i': Math.max(index, 0) }}>
    {/* Keyed by tab so the stretch animation replays on every move. */}
    <span className={`rs-tab-blob ${index < 0 ? 'is-hidden' : ''}`} aria-hidden="true"><span key={index} className="rs-tab-blob-drop" /></span>
    {tab('/', 'home', 'Home')}
    {tab('/map', 'map', 'Map')}
    {tab('/messages', 'messages', 'Messages', unreadMessages)}
    {tab('/profile', 'profile', 'Profile')}
  </nav>;
}
