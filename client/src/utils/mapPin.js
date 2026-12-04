// The SalbarKain map pin: a cream drop holding a rising sun over a bowl.
// One drawing for every map (2D, 3D, location picker, admin) so a store
// looks the same wherever it appears. Colours are attributes, not CSS,
// so older pin styles cannot repaint it.
const BODY = 'M59 154C47 136 0 100 0 59a59 59 0 0 1 118 0c0 41-47 77-59 95Z';

export const SALBAR_PIN_SVG = '<svg viewBox="-3 -3 124 160" aria-hidden="true" focusable="false">'
  + `<path d="${BODY}" fill="#F4EAD5" stroke="#123524" stroke-opacity="0.35" stroke-width="3" stroke-linejoin="round"/>`
  + '<path d="M39 55a20 20 0 0 1 40 0Z" fill="#F0A73A"/>'
  + '<path d="M22 63h74a37 37 0 0 1-74 0Z" fill="#123524"/>'
  + '</svg>';

// Pixel size of the pin, and where its tip touches the map.
export const PIN_SIZE = [32, 42];
export const PIN_TIP = [16, 41];

// Leaflet divIcon options for the pin. `variant` adds a class:
// 'is-focused' (selected store) or 'is-quiet' (store with no food posted now).
export function leafletPinOptions(variant = '') {
  return {
    className: 'iloilo-map-pin-wrap',
    html: `<span class="salbar-pin${variant ? ` ${variant}` : ''}">${SALBAR_PIN_SVG}</span>`,
    iconSize: PIN_SIZE,
    iconAnchor: PIN_TIP,
    popupAnchor: [0, -38],
  };
}
