import { useEffect, useRef, useState } from 'react';
import { Map as MapLibreMap, Marker, Popup, NavigationControl, LngLatBounds, setWorkerUrl } from 'maplibre-gl';
// MapLibre 6 looks for its worker next to its own file, which a bundled build
// never has (the site answered that request with the home page, so the 3D map
// could not load). Vite builds the worker as its own file and we hand MapLibre
// the exact address.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { ILOILO_CENTER, isWithinIloilo } from '../utils/iloiloMap.js';
import { SALBAR_PIN_SVG } from '../utils/mapPin.js';

setWorkerUrl(maplibreWorkerUrl);

// OpenFreeMap: free OpenStreetMap vector tiles with building heights, no API key.
const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const BUILDINGS_FROM_ZOOM = 14.5;
// Show the failure message if the map still has not drawn after this long.
const LOAD_TIMEOUT_MS = 25_000;

function toLngLat(value) {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [first, second] = value.map(Number);
  if (![first, second].every(Number.isFinite)) return null;
  const [lat, lng] = Math.abs(first) <= 90 && Math.abs(second) > 90 ? [first, second] : [second, first];
  return isWithinIloilo(lat, lng) ? [lng, lat] : null;
}

function supportsWebGL() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function popupHtml(title, lines) {
  return `<p class="map-popup-title">${escapeHtml(title)}</p>${lines.filter(Boolean).map(line => `<p class="map-popup-price">${escapeHtml(line)}</p>`).join('')}`;
}

function pinElement(label, { focused = false, quiet = false } = {}) {
  const element = document.createElement('button');
  element.type = 'button';
  // MapLibre moves the marker with a CSS transform on this button, so the
  // pin's own size changes go on an inner element.
  element.className = 'map3d-pin';
  element.setAttribute('aria-label', label);
  element.innerHTML = `<span class="salbar-pin${focused ? ' is-focused' : ''}${quiet && !focused ? ' is-quiet' : ''}">${SALBAR_PIN_SVG}</span>`;
  return element;
}

