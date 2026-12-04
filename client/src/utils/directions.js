// Google Maps directions to a store. Google starts the route from the
// person's own location, and on phones the link opens the Maps app.
export function directionsUrl(lat, lng) {
  const latitude = Number(lat); const longitude = Number(lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${latitude.toFixed(6)},${longitude.toFixed(6)}`;
}
