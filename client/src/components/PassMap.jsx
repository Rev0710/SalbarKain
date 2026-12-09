import { useMemo } from 'react';
import L from 'leaflet';
import { MapContainer, Marker } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { ILOILO_MAP_OPTIONS, isWithinIloilo } from '../utils/iloiloMap.js';
import { leafletPinOptions } from '../utils/mapPin.js';
import ReliableTileLayer from './ReliableTileLayer.jsx';

// The store's spot on a small, still map at the top of the pickup pass.
// Coordinates arrive as GeoJSON [lng, lat]; a swapped pair is put right.
function toLatLng(value) {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [first, second] = value.map(Number);
  if (![first, second].every(Number.isFinite)) return null;
  const latLng = Math.abs(first) <= 90 && Math.abs(second) > 90 ? [first, second] : [second, first];
  return isWithinIloilo(latLng[0], latLng[1]) ? latLng : null;
}

export default function PassMap({ coordinates, storeName }) {
  const position = useMemo(() => toLatLng(coordinates), [coordinates]);
  const icon = useMemo(() => L.divIcon(leafletPinOptions('is-focused')), []);
  if (!position) return null;
  return <div className="rs-pass-map" role="img" aria-label={`Map showing ${storeName || 'the store'}`}>
    <MapContainer center={position} zoom={16} {...ILOILO_MAP_OPTIONS} zoomControl={false} dragging={false} scrollWheelZoom={false} doubleClickZoom={false} touchZoom={false} keyboard={false}>
      <ReliableTileLayer />
      <Marker position={position} icon={icon} interactive={false} />
    </MapContainer>
  </div>;
}
