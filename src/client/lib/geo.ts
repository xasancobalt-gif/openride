import { useCallback, useEffect, useRef, useState } from 'react';
import { readSession, writeSession } from './storage';

export interface GeoPosition {
  lat: number;
  lng: number;
  accuracy?: number;
}

export type GeoStatus = 'idle' | 'requesting' | 'granted' | 'denied' | 'unavailable';

export const PUNE_CENTER: GeoPosition = { lat: 18.5204, lng: 73.8567 };

/** A demo position near the city centre, clearly flagged as demo everywhere. */
export function demoPosition(spreadMeters = 900): GeoPosition {
  const angle = Math.random() * Math.PI * 2;
  const radius = Math.random() * spreadMeters;
  const dLat = (Math.cos(angle) * radius) / 111320;
  const dLng = (Math.sin(angle) * radius) / (111320 * Math.cos((PUNE_CENTER.lat * Math.PI) / 180));
  return { lat: +(PUNE_CENTER.lat + dLat).toFixed(6), lng: +(PUNE_CENTER.lng + dLng).toFixed(6), accuracy: 25 };
}

/**
 * Browser GPS with an explicit, labelled demo fallback.
 * OpenRide never invents a position and calls it real: `source` tells the UI
 * (and the server) whether a coordinate came from the device or from demo mode.
 */
export function useGeolocation(options: { watch?: boolean; autoRequest?: boolean } = {}) {
  const { watch = false, autoRequest = false } = options;
  const [status, setStatus] = useState<GeoStatus>('idle');
  const [position, setPosition] = useState<GeoPosition | null>(null);
  const [source, setSource] = useState<'gps' | 'demo' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const watchId = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (watchId.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId.current);
      watchId.current = null;
    }
  }, []);

  const request = useCallback(() => {
    setError(null);
    if (!('geolocation' in navigator)) {
      setStatus('unavailable');
      setError('This browser or context does not expose GPS. Use demo location to explore the map.');
      return;
    }
    setStatus('requesting');
    const onSuccess = (pos: GeolocationPosition) => {
      setPosition({ lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6), accuracy: pos.coords.accuracy });
      setSource('gps');
      setStatus('granted');
      setError(null);
    };
    const onError = (err: GeolocationPositionError) => {
      setStatus(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable');
      setError(
        err.code === err.PERMISSION_DENIED
          ? 'Location permission was blocked. You can use demo location instead.'
          : 'Your device could not provide a fix. Try again or use demo location.',
      );
    };
    if (watch) {
      stop();
      watchId.current = navigator.geolocation.watchPosition(onSuccess, onError, {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000,
      });
    } else {
      navigator.geolocation.getCurrentPosition(onSuccess, onError, { enableHighAccuracy: true, timeout: 15000 });
    }
  }, [watch, stop]);

  const useDemo = useCallback((spreadMeters = 900) => {
    stop();
    setPosition(demoPosition(spreadMeters));
    setSource('demo');
    setStatus('granted');
    setError(null);
  }, [stop]);

  const setManual = useCallback((pos: GeoPosition) => {
    setPosition({ lat: +pos.lat.toFixed(6), lng: +pos.lng.toFixed(6) });
    setSource('demo');
    setStatus('granted');
  }, []);

  useEffect(() => {
    if (autoRequest) request();
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { status, position, source, error, request, useDemo, setManual, stop };
}

export function metersLabel(m?: number | null): string {
  if (!m) return '';
  return m < 1000 ? `±${Math.round(m)} m` : `±${(m / 1000).toFixed(1)} km`;
}

export function haversineKm(a: GeoPosition, b: GeoPosition): number {
  const R = 6371.0088;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/* Last known customer origin, kept in sessionStorage so a profile page can
   respect "nearby only" contact rules without re-prompting for GPS. */
const ORIGIN_KEY = 'openride:origin';

export function saveStoredOrigin(pos: GeoPosition) {
  writeSession(ORIGIN_KEY, JSON.stringify({ lat: pos.lat, lng: pos.lng }));
}

export function loadStoredOrigin(): GeoPosition | null {
  const raw = readSession(ORIGIN_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as GeoPosition;
  } catch {
    return null;
  }
}
