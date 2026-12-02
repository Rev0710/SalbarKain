// Official local government units of Iloilo: Iloilo City, Passi City and the
// province's 42 municipalities. Keep in sync with server/utils/iloiloPlaces.js.
export const ILOILO_LOCALITIES = [
  'Iloilo City', 'Passi City',
  'Ajuy', 'Alimodian', 'Anilao', 'Badiangan', 'Balasan', 'Banate', 'Barotac Nuevo', 'Barotac Viejo',
  'Batad', 'Bingawan', 'Cabatuan', 'Calinog', 'Carles', 'Concepcion', 'Dingle', 'Dueñas', 'Dumangas',
  'Estancia', 'Guimbal', 'Igbaras', 'Janiuay', 'Lambunao', 'Leganes', 'Lemery', 'Leon', 'Maasin',
  'Miagao', 'Mina', 'New Lucena', 'Oton', 'Pavia', 'Pototan', 'San Dionisio', 'San Enrique',
  'San Joaquin', 'San Miguel', 'San Rafael', 'Santa Barbara', 'Sara', 'Tigbauan', 'Tubungan', 'Zarraga',
];

const fold = (value) => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Town names that are also common barangay names, so seeing them inside a
// barangay is not by itself a sign of a mix-up.
const COMMON_BARANGAY_NAMES = new Set(['san miguel', 'san rafael', 'san enrique', 'san joaquin', 'concepcion', 'leon', 'santa barbara', 'mina', 'lemery', 'sara']);

// If the barangay or address names a different Iloilo town than the one
// chosen (e.g. "Igtuble Tubungan" with "Iloilo City"), return that town.
export function mismatchedLocality(text, chosenMunicipality) {
  const haystack = ` ${fold(text).replace(/[^a-z0-9]+/g, ' ')} `;
  const chosen = fold(chosenMunicipality);
  return ILOILO_LOCALITIES.find((town) => {
    // "Iloilo" alone usually means the province ("Pavia, Iloilo"), so only
    // "Iloilo City" counts for the city; "Passi" alone does mean Passi City.
    const name = town === 'Iloilo City' ? 'iloilo city' : fold(town).replace(/ city$/, '');
    if (!name || fold(town) === chosen || chosen.startsWith(name)) return false;
    if (COMMON_BARANGAY_NAMES.has(name)) return false;
    return haystack.includes(` ${name} `);
  }) || null;
}
