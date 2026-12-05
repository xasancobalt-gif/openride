import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Icon } from './icons';
import { useTheme } from '../lib/store';

/* ------------------------------------------------------------------ */
/* Bundled basemap                                                     */
/*                                                                     */
/* OpenRide ships a simplified OSM extract of the Pune area so the map */
/* renders instantly and works with zero third-party requests. The     */
/* optional OSM raster layer is one tap away for detailed context.     */
/* ------------------------------------------------------------------ */

type Basemap = {
  bbox: [number, number, number, number];
  scale: number;
  roads: { c: number; n?: string; o?: 1; q: number[] }[];
};

type Road = { c: number; name?: string; pts: [number, number][]; bbox: [number, number, number, number] };

let basemapPromise: Promise<{ roads: Road[]; places: { n: string; x: number; y: number }[] }> | null = null;

function loadBasemap() {
  if (!basemapPromise) {
    basemapPromise = (async () => {
      const [res, placesRes] = await Promise.all([
        fetch('/basemap.json'),
        fetch('/places.json').catch(() => null),
      ]);
      const data: Basemap = await res.json();
      const roads: Road[] = data.roads.map((w) => {
        let x = 0;
        let y = 0;
        const pts: [number, number][] = [];
        for (let i = 0; i < w.q.length; i += 2) {
          x += w.q[i];
          y += w.q[i + 1];
          pts.push([y / data.scale, x / data.scale]); // [lat, lng]
        }
        let minLat = 90;
        let maxLat = -90;
        let minLng = 180;
        let maxLng = -180;
        for (const [lat, lng] of pts) {
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
          if (lng < minLng) minLng = lng;
          if (lng > maxLng) maxLng = lng;
        }
        return { c: w.c, name: w.n, pts, bbox: [minLat, minLng, maxLat, maxLng] };
      });
      let places: { n: string; x: number; y: number }[] = [];
      try {
        if (placesRes?.ok) places = await placesRes.json();
      } catch {
        places = [];
      }
      return { roads, places };
    })();
  }
  return basemapPromise;
}

const ROAD_TOKENS = [
  '--map-motorway',
  '--map-motorway',
  '--map-major',
  '--map-major',
  '--map-minor',
  '--map-minor',
  '--map-minor',
];

