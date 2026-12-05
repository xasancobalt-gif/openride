import { Router } from 'express';
import { z } from 'zod';
import { nowIso, isoPlusSeconds, q } from '../db.js';
import { env } from '../env.js';
import { isValidLat, isValidLng } from '../geo.js';
import { rateLimit, requireAuth } from '../security.js';
import { publishToRole } from '../realtime.js';

export const presenceRouter = Router();

const presenceSchema = z.object({
  status: z.enum(['online', 'paused', 'offline']),
  lat: z.number().optional(),
  lng: z.number().optional(),
  accuracyM: z.number().min(0).max(100000).optional(),
  source: z.enum(['gps', 'demo']).optional(),
});

function selfPresence(userId: string) {
  const row = q.get<any>('SELECT * FROM presence WHERE user_id = ?', userId);
  if (!row) return { status: 'offline' as const };
  const stale = row.expires_at ? new Date(row.expires_at).getTime() < Date.now() : row.status === 'online';
  return {
    status: stale && row.status === 'online' ? ('offline' as const) : row.status,
    lat: row.lat,
    lng: row.lng,
    accuracyM: row.accuracy_m,
    source: row.source,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
  };
}

presenceRouter.get('/presence', requireAuth('rider', 'customer'), (req, res) => {
  res.json({ presence: selfPresence(req.user!.id) });
});

presenceRouter.post(
  '/presence',
  requireAuth('rider'),
  rateLimit({ bucket: 'presence', max: 240, windowMs: 5 * 60 * 1000, key: (req) => req.user!.id }),
  (req, res) => {
    const parsed = presenceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'validation_failed', message: 'Invalid availability payload.' });
    }
    const { status, lat, lng, accuracyM, source } = parsed.data;
    const userId = req.user!.id;
    const ts = nowIso();

    if (status === 'online') {
      if (!isValidLat(lat) || !isValidLng(lng)) {
        return res.status(400).json({
          error: 'location_required',
          message: 'We need a position to show you to nearby customers. Allow location access or use demo mode.',
        });
      }
      if (source === 'demo' && !env.DEMO_MODE) {
        return res.status(403).json({ error: 'demo_disabled', message: 'Demo mode is disabled on this instance.' });
      }
      q.run(
        `INSERT INTO presence (user_id, status, lat, lng, accuracy_m, source, updated_at, expires_at)
         VALUES (?, 'online', ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           status='online', lat=excluded.lat, lng=excluded.lng, accuracy_m=excluded.accuracy_m,
           source=excluded.source, updated_at=excluded.updated_at, expires_at=excluded.expires_at`,
        userId,
        lat,
        lng,
        accuracyM ?? null,
        source || 'gps',
        ts,
        isoPlusSeconds(env.PRESENCE_TTL_SECONDS),
      );
    } else {
      // paused: hidden from discovery, coordinates discarded immediately.
      // offline: broadcasting stops and coordinates are wiped.
      q.run(
        `INSERT INTO presence (user_id, status, lat, lng, accuracy_m, source, updated_at, expires_at)
         VALUES (?, ?, NULL, NULL, NULL, ?, ?, NULL)
         ON CONFLICT(user_id) DO UPDATE SET
           status=excluded.status, lat=NULL, lng=NULL, accuracy_m=NULL,
           source=excluded.source, updated_at=excluded.updated_at, expires_at=NULL`,
        userId,
        status,
        source || 'gps',
        ts,
      );
    }

    // Customers watching the map refresh their discovery data.
    publishToRole('customer', 'discovery:dirty', { at: ts, reason: 'presence' });
    return res.json({ presence: selfPresence(userId) });
  },
);
