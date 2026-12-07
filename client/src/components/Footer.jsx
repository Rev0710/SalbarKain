import { Link } from 'react-router-dom';
import Logo from './Logo.jsx';

export default function Footer({ showAdminLink = false }) {
  return <footer className="app-footer fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-sm border-t border-slate-200 px-4 sm:px-6 lg:px-8 py-2.5 text-xs text-slate-600">
    <span className="app-footer-name"><Logo title="SalbarKain" /></span>
    <span className="app-footer-tagline">Local surplus food rescue · Find partners near you</span>
    {showAdminLink ? <Link className="app-footer-admin" to="/admin/login">Sign in as admin</Link> : <span className="app-footer-device">Free account for buyers</span>}
  </footer>;
}
