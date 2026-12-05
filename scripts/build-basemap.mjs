#!/usr/bin/env node
/**
 * Rebuild the bundled vector basemap from OpenStreetMap.
 *
 *   node scripts/build-basemap.mjs                       # default: Pune
 *   node scripts/build-basemap.mjs --bbox 18.47,73.80,18.58,73.93 --out public/basemap.json
 *
 * The output is a compact, delta-encoded set of polylines that MapView paints on
 * a canvas — no tile server, no API key, no third-party requests at runtime.
 * Data © OpenStreetMap contributors, licensed under the ODbL.
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
};

const BBOX = argOf('bbox', '18.470,73.800,18.580,73.930'); // south,west,north,east
const OUT = path.resolve(argOf('out', path.join(process.cwd(), 'public', 'basemap.json')));
const PLACES_OUT = path.resolve(argOf('places', path.join(process.cwd(), 'public', 'places.json')));
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const CLASSES = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, residential: 5, unclassified: 6 };
const USER_AGENT = 'OpenRide-basemap-builder/1.0 (+https://github.com/openride/openride)';

function perpDistance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Douglas–Peucker simplification. */
function simplify(points, tolerance) {
  if (points.length < 3) return points;
  let index = 0;
  let max = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpDistance(points[i], points[0], points[points.length - 1]);
    if (d > max) {
      max = d;
      index = i;
    }
  }
  if (max <= tolerance) return [points[0], points[points.length - 1]];
  const left = simplify(points.slice(0, index + 1), tolerance);
  const right = simplify(points.slice(index), tolerance);
  return left.slice(0, -1).concat(right);
}

async function overpass(query) {
  let lastError;
  for (const endpoint of ENDPOINTS) {
    try {
      console.log(`  → ${endpoint}`);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT },
        body: new URLSearchParams({ data: query }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastError = err;
      console.warn(`    failed: ${err.message}`);
    }
  }
  throw lastError;
}

console.log(`Building basemap for bbox ${BBOX} …`);

/* ---------------------------- roads ---------------------------- */
const roadsQuery = `[out:json][timeout:120];
way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified)$"](${BBOX});
out geom;`;
const roads = await overpass(roadsQuery);
console.log(`  downloaded ${roads.elements?.length ?? 0} ways`);

const encoded = [];
let dropped = 0;
for (const way of roads.elements ?? []) {
  if (way.type !== 'way' || !way.geometry) continue;
  const cls = CLASSES[way.tags?.highway];
  if (cls === undefined) continue;
  let pts = way.geometry.map((g) => [g.lon, g.lat]);
  if (pts.length < 2) continue;
  if (cls >= 5 && pts.length < 4) {
    dropped++;
    continue;
  }
  pts = simplify(pts, cls <= 1 ? 0.00012 : cls <= 3 ? 0.0001 : 0.00028);
  // quantise to 1e-5° then delta-encode to keep the payload small
  const scale = 1e5;
  const q = [];
  let px = 0;
  let py = 0;
  for (const [lon, lat] of pts) {
    const x = Math.round(lon * scale);
    const y = Math.round(lat * scale);
    q.push(x - px, y - py);
    px = x;
    py = y;
  }
  const entry = { c: cls, q };
  if (way.tags?.name && cls <= 4) entry.n = way.tags.name;
  if (way.tags?.oneway === 'yes') entry.o = 1;
  encoded.push(entry);
}

const payload = {
  attribution: '© OpenStreetMap contributors (ODbL)',
  bbox: BBOX.split(',').map(Number),
  scale: 1e5,
  roads: encoded,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(payload));
console.log(`  wrote ${encoded.length} road segments (${dropped} short minor ways dropped)`);
console.log(`  ${OUT} — ${(JSON.stringify(payload).length / 1024).toFixed(0)} KB`);

/* --------------------------- place labels --------------------------- */
try {
  const placesQuery = `[out:json][timeout:60];
node["place"~"^(suburb|neighbourhood|quarter|locality)$"](${BBOX});
out;`;
  const places = await overpass(placesQuery);
  const seen = new Set();
  const list = [];
  for (const el of places.elements ?? []) {
    const name = el.tags?.name;
    if (!name || seen.has(name)) continue;
    seen.add(name);
    list.push({ n: name, x: Number(el.lon.toFixed(4)), y: Number(el.lat.toFixed(4)) });
  }
  fs.writeFileSync(PLACES_OUT, JSON.stringify(list));
  console.log(`  ${PLACES_OUT} — ${list.length} place labels`);
} catch (err) {
  console.warn(`  place labels skipped: ${err.message}`);
}

console.log('\nDone. Restart the server (or hard-refresh) to see the new basemap.');
