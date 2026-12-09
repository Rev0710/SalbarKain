import { useCallback, useEffect, useMemo, useState } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Popup, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { ILOILO_CENTER, ILOILO_MAP_OPTIONS, isWithinIloilo } from '../utils/iloiloMap.js';
import ReliableTileLayer from './ReliableTileLayer.jsx';
import OfflineIloiloLayer from './OfflineIloiloLayer.jsx';
import { leafletPinOptions } from '../utils/mapPin.js';
import DirectionsLink from './DirectionsLink.jsx';

const buyerLocationIcon = L.divIcon({
  className: 'buyer-location-icon',
  html: '<span class="buyer-location-pulse"><span class="buyer-location-core"></span></span>',
  iconSize: [28, 28],
  iconAnchor: [14, 14],
});

function coordinatesToLatLng(value) {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [first, second] = value.map(Number);
  if (![first, second].every(Number.isFinite)) return null;
  const latLng = Math.abs(first) <= 90 && Math.abs(second) > 90 ? [first, second] : [second, first];
  return isWithinIloilo(latLng[0], latLng[1]) ? latLng : null;
}

function FitBatches({ batches }) {
  const map = useMap();
  useEffect(() => {
    const points = batches.map(x => coordinatesToLatLng(x.merchantId?.location?.coordinates)).filter(Boolean);
    if (points.length > 1) map.fitBounds(points, { padding: [38, 38], maxZoom: 14 });
    else if (points.length === 1) map.setView(points[0], 14);
  }, [batches, map]);
  return null;
}

function RefreshMapSize() {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    let refreshTimer;
    const refresh = () => {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => map.invalidateSize({ pan: false }), 250);
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refresh);
    observer?.observe(container);
    window.addEventListener('resize', refresh);
    refresh();
    return () => { window.clearTimeout(refreshTimer); observer?.disconnect(); window.removeEventListener('resize', refresh); };
  }, [map]);
  return null;
}

// Every store with food posted right now shows the SalbarKain pin.
const batchPinIcon = L.divIcon(leafletPinOptions());

function BatchPin({ batch, onSelect }) {
  const icon = batchPinIcon;
  const coordinates = coordinatesToLatLng(batch.merchantId?.location?.coordinates);
  if (!coordinates) return null;
  return <Marker position={coordinates} icon={icon} title={`${batch.itemName || 'Food batch'} at ${batch.merchantId?.storeName || 'a partner store'}`} alt={`${batch.itemName || 'Food batch'} map pin`} eventHandlers={{ click: () => onSelect(batch) }}>
    <Popup><p className="map-popup-title">{batch.itemName}</p><p className="map-popup-place">{batch.merchantId?.storeName} · {batch.merchantId?.barangay || 'Barangay unspecified'}, {batch.merchantId?.municipality || ''}</p><p className="map-popup-price">{batch.isDonationOnly ? 'Free for verified NGOs' : `₱${Number(batch.price).toFixed(2)}`}</p><DirectionsLink lat={coordinates[0]} lng={coordinates[1]} storeName={batch.merchantId?.storeName} /></Popup>
  </Marker>;
}

function PartnerPin({ partner, focused = false }) {
  // A verified store with nothing posted right now: same pin, smaller and softer.
  const icon = useMemo(() => L.divIcon(leafletPinOptions(focused ? 'is-focused' : 'is-quiet')), [focused]);
  const position = coordinatesToLatLng(partner?.location?.coordinates);
  if (!position) return null;
  return <Marker position={position} icon={icon} title={partner.storeName || 'Verified food partner'} alt={`${partner.storeName || 'Verified food partner'} map pin`}><Popup><p className="map-popup-title">{partner.storeName || 'Verified food partner'}</p><p className="map-popup-place">{[partner.barangay, partner.municipality].filter(Boolean).join(', ')}</p><p className="map-popup-note">{focused ? 'Selected partner' : 'No food posted right now'}</p><DirectionsLink lat={position[0]} lng={position[1]} storeName={partner.storeName} /></Popup></Marker>;
}

function FocusMapView({ partner }) {
  const map = useMap();
  useEffect(() => {
    const position = coordinatesToLatLng(partner?.location?.coordinates);
    if (!position) return;
    const timer = window.setTimeout(() => {
      map.invalidateSize({ pan: false });
      map.flyTo(position, 16, { duration: 0.8 });
    }, 280);
    return () => { window.clearTimeout(timer); try { map.stop(); } catch { /* map already removed */ } };
  }, [map, partner]);
  return null;
}

// Hands the Leaflet map to a page that draws its own controls.
function MapReady({ onReady }) {
  const map = useMap();
  useEffect(() => { onReady?.(map); }, [map, onReady]);
  return null;
}

function CurrentLocationPin({ coordinates }) {
  const position = coordinatesToLatLng(coordinates);
  if (!position) return null;
  return <Marker position={position} icon={buyerLocationIcon} title="Your current location" alt="Your current location" zIndexOffset={1000}><Popup><p className="map-popup-title">Your current location</p></Popup></Marker>;
}

export default function BatchMap({ batches = [], partners = [], focusedPartner = null, userCoords = null, onSelect = () => {}, onReady = null, className = '' }) {
  const [tileError, setTileError] = useState(false); const [tilesReady, setTilesReady] = useState(false); const [mapKey, setMapKey] = useState(0);
  const reportTileStatus = useCallback(status => { setTilesReady(status === 'ready'); setTileError(status === 'error'); }, []);
  function retryTiles() { setTileError(false); setTilesReady(false); setMapKey(value => value + 1); }
  return <section className={`map-panel ${className}`} aria-label="Surplus food map"><MapContainer key={mapKey} center={ILOILO_CENTER} zoom={13} {...ILOILO_MAP_OPTIONS} scrollWheelZoom={false} zoomControl={!onReady} preferCanvas>
    {onReady && <MapReady onReady={onReady} />}
    <OfflineIloiloLayer />
    <ReliableTileLayer retryKey={mapKey} onStatus={reportTileStatus} />
    <RefreshMapSize />
    <FitBatches batches={batches} />
    <FocusMapView partner={focusedPartner} />
    {batches.map(batch => <BatchPin key={batch._id} batch={batch} onSelect={onSelect} />)}
    {partners.filter(partner => !batches.some(batch => String(batch.merchantId?._id) === String(partner._id))).map(partner => <PartnerPin key={`partner-${partner._id}`} partner={partner} focused={String(focusedPartner?._id) === String(partner._id)} />)}
    {userCoords && <CurrentLocationPin coordinates={userCoords} />}
  </MapContainer>{!tilesReady && !tileError && <div className="map-tile-status" role="status">Showing Iloilo guide while live streets load…</div>}{tileError && <div className="map-tile-alert" role="alert"><span>Showing the offline Iloilo map. Live streets are temporarily unavailable.</span><button type="button" className="secondary-button compact" onClick={retryTiles}>Retry live map</button></div>}</section>;
}
