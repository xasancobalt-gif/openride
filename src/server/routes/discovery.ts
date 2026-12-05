import { Router } from 'express';
import { nowIso, q } from '../db.js';
import { env } from '../env.js';
import { coarsen, distanceKm, distanceLabel, isValidLat, isValidLng, roundKm } from '../geo.js';
import { rateLimit, requireAuth } from '../security.js';
import { publicBadges } from '../safety/verification.js';

export const discoveryRouter = Router();

const MAX_RADIUS_KM = 25;

interface RiderRow {
  id: string;
  full_name: string;
  avatar_url: string | null;
  city: string | null;
  bike_make: string;
  bike_model: string;
  vehicle_category: string;
  operating_area: string | null;
  bio: string | null;
  years_experience: number | null;
  helmet_available: number;
  reg_last4: string | null;
  reg_visible: number;
  status: string | null;
  lat: number | null;
  lng: number | null;
  source: string | null;
  updated_at: string | null;
  expires_at: string | null;
  location_visibility: string;
  show_profile_details: number;
  who_can_contact: string;
  operating_radius_km: number;
  is_favourite: number;
}

function isFresh(row: RiderRow): boolean {
  if (!row.status || row.status !== 'online') return false;
  if (!row.expires_at) return false;
  const now = Date.now();
  if (new Date(row.expires_at).getTime() < now) return false;
  if (row.updated_at && now - new Date(row.updated_at).getTime() > env.PRESENCE_MAX_AGE_SECONDS * 1000) {
    return false;
  }
  return true;
}

