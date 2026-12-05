/** Geographic helpers. All coordinates are WGS84 degrees. */

export const EARTH_RADIUS_KM = 6371.0088;

export function isValidLat(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= -90 && v <= 90;
}
export function isValidLng(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= -180 && v <= 180;
}

/** Great-circle distance in kilometres. */
export function distanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Coarsens a coordinate to a grid so map markers stay useful without revealing
 * a doorstep. `precisionMeters` of 0 returns the exact point.
 * The grid is deterministic per point (no random jitter) so a rider's marker
 * does not dance between refreshes.
 */
export function coarsen(
  point: { lat: number; lng: number },
  precisionMeters: number,
): { lat: number; lng: number } {
  if (!precisionMeters) return { lat: point.lat, lng: point.lng };
  const latStep = precisionMeters / 111_320;
  const lngStep = precisionMeters / (111_320 * Math.cos((point.lat * Math.PI) / 180) || 1);
  return {
    lat: Math.round(point.lat / latStep) * latStep,
    lng: Math.round(point.lng / lngStep) * lngStep,
  };
}

export function roundKm(km: number): number {
  return Math.round(km * 10) / 10;
}

/** Human distance band used when a rider hides exact distance. */
export function distanceLabel(km: number): string {
  if (km < 0.25) return 'under 250 m';
  if (km < 1) return `${Math.round(km * 1000 / 50) * 50} m`;
  return `${roundKm(km).toFixed(1)} km`;
}

export const PRECISION_METERS = {
  precise: 0,
  approximate: 400,
  hidden: 0,
} as const;
