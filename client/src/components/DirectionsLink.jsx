import { directionsUrl } from '../utils/directions.js';

// The "Get directions" button inside a map pin's popup.
export default function DirectionsLink({ lat, lng, storeName = 'this store' }) {
  const href = directionsUrl(lat, lng);
  if (!href) return null;
  return <a className="map-popup-directions" href={href} target="_blank" rel="noopener noreferrer" aria-label={`Get directions to ${storeName} in Google Maps (opens in a new tab)`}>
    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 1.5 18.5 10 10 18.5 1.5 10Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="M7.5 12.5v-2.2c0-.6.4-1 1-1h3.7m-1.6-1.8 1.8 1.8-1.8 1.8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    <span>Get directions</span>
  </a>;
}