discoveryRouter.get('/discovery', requireAuth('customer'), rateLimit({ bucket: 'discovery', max: 180, windowMs: 5 * 60 * 1000, key: (req) => req.user!.id }), (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!isValidLat(lat) || !isValidLng(lng)) {
    return res.status(400).json({
      error: 'location_required',
      message: 'Share a location (or use demo location) to discover nearby riders.',
    });
  }
  const prefs = q.get<any>('SELECT * FROM preferences WHERE user_id = ?', req.user!.id)!;
  const requestedRadius = Number(req.query.radiusKm);
  const radiusKm = Math.min(
    Number.isFinite(requestedRadius) && requestedRadius > 0 ? requestedRadius : prefs.max_distance_km,
    MAX_RADIUS_KM,
  );
  const categoryParam = String(req.query.category || 'all');
  const category = ['motorcycle', 'scooter'].includes(categoryParam) ? categoryParam : 'all';
  const onlineOnly = req.query.onlineOnly === undefined ? !!prefs.online_only : req.query.onlineOnly !== 'false';
  const search = String(req.query.q || '').trim().toLowerCase().slice(0, 40);
  // WomenConnect: an explicit filter that only ever returns verified-eligible riders.
  // It never silently falls back to the general pool.
  const womenConnect = String(req.query.womenConnect || '') === 'true';

  const rows = q.all<RiderRow>(
    `SELECT u.id, u.full_name, u.avatar_url, u.city,
            rp.bike_make, rp.bike_model, rp.vehicle_category, rp.operating_area, rp.bio,
            rp.years_experience, rp.helmet_available, rp.reg_last4, rp.reg_visible,
            p.status, p.lat, p.lng, p.source, p.updated_at, p.expires_at,
            pref.location_visibility, pref.show_profile_details, pref.who_can_contact,
            pref.operating_radius_km,
            (SELECT COUNT(*) FROM favourites f WHERE f.user_id = ? AND f.rider_id = u.id) AS is_favourite
       FROM users u
       JOIN rider_profiles rp ON rp.user_id = u.id
       JOIN preferences pref ON pref.user_id = u.id
       LEFT JOIN presence p ON p.user_id = u.id
      WHERE u.role = 'rider'
        AND u.status = 'active'
        AND pref.discoverable = 1
        AND NOT EXISTS (
          SELECT 1 FROM blocks b
           WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
              OR (b.blocker_id = u.id AND b.blocked_id = ?)
        )
        -- Moderator-issued restrictions hide a rider from the map; a rider's own
        -- availability is never touched by moderation.
        AND NOT EXISTS (
          SELECT 1 FROM sanctions s
           WHERE s.user_id = u.id AND s.revoked_at IS NULL
             AND (s.ends_at IS NULL OR s.ends_at > ?)
             AND s.kind IN ('discovery_restriction', 'suspension')
        )
        AND (? = 0 OR (
              pref.women_connect_visible = 1
              AND EXISTS (
                SELECT 1 FROM verifications wv
                 WHERE wv.user_id = u.id AND wv.kind = 'womenconnect' AND wv.status = 'verified'
                   AND (wv.expires_at IS NULL OR wv.expires_at > ?)
                   AND NOT EXISTS (
                     SELECT 1 FROM sanctions ws
                      WHERE ws.user_id = u.id AND ws.revoked_at IS NULL
                        AND (ws.ends_at IS NULL OR ws.ends_at > ?)
                        AND ws.kind IN ('womenconnect_suspension', 'suspension')
                   )
              )
        ))`,
    req.user!.id,
    req.user!.id,
    req.user!.id,
    nowIso(),
    womenConnect ? 1 : 0,
    nowIso(),
    nowIso(),
  );

  const origin = { lat, lng };
  const riders = [];

  for (const row of rows) {
    const online = isFresh(row);
    if (onlineOnly && !online) continue;
    if (category !== 'all') {
      const cat = row.vehicle_category;
      const matches =
        category === 'scooter'
          ? ['scooter', 'moped', 'electric_scooter'].includes(cat)
          : ['motorcycle', 'electric_motorcycle'].includes(cat);
      if (!matches) continue;
    }
    if (search) {
      const hay = `${row.full_name} ${row.bike_make} ${row.bike_model} ${row.operating_area ?? ''} ${row.city ?? ''}`.toLowerCase();
      if (!hay.includes(search)) continue;
    }

    // Where (if anywhere) do we publish this rider on the map?
    let position: { lat: number; lng: number } | null = null;
    let approximate = false;
    let distance: number | null = null;

    const hasCoords = online && typeof row.lat === 'number' && typeof row.lng === 'number';
    if (hasCoords) {
      const raw = { lat: row.lat as number, lng: row.lng as number };
      if (row.location_visibility === 'hidden') {
        // no marker at all; distance is only reported as a coarse band
        distance = distanceKm(origin, raw);
      } else {
        position = row.location_visibility === 'precise' ? raw : coarsen(raw, 400);
        approximate = row.location_visibility !== 'precise';
        distance = distanceKm(origin, position);
      }
    }

    if (distance !== null && distance > radiusKm) continue;

    const favourite = !!row.is_favourite;
    const detailsVisible = !!row.show_profile_details;
    const canMessage =
      row.who_can_contact === 'everyone'
        ? true
        : row.who_can_contact === 'nobody'
          ? false
          : row.who_can_contact === 'favourites'
            ? favourite
            : distance !== null && distance <= (row.operating_radius_km || 5);

    riders.push({
      id: row.id,
      fullName: row.full_name,
      avatarUrl: row.avatar_url,
      city: row.city,
      category: row.vehicle_category,
      bikeMake: row.bike_make,
      bikeModel: detailsVisible ? row.bike_model : null,
      operatingArea: row.operating_area,
      bio: detailsVisible ? row.bio : null,
      yearsExperience: detailsVisible ? row.years_experience : null,
      helmetAvailable: detailsVisible ? !!row.helmet_available : false,
      regLast4: detailsVisible && row.show_profile_details && row.reg_visible ? row.reg_last4 : null,
      online,
      position,
      approximate,
      distanceKm: distance === null ? null : roundKm(distance),
      distanceLabel: distance === null ? null : distanceLabel(distance),
      demo: row.source === 'demo',
      favourite,
      canMessage,
      locationHidden: row.location_visibility === 'hidden',
      lastSeenAt: row.updated_at,
      badges: publicBadges(row.id),
    });
  }

  riders.sort((a, b) => (a.distanceKm ?? 99999) - (b.distanceKm ?? 99999));

  return res.json({
    center: origin,
    radiusKm,
    category,
    onlineOnly,
    womenConnect: {
      requested: womenConnect,
      /** True when the WomenConnect filter is on but nothing matched — said plainly. */
      emptyBecauseFilter: womenConnect && riders.length === 0,
      note: womenConnect
        ? 'Showing only riders who chose to be visible in WomenConnect and completed eligibility review.'
        : null,
    },
    generatedAt: new Date().toISOString(),
    counts: {
      total: riders.length,
      online: riders.filter((r) => r.online).length,
      onMap: riders.filter((r) => r.position).length,
      motorcycle: riders.filter((r) => ['motorcycle', 'electric_motorcycle'].includes(r.category)).length,
      scooter: riders.filter((r) => ['scooter', 'moped', 'electric_scooter'].includes(r.category)).length,
    },
    riders,
  });
});

