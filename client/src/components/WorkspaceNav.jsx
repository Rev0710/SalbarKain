import { Link } from 'react-router-dom';
import './WorkspaceNav.css';

// Navigation for the merchant and NGO workspaces, built from one list of
// sections: a row of tabs under the page header on tablets and computers, and
// the same floating bottom bar the buyer side uses on phones. Each section is
// its own address (/workspace?tab=…), so the back button and shared links work.

export const MERCHANT_TABS = [
  { key: 'counter', label: 'Counter', icon: 'counter' },
  { key: 'listings', label: 'Listings', icon: 'listings' },
  { key: 'payments', label: 'Payments', icon: 'payments' },
  { key: 'insights', label: 'Insights', icon: 'insights' },
  { key: 'store', label: 'Store', icon: 'store' },
];

export const NGO_TABS = [
  { key: 'feed', label: 'Feed', icon: 'home' },
  { key: 'map', label: 'Map', icon: 'map' },
  { key: 'messages', label: 'Messages', icon: 'messages', to: '/messages' },
  { key: 'profile', label: 'Profile', icon: 'profile' },
];

// Old section names from earlier links still open the right place.
const ALIASES = { operations: 'counter', history: 'insights', reviews: 'insights', profile: 'store' };

export function workspaceTab(tabs, value) {
  const valid = key => tabs.some(tab => tab.key === key && !tab.to);
  if (valid(value)) return value;
  return valid(ALIASES[value]) ? ALIASES[value] : tabs[0].key;
}

const ICONS = {
  counter: <><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" /><path d="M8 9h3v3H8zM13 12h3v3h-3zM13 9h3M8 15h3" /></>,
  listings: <><path d="M3.5 12.3V5a1.5 1.5 0 0 1 1.5-1.5h7.3a1.5 1.5 0 0 1 1 .44l6.8 6.8a1.5 1.5 0 0 1 0 2.12l-7.3 7.3a1.5 1.5 0 0 1-2.12 0l-6.8-6.8a1.5 1.5 0 0 1-.44-1.06z" /><circle cx="8.5" cy="8.5" r="1.4" /></>,
  payments: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18M7 15h4" /></>,
  insights: <><path d="M4 20h16" /><path d="M7 16v-5M12 16V7M17 16v-8" /></>,
  store: <><path d="M3.5 9.5 5 4.5h14l1.5 5" /><path d="M4.5 9.5V20h15V9.5" /><path d="M3.5 9.5a2.8 2.8 0 0 0 5.6 0 2.8 2.8 0 0 0 5.8 0 2.8 2.8 0 0 0 5.6 0" /><path d="M10 20v-5h4v5" /></>,
  home: <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />,
  map: <><path d="M9 4.5 3.5 6.8v12.7L9 17.2l6 2.3 5.5-2.3V4.5L15 6.8z" /><path d="M9 4.5v12.7M15 6.8v12.7" /></>,
  messages: <path d="M4.5 5.5h15v10h-9l-4.5 3.5v-3.5H4.5z" />,
  profile: <><circle cx="12" cy="9" r="3.5" /><path d="M5.5 19.5a6.5 6.5 0 0 1 13 0" /><circle cx="12" cy="12" r="9" /></>,
};

export function WorkspaceIcon({ name, size = 22 }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[name]}</svg>;
}

const hrefFor = tab => tab.to || `/workspace?tab=${tab.key}`;
const spokenBadge = (label, badge) => badge ? `${label}, ${badge} waiting` : label;

// Tabs under the page header (hidden on phones, where the bottom bar shows).
export function WorkspaceTabs({ label, tabs, current, badges = {} }) {
  return <nav className="pw-tabs" aria-label={label}>
    {tabs.map(tab => {
      const badge = Number(badges[tab.key]) || 0;
      const isCurrent = tab.key === current;
      return <Link key={tab.key} to={hrefFor(tab)} className={`pw-tab ${isCurrent ? 'is-current' : ''}`} aria-current={isCurrent ? 'page' : undefined} aria-label={badge ? spokenBadge(tab.label, badge) : undefined}>
        <WorkspaceIcon name={tab.icon} size={18} /><span>{tab.label}</span>{badge > 0 && <span className="pw-tab-badge" aria-hidden="true">{badge > 99 ? '99+' : badge}</span>}
      </Link>;
    })}
  </nav>;
}

// Floating bottom bar on phones, the same one buyers have.
export function PartnerTabBar({ label, tabs, current, badges = {} }) {
  const index = tabs.findIndex(tab => tab.key === current);
  return <nav className={`rs-tabbar pw-tabbar pw-tabbar-${tabs.length}`} aria-label={label} style={{ '--i': Math.max(index, 0), '--n': tabs.length }}>
    <span className={`rs-tab-blob ${index < 0 ? 'is-hidden' : ''}`} aria-hidden="true"><span key={index} className="rs-tab-blob-drop" /></span>
    {tabs.map(tab => {
      const badge = Number(badges[tab.key]) || 0;
      const isCurrent = tab.key === current;
      return <Link key={tab.key} to={hrefFor(tab)} className={`rs-tab ${isCurrent ? 'is-current' : ''}`} aria-current={isCurrent ? 'page' : undefined} aria-label={spokenBadge(tab.label, badge)}>
        <span className="rs-tab-icon"><WorkspaceIcon name={tab.icon} />{badge > 0 && <span className="rs-tab-badge" aria-hidden="true">{badge > 9 ? '9+' : badge}</span>}</span><span className="rs-tab-label">{tab.label}</span>
      </Link>;
    })}
  </nav>;
}
