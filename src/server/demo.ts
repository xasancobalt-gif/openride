/**
 * Demo presence simulator.
 *
 * Only touches rows whose `presence.source = 'demo'` — i.e. seeded demo riders
 * created by `npm run seed`. Real riders' positions come exclusively from their
 * own browser GPS and are never modified by the server.
 *
 * Every marker produced here is labelled "Demo" in the UI and every API response
 * carries `demo: true`, so a demo position can never be mistaken for a real one.
 */
import { isoPlusSeconds, nowIso, q } from './db.js';
import { env } from './env.js';
import { publishToRole } from './realtime.js';

const BBOX = { minLat: 18.475, maxLat: 18.575, minLng: 73.805, maxLng: 73.925 };

function seeded(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 100000;
  return h / 100000;
}

let started = false;

export function startDemoSimulation() {
  if (started || !env.DEMO_MODE) return;
  started = true;
  const tick = () => {
    const rows = q.all<any>(
      "SELECT user_id, lat, lng FROM presence WHERE source = 'demo' AND status = 'online' AND lat IS NOT NULL",
    );
    const t = Date.now() / 1000;
    for (const row of rows) {
      const seed = seeded(row.user_id) * Math.PI * 2;
      // slow pseudo-random walk, ~30–80 m per tick
      const lat = row.lat + 0.00035 * Math.sin(t / 23 + seed);
      const lng = row.lng + 0.00035 * Math.cos(t / 19 + seed * 1.7);
      if (lat < BBOX.minLat || lat > BBOX.maxLat || lng < BBOX.minLng || lng > BBOX.maxLng) continue;
      q.run(
        `UPDATE presence SET lat = ?, lng = ?, updated_at = ?, expires_at = ? WHERE user_id = ? AND source = 'demo'`,
        +lat.toFixed(6),
        +lng.toFixed(6),
        nowIso(),
        isoPlusSeconds(env.PRESENCE_TTL_SECONDS * 20),
        row.user_id,
      );
    }
    if (rows.length) publishToRole('customer', 'discovery:dirty', { reason: 'demo-tick', at: nowIso() });
  };
  setInterval(tick, 8000).unref();
  console.log('[demo] presence simulator running (demo rows only)');
}
