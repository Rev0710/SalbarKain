import Logo from './Logo.jsx';

export default function Footer() {
  return <footer className="app-footer fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-sm border-t border-slate-200 px-4 sm:px-6 lg:px-8 py-2.5 text-xs text-slate-600">
    <span className="app-footer-name"><Logo title="SalbarKain" /></span>
    <span>Local surplus food rescue · Find partners near you</span>
    <span className="app-footer-device">Free account for residents</span>
  </footer>;
}