/** Public rider profile for signed-in customers (and the rider themselves). */
discoveryRouter.get(
  '/riders/:id',
  requireAuth('rider', 'customer', 'admin'),
  rateLimit({ bucket: 'rider-profile', max: 120, windowMs: 5 * 60 * 1000, key: (req) => req.user!.id }),
  (req, res) => {
  const viewer = req.user!;
  const row = q.get<any>(
    `SELECT u.id, u.full_name, u.avatar_url, u.city, u.created_at, u.status,
            rp.bike_make, rp.bike_model, rp.vehicle_category, rp.operating_area, rp.bio,
            rp.years_experience, rp.helmet_available, rp.reg_last4, rp.reg_visible,
            pref.location_visibility, pref.show_profile_details, pref.who_can_contact, pref.discoverable,
            p.status AS presence_status, p.updated_at AS last_seen, p.source AS presence_source
       FROM users u
       JOIN rider_profiles rp ON rp.user_id = u.id
       JOIN preferences pref ON pref.user_id = u.id
       LEFT JOIN presence p ON p.user_id = u.id
      WHERE u.id = ? AND u.role = 'rider'`,
    req.params.id,
  );
  if (!row || row.status === 'deleted') {
    return res.status(404).json({ error: 'not_found', message: 'Rider not found.' });
  }
  if (viewer.id !== row.id) {
    const blocked = q.get(
      `SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`,
      viewer.id,
      row.id,
      row.id,
      viewer.id,
    );
    if (blocked) return res.status(404).json({ error: 'not_found', message: 'Rider not found.' });
  }
  const online =
    row.presence_status === 'online' &&
    !!row.last_seen &&
    Date.now() - new Date(row.last_seen).getTime() < env.PRESENCE_MAX_AGE_SECONDS * 1000;
  const isFavourite = !!q.get('SELECT 1 FROM favourites WHERE user_id = ? AND rider_id = ?', viewer.id, row.id);
  const isBlocked = !!q.get('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?', viewer.id, row.id);
  const details = !!row.show_profile_details || viewer.id === row.id;

  return res.json({
    id: row.id,
    fullName: row.full_name,
    avatarUrl: row.avatar_url,
    city: row.city,
    memberSince: row.created_at,
    category: row.vehicle_category,
    bikeMake: row.bike_make,
    bikeModel: row.bike_model,
    operatingArea: row.operating_area,
    bio: row.bio,
    yearsExperience: details ? row.years_experience : null,
    helmetAvailable: details ? !!row.helmet_available : null,
    regLast4: row.reg_visible ? row.reg_last4 : null,
    online,
    approximateLocation: row.location_visibility === 'approximate',
    locationHidden: row.location_visibility === 'hidden',
    demo: row.presence_source === 'demo',
    favourite: isFavourite,
    blocked: isBlocked,
    canMessage: viewer.id === row.id ? false : row.who_can_contact !== 'nobody' || isFavourite,
    lastSeenAt: row.last_seen,
    badges: publicBadges(row.id),
  });
});

/** Customer profile — visible to a rider only when they share a conversation. */
discoveryRouter.get('/customers/:id', requireAuth('rider', 'customer', 'admin'), (req, res) => {
  const viewer = req.user!;
  const row = q.get<any>(
    `SELECT u.id, u.full_name, u.avatar_url, u.city, u.created_at, u.status, cp.home_area, cp.bio
       FROM users u LEFT JOIN customer_profiles cp ON cp.user_id = u.id
      WHERE u.id = ? AND u.role = 'customer'`,
    req.params.id,
  );
  if (!row || row.status === 'deleted') return res.status(404).json({ error: 'not_found' });
  if (viewer.id !== row.id) {
    const sharesConversation = q.get(
      `SELECT 1 FROM conversations WHERE (user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?)`,
      viewer.id,
      row.id,
      row.id,
      viewer.id,
    );
    if (!sharesConversation) {
      return res.status(403).json({
        error: 'forbidden',
        message: 'Customer profiles are only visible to riders they have contacted.',
      });
    }
  }
  res.json({
    id: row.id,
    fullName: row.full_name,
    avatarUrl: row.avatar_url,
    city: row.city,
    homeArea: row.home_area,
    bio: row.bio,
    memberSince: row.created_at,
  });
});
