const { CITY_COORDS } = require('./constants');

function haversineKm(a, b) {
  const R = 6371, rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Returns {lat,lng,approx} using real coordinates if present, else the city centroid, else null. */
function resolvePoint(loc = {}) {
  if (Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) return { lat: loc.lat, lng: loc.lng, approx: false };
  const c = CITY_COORDS[loc.city];
  return c ? { lat: c[0], lng: c[1], approx: true } : null;
}

/** Road distance is ~1.3x straight line in cities; used for a rough estimate only. */
function distanceKm(locA, locB) {
  const a = resolvePoint(locA), b = resolvePoint(locB);
  if (!a || !b) return { km: null, approx: true };
  const same = locA.city && locA.city === locB.city && (a.approx || b.approx);
  // two records in the same city with only centroid data -> assume a typical 5 km intra-city trip
  if (same && a.approx && b.approx) return { km: 5, approx: true };
  return { km: Math.round(haversineKm(a, b) * 1.3 * 100) / 100, approx: a.approx || b.approx };
}
module.exports = { haversineKm, resolvePoint, distanceKm };