export default function Map3D({ batches = [], partners = [], focusedPartner = null, userCoords = null, onSelect = () => {}, className = '' }) {
  const container = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef([]);
  const onSelectRef = useRef(onSelect);
  const [noWebGL, setNoWebGL] = useState(() => typeof window !== 'undefined' && !supportsWebGL());
  const [tileProblem, setTileProblem] = useState(false);
  const [zoomedOut, setZoomedOut] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);

  // Create the map once.
  useEffect(() => {
    if (noWebGL || !container.current) return undefined;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let map;
    try {
      map = new MapLibreMap({
        container: container.current,
        style: STYLE_URL,
        center: [ILOILO_CENTER[1], ILOILO_CENTER[0]],
        zoom: 15,
        pitch: 60,
        bearing: -18,
        maxPitch: 75,
        maxBounds: [[122.05, 10.4], [123.35, 11.6]],
        cooperativeGestures: true,
        fadeDuration: reduceMotion ? 0 : 300,
      });
    } catch {
      setNoWebGL(true);
      return undefined;
    }
    mapRef.current = map;
    map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right');
    const updateZoomHint = () => setZoomedOut(map.getZoom() < BUILDINGS_FROM_ZOOM);
    map.on('zoomend', updateZoomHint);
    // Only a failure before the style arrives means the map cannot draw at all
    // (offline, blocked network, worker missing). A tile that fails later just
    // leaves one blank square, so it must not cover the whole map with an error.
    let styleArrived = false;
    const watchdog = window.setTimeout(() => setTileProblem(true), LOAD_TIMEOUT_MS);
    map.once('style.load', () => { styleArrived = true; });
    map.on('load', () => { window.clearTimeout(watchdog); setTileProblem(false); setReady(true); updateZoomHint(); });
    map.on('error', () => { if (!styleArrived) setTileProblem(true); });
    return () => {
      window.clearTimeout(watchdog);
      markersRef.current.forEach(marker => marker.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, [noWebGL]);

  // Markers for partners and their active batches.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markersRef.current.forEach(marker => marker.remove());
    markersRef.current = [];
    const points = [];
    const batchMerchantIds = new Set(batches.map(batch => String(batch.merchantId?._id)));

    batches.forEach(batch => {
      const position = toLngLat(batch.merchantId?.location?.coordinates);
      if (!position) return;
      points.push(position);
      const element = pinElement(`${batch.itemName} at ${batch.merchantId?.storeName || 'a partner store'}`);
      element.addEventListener('click', () => {
        onSelectRef.current(batch);
        map.flyTo({ center: position, zoom: 17, pitch: 62, essential: false });
      });
      const popup = new Popup({ offset: 40, closeButton: true }).setHTML(popupHtml(batch.itemName, [
        batch.merchantId?.storeName,
        [batch.merchantId?.barangay, batch.merchantId?.municipality].filter(Boolean).join(', '),
        `${batch.remainingQty} left`,
      ]));
      markersRef.current.push(new Marker({ element, anchor: 'bottom' }).setLngLat(position).setPopup(popup).addTo(map));
    });

    partners.filter(partner => !batchMerchantIds.has(String(partner._id))).forEach(partner => {
      const position = toLngLat(partner?.location?.coordinates);
      if (!position) return;
      points.push(position);
      const focused = String(focusedPartner?._id) === String(partner._id);
      const element = pinElement(`${partner.storeName || 'Verified food partner'} (no food posted right now)`, { focused, quiet: true });
      element.addEventListener('click', () => map.flyTo({ center: position, zoom: 17, pitch: 62, essential: false }));
      const popup = new Popup({ offset: 40 }).setHTML(popupHtml(partner.storeName || 'Verified food partner', [[partner.barangay, partner.municipality].filter(Boolean).join(', ')]));
      markersRef.current.push(new Marker({ element, anchor: 'bottom' }).setLngLat(position).setPopup(popup).addTo(map));
    });

    const user = toLngLat(userCoords);
    if (user) {
      const element = document.createElement('span');
      element.className = 'buyer-location-pulse';
      element.innerHTML = '<span class="buyer-location-core"></span>';
      element.setAttribute('aria-label', 'Your current location');
      markersRef.current.push(new Marker({ element }).setLngLat(user).addTo(map));
    }

    const focus = toLngLat(focusedPartner?.location?.coordinates);
    if (focus) {
      map.flyTo({ center: focus, zoom: 17, pitch: 62, essential: false });
    } else if (points.length > 1) {
      const bounds = points.reduce((box, point) => box.extend(point), new LngLatBounds(points[0], points[0]));
      map.fitBounds(bounds, { padding: 60, maxZoom: 16.5, pitch: 55, bearing: -18, duration: 0 });
    } else if (points.length === 1) {
      map.jumpTo({ center: points[0], zoom: 16.5 });
    }
  }, [batches, partners, focusedPartner, userCoords, ready]);

  if (noWebGL) {
    return <section className={`map-panel map3d-panel ${className}`} aria-label="3D map"><div className="map3d-message" role="status"><strong>3D view isn’t available on this device.</strong><span>Your browser has graphics acceleration turned off. Switch back to the 2D map to see partner locations.</span></div></section>;
  }

  return <section className={`map-panel map3d-panel ${className}`} aria-label="3D map of partner stores">
    <div ref={container} className="map3d-canvas" />
    {!ready && !tileProblem && <div className="map-tile-status" role="status">Loading the 3D map…</div>}
    {tileProblem && <div className="map-tile-alert" role="alert"><span>The 3D map couldn’t load. Check your connection, or switch back to the 2D map.</span></div>}
    {ready && zoomedOut && !tileProblem && <p className="map3d-hint" role="status">Zoom in or tap a pin to see building heights.</p>}
  </section>;
}