/** Canvas/SVG cannot resolve CSS custom properties — read real colour values. */
export function readCssVar(name: string, fallback = '#888'): string {
  if (typeof window === 'undefined') return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

export function mapPalette() {
  return {
    roads: ROAD_TOKENS.map((t) => readCssVar(t, '#cccccc')),
    label: readCssVar('--map-label', '#999999'),
    brand: readCssVar('--brand', '#c8f751'),
    brandStrong: readCssVar('--brand-strong', '#a8dd2d'),
  };
}
const ROAD_WIDTHS = [
  [3.6, 8],
  [3.2, 8],
  [2.8, 7],
  [2.2, 6],
  [1.6, 5],
  [1.2, 4],
  [1.0, 3.5],
];

/** A Leaflet layer that paints the bundled street network onto a canvas. */
function createBasemapLayer() {
  const Layer = L.Layer.extend({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    initialize(this: any) {
      this._roads = [];
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onAdd(this: any, map: L.Map) {
      this._map = map;
      this._canvas = L.DomUtil.create('canvas', 'openride-basemap') as HTMLCanvasElement;
      Object.assign(this._canvas.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        pointerEvents: 'none',
      });
      map.getPanes().tilePane.appendChild(this._canvas);
      map.on('move zoom viewreset resize moveend', this._draw, this);
      loadBasemap().then(({ roads, places }) => {
        this._roads = roads;
        this._places = places;
        this._draw();
      });
      this._draw();
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onRemove(this: any, map: L.Map) {
      map.off('move zoom viewreset resize moveend', this._draw, this);
      this._canvas?.remove();
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    _draw(this: any) {
      const map: L.Map = this._map;
      const canvas: HTMLCanvasElement = this._canvas;
      if (!map || !canvas) return;
      const size = map.getSize();
      if (!size.x || !size.y) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== size.x * dpr || canvas.height !== size.y * dpr) {
        canvas.width = size.x * dpr;
        canvas.height = size.y * dpr;
        canvas.style.width = `${size.x}px`;
        canvas.style.height = `${size.y}px`;
        canvas.style.left = '0px';
        canvas.style.top = '0px';
        L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
      } else {
        L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.x, size.y);

      const zoom = map.getZoom();
      const scale = 256 * Math.pow(2, zoom);
      const origin = map.getPixelOrigin();
      const topLeft = map.containerPointToLayerPoint([0, 0]);
      const kx = origin.x + topLeft.x;
      const ky = origin.y + topLeft.y;
      const project = (lat: number, lng: number): [number, number] => {
        const x = ((lng + 180) / 360) * scale - kx;
        const s = Math.sin((lat * Math.PI) / 180);
        const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale - ky;
        return [x, y];
      };

      const palette = mapPalette();
      const bounds = map.getBounds();
      const minLat = bounds.getSouth() - 0.01;
      const maxLat = bounds.getNorth() + 0.01;
      const minLng = bounds.getWest() - 0.01;
      const maxLng = bounds.getEast() + 0.01;

      const maxClass = zoom >= 15 ? 6 : zoom >= 14 ? 5 : zoom >= 13 ? 4 : zoom >= 12 ? 3 : 2;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // draw by class so majors sit on top of minors
      for (let cls = Math.min(6, maxClass); cls >= 0; cls--) {
        ctx.beginPath();
        let drew = false;
        for (const road of this._roads as Road[]) {
          if (road.c !== cls) continue;
          const [rMinLat, rMinLng, rMaxLat, rMaxLng] = road.bbox;
          if (rMaxLat < minLat || rMinLat > maxLat || rMaxLng < minLng || rMinLng > maxLng) continue;
          const pts = road.pts;
          const [x0, y0] = project(pts[0][0], pts[0][1]);
          ctx.moveTo(x0, y0);
          for (let i = 1; i < pts.length; i++) {
            const [x, y] = project(pts[i][0], pts[i][1]);
            ctx.lineTo(x, y);
          }
          drew = true;
        }
        if (!drew) continue;
        const width = ROAD_WIDTHS[cls][zoom >= 14 ? 1 : 0];
        ctx.strokeStyle = palette.roads[cls];
        ctx.lineWidth = cls >= 5 ? Math.max(0.9, width * 0.8) : width;
        ctx.stroke();
      }

      // neighbourhood labels at closer zooms
      if (zoom >= 13 && this._places?.length) {
        ctx.fillStyle = palette.label;
        ctx.font = '600 11px system-ui, -apple-system, Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.globalAlpha = zoom >= 14 ? 0.9 : 0.6;
        for (const place of this._places as { n: string; x: number; y: number }[]) {
          const [x, y] = project(place.y, place.x);
          if (x < -50 || y < -20 || x > size.x + 50 || y > size.y + 20) continue;
          ctx.fillText(place.n.toUpperCase(), x, y);
        }
        ctx.globalAlpha = 1;
      }
    },
  });
  return new (Layer as any)();
}

/* ------------------------------------------------------------------ */
/* Map                                                                 */
/* ------------------------------------------------------------------ */

export interface MapRider {
  id: string;
  name: string;
  avatarUrl?: string | null;
  lat: number;
  lng: number;
  approximate?: boolean;
  demo?: boolean;
  selected?: boolean;
}

interface MapViewProps {
  center: { lat: number; lng: number };
  zoom?: number;
  riders?: MapRider[];
  me?: { lat: number; lng: number } | null;
  radiusKm?: number;
  onSelectRider?: (id: string | null) => void;
  onMapClick?: (pos: { lat: number; lng: number }) => void;
  className?: string;
  showLayerToggle?: boolean;
  compact?: boolean;
  ariaLabel?: string;
}

export function MapView({
  center,
  zoom = 14,
  riders = [],
  me = null,
  radiusKm,
  onSelectRider,
  onMapClick,
  className = '',
  showLayerToggle = false,
  compact = false,
  ariaLabel = 'Live map of nearby active riders',
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<Map<string, L.Marker>>(new Map());
  const meMarkerRef = useRef<L.Marker | null>(null);
  const circleRef = useRef<L.Circle | null>(null);
  const rasterRef = useRef<L.TileLayer | null>(null);
  const [raster, setRaster] = useState(false);
  const [followMe, setFollowMe] = useState(true);
  const { resolved } = useTheme();
  const selectRef = useRef(onSelectRider);
  selectRef.current = onSelectRider;
  const clickRef = useRef(onMapClick);
  clickRef.current = onMapClick;

  /* init */
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [center.lat, center.lng],
      zoom,
      zoomControl: false,
      attributionControl: true,
      zoomAnimation: false,
      fadeAnimation: false,
      markerZoomAnimation: false,
      preferCanvas: true,
    });
    L.control.attribution({ prefix: false, position: 'bottomleft' }).addTo(map);
    map.attributionControl.addAttribution(
      'Basemap © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    );
    createBasemapLayer().addTo(map);
    map.on('click', (e: L.LeafletMouseEvent) => {
      clickRef.current?.({ lat: +e.latlng.lat.toFixed(6), lng: +e.latlng.lng.toFixed(6) });
    });
    map.on('dragstart', () => setFollowMe(false));
    mapRef.current = map;
    const invalidate = setTimeout(() => map.invalidateSize(), 60);
    return () => {
      clearTimeout(invalidate);
      map.remove();
      mapRef.current = null;
      markersRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* recenter when the "me" point arrives (only while following) */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (me && followMe) map.setView([me.lat, me.lng], Math.max(map.getZoom(), zoom), { animate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.lat, me?.lng]);

  /* my position dot */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!me) {
      meMarkerRef.current?.remove();
      meMarkerRef.current = null;
      return;
    }
    const icon = L.divIcon({
      className: 'or-marker or-marker-me',
      html: '<span class="or-marker-inner" style="width:20px;height:20px"><span class="or-marker-dot"></span></span>',
      iconSize: [20, 20],
      iconAnchor: [10, 10],
    });
    if (!meMarkerRef.current) {
      meMarkerRef.current = L.marker([me.lat, me.lng], { icon, interactive: false, zIndexOffset: 500 }).addTo(map);
    } else {
      meMarkerRef.current.setLatLng([me.lat, me.lng]);
    }
  }, [me?.lat, me?.lng]);

  /* radius circle */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (circleRef.current) {
      circleRef.current.remove();
      circleRef.current = null;
    }
    if (!radiusKm || !me) return;
    const palette = mapPalette();
    circleRef.current = L.circle([me.lat, me.lng], {
      radius: radiusKm * 1000,
      color: palette.brandStrong,
      weight: 1.5,
      opacity: 0.9,
      dashArray: '6 8',
      fillColor: palette.brand,
      fillOpacity: 0.07,
      interactive: false,
    }).addTo(map);
  }, [radiusKm, me?.lat, me?.lng, resolved]);

  /* rider markers (diffed) */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const seen = new Set<string>();

    for (const rider of riders) {
      seen.add(rider.id);
      const existing = markersRef.current.get(rider.id);
      if (existing) {
        existing.setLatLng([rider.lat, rider.lng]);
        const el = existing.getElement()?.querySelector('.or-marker-dot') as HTMLElement | null;
        el?.classList.toggle('is-selected', !!rider.selected);
        const wrapper = existing.getElement();
        wrapper?.classList.toggle('or-marker--approx', !!rider.approximate);
        continue;
      }
      const initials = rider.name
        .split(' ')
        .map((w) => w[0])
        .join('')
        .slice(0, 2)
        .toUpperCase();
      const inner = rider.avatarUrl
        ? `<img src="${rider.avatarUrl}" alt="" />`
        : `<span>${initials}</span>`;
      const icon = L.divIcon({
        className: `or-marker ${rider.approximate ? 'or-marker--approx' : ''} ${rider.selected ? 'is-selected' : ''}`,
        html: `<span class="or-marker-inner"><span class="or-marker-pulse"></span><span class="or-marker-dot ${rider.selected ? 'is-selected' : ''}">${inner}</span></span>`,
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      });
      const marker = L.marker([rider.lat, rider.lng], { icon, keyboard: true, title: rider.name, riseOnHover: true })
        .addTo(map)
        .on('click', () => selectRef.current?.(rider.id));
      markersRef.current.set(rider.id, marker);
    }

    for (const [id, marker] of markersRef.current) {
      if (!seen.has(id)) {
        marker.remove();
        markersRef.current.delete(id);
      }
    }
  }, [riders]);

  /* repaint basemap colours when the theme flips */
  useEffect(() => {
    const map = mapRef.current as any;
    if (!map) return;
    map.eachLayer((layer: any) => {
      if (typeof layer._draw === 'function') layer._draw();
    });
  }, [resolved]);

  /* optional OSM raster layer */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (raster && !rasterRef.current) {
      rasterRef.current = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© OpenStreetMap contributors',
        crossOrigin: true,
      }).addTo(map);
      rasterRef.current.setZIndex(1);
    } else if (!raster && rasterRef.current) {
      rasterRef.current.remove();
      rasterRef.current = null;
    }
  }, [raster]);

  const zoomBy = useCallback((delta: number) => {
    mapRef.current?.setZoom((mapRef.current?.getZoom() ?? 14) + delta, { animate: true });
  }, []);

  const locate = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    setFollowMe(true);
    if (me) map.setView([me.lat, me.lng], 15, { animate: true });
    else map.setView([center.lat, center.lng], zoom, { animate: true });
  }, [me, center.lat, center.lng, zoom]);

  return (
    <div className={`relative overflow-hidden ${className}`} style={{ background: 'var(--map-land)' }}>
      <div
        ref={containerRef}
        className="h-full w-full"
        role="application"
        aria-label={ariaLabel}
        style={{ minHeight: compact ? 180 : 320 }}
      />
      <div className="pointer-events-none absolute right-3 top-3 z-[500] flex flex-col gap-1.5">
        <div className="pointer-events-auto flex flex-col overflow-hidden rounded-xl border shadow-card" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
          <button onClick={() => zoomBy(1)} aria-label="Zoom in" className="grid h-9 w-9 place-items-center border-b transition-colors hover:opacity-80" style={{ borderColor: 'var(--border)', color: 'var(--ink)' }}>
            <Icon name="plus" size={16} />
          </button>
          <button onClick={() => zoomBy(-1)} aria-label="Zoom out" className="grid h-9 w-9 place-items-center transition-colors hover:opacity-80" style={{ color: 'var(--ink)' }}>
            <Icon name="minus" size={16} />
          </button>
        </div>
        <button
          onClick={locate}
          aria-label="Centre on my location"
          className="pointer-events-auto grid h-9 w-9 place-items-center rounded-xl border shadow-card transition-colors"
          style={{ borderColor: 'var(--border)', background: followMe ? 'var(--brand)' : 'var(--surface)', color: followMe ? 'var(--brand-ink)' : 'var(--ink)' }}
        >
          <Icon name="locate" size={16} />
        </button>
        {showLayerToggle && (
          <button
            onClick={() => setRaster((v) => !v)}
            aria-pressed={raster}
            aria-label={raster ? 'Use bundled basemap' : 'Load detailed OpenStreetMap tiles (needs internet)'}
            title={raster ? 'Bundled basemap' : 'Detailed OSM tiles (needs internet)'}
            className="pointer-events-auto grid h-9 w-9 place-items-center rounded-xl border shadow-card transition-colors"
            style={{ borderColor: 'var(--border)', background: raster ? 'var(--ink)' : 'var(--surface)', color: raster ? 'var(--bg)' : 'var(--ink)' }}
          >
            <Icon name="map" size={16} />
          </button>
        )}
      </div>
      {raster && (
        <div className="pointer-events-none absolute left-3 top-3 z-[500] rounded-lg px-2 py-1 text-[10px] font-medium" style={{ background: 'color-mix(in srgb, var(--surface) 90%, transparent)', color: 'var(--ink-3)', border: '1px solid var(--border)' }}>
          OSM tiles · needs internet
        </div>
      )}
    </div>
  );
}

export default MapView;
