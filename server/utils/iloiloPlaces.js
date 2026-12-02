// Official local government units of Iloilo: Iloilo City (highly urbanized),
// Passi City (component city) and the province's 42 municipalities.
const ILOILO_LOCALITIES = [
  'Iloilo City', 'Passi City',
  'Ajuy', 'Alimodian', 'Anilao', 'Badiangan', 'Balasan', 'Banate', 'Barotac Nuevo', 'Barotac Viejo',
  'Batad', 'Bingawan', 'Cabatuan', 'Calinog', 'Carles', 'Concepcion', 'Dingle', 'Dueñas', 'Dumangas',
  'Estancia', 'Guimbal', 'Igbaras', 'Janiuay', 'Lambunao', 'Leganes', 'Lemery', 'Leon', 'Maasin',
  'Miagao', 'Mina', 'New Lucena', 'Oton', 'Pavia', 'Pototan', 'San Dionisio', 'San Enrique',
  'San Joaquin', 'San Miguel', 'San Rafael', 'Santa Barbara', 'Sara', 'Tigbauan', 'Tubungan', 'Zarraga',
];

// Accepted for accounts saved before the full list existed; not offered for new choices.
const LEGACY_LOCALITIES = ['Other Iloilo Municipality'];

function isIloiloLocality(value, { allowLegacy = false } = {}) {
  if (typeof value !== 'string') return false;
  const name = value.trim();
  return ILOILO_LOCALITIES.includes(name) || (allowLegacy && LEGACY_LOCALITIES.includes(name));
}

// Rough bounding box for Iloilo Province and Iloilo City (lat/lng).
const ILOILO_BOUNDS = { minLat: 10.4, maxLat: 11.6, minLng: 122.05, maxLng: 123.35 };

function isWithinIloiloBounds(latitude, longitude) {
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    && latitude >= ILOILO_BOUNDS.minLat && latitude <= ILOILO_BOUNDS.maxLat
    && longitude >= ILOILO_BOUNDS.minLng && longitude <= ILOILO_BOUNDS.maxLng;
}

module.exports = { ILOILO_LOCALITIES, LEGACY_LOCALITIES, isIloiloLocality, ILOILO_BOUNDS, isWithinIloiloBounds };
