import { Router } from 'express';
import { z } from 'zod';
import { nowIso, q } from '../db.js';
import { rateLimit, requireAuth } from '../security.js';
import { loadMe, normalizePhone } from './auth.js';
import { env } from '../env.js';

export const profileRouter = Router();

const avatarSchema = z
  .string()
  .max(env.MAX_AVATAR_BYTES)
  .refine((v) => /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(v) || /^https:\/\//.test(v));

const patchSchema = z.object({
  fullName: z.string().trim().min(2).max(80).optional(),
  city: z.string().trim().max(80).optional(),
  phone: z.string().trim().max(20).optional(),
  avatarUrl: avatarSchema.nullable().optional(),
  rider: z
    .object({
      bikeMake: z.string().trim().min(1).max(60).optional(),
      bikeModel: z.string().trim().min(1).max(60).optional(),
      vehicleCategory: z
        .enum(['motorcycle', 'scooter', 'moped', 'electric_scooter', 'electric_motorcycle'])
        .optional(),
      regNumber: z.string().trim().max(20).optional(),
      regVisible: z.boolean().optional(),
      operatingArea: z.string().trim().max(120).optional(),
      bio: z.string().trim().max(400).optional(),
      yearsExperience: z.number().int().min(0).max(70).optional(),
      helmetAvailable: z.boolean().optional(),
    })
    .optional(),
  customer: z
    .object({
      homeArea: z.string().trim().max(120).optional(),
      bio: z.string().trim().max(400).optional(),
    })
    .optional(),
});

profileRouter.patch('/profile', requireAuth('rider', 'customer'), rateLimit({ bucket: 'profile', max: 40, windowMs: 10 * 60 * 1000 }), (req, res) => {
  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_failed',
      message: 'Please check the highlighted fields.',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  const p = parsed.data;
  const userId = req.user!.id;
  const ts = nowIso();

  if (p.phone !== undefined && p.phone !== '') {
    const phone = normalizePhone(p.phone);
    if (phone.length < 6) return res.status(400).json({ error: 'validation_failed', message: 'Enter a valid mobile number.' });
    const clash = q.get<any>('SELECT id FROM users WHERE phone = ? AND id != ?', phone, userId);
    if (clash) return res.status(409).json({ error: 'phone_taken', message: 'That mobile number is already registered.' });
    q.run('UPDATE users SET phone = ? WHERE id = ?', phone, userId);
  }
  if (p.fullName !== undefined) q.run('UPDATE users SET full_name = ? WHERE id = ?', p.fullName, userId);
  if (p.city !== undefined) q.run('UPDATE users SET city = ? WHERE id = ?', p.city || null, userId);
  if (p.avatarUrl !== undefined) q.run('UPDATE users SET avatar_url = ? WHERE id = ?', p.avatarUrl, userId);
  q.run('UPDATE users SET updated_at = ? WHERE id = ?', ts, userId);

  if (p.rider && req.user!.role === 'rider') {
    const existing = q.get<any>('SELECT * FROM rider_profiles WHERE user_id = ?', userId);
    if (!existing) return res.status(400).json({ error: 'no_rider_profile' });
    const reg = p.rider.regNumber !== undefined
      ? (p.rider.regNumber ? p.rider.regNumber.replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase() : null)
      : existing.reg_last4;
    q.run(
      `UPDATE rider_profiles SET
         bike_make = COALESCE(?, bike_make),
         bike_model = COALESCE(?, bike_model),
         vehicle_category = COALESCE(?, vehicle_category),
         reg_last4 = ?,
         reg_visible = COALESCE(?, reg_visible),
         operating_area = COALESCE(?, operating_area),
         bio = COALESCE(?, bio),
         years_experience = COALESCE(?, years_experience),
         helmet_available = COALESCE(?, helmet_available),
         updated_at = ?
       WHERE user_id = ?`,
      p.rider.bikeMake ?? null,
      p.rider.bikeModel ?? null,
      p.rider.vehicleCategory ?? null,
      reg,
      p.rider.regVisible === undefined ? null : p.rider.regVisible ? 1 : 0,
      p.rider.operatingArea ?? null,
      p.rider.bio ?? null,
      p.rider.yearsExperience ?? null,
      p.rider.helmetAvailable === undefined ? null : p.rider.helmetAvailable ? 1 : 0,
      ts,
      userId,
    );
  }

  if (p.customer && req.user!.role === 'customer') {
    q.run(
      `UPDATE customer_profiles SET
         home_area = COALESCE(?, home_area),
         bio = COALESCE(?, bio),
         updated_at = ?
       WHERE user_id = ?`,
      p.customer.homeArea ?? null,
      p.customer.bio ?? null,
      ts,
      userId,
    );
  }

  res.json(loadMe(userId));
});

export const preferencesRouter = Router();

const prefsSchema = z.object({
  whoCanContact: z.enum(['everyone', 'nearby_only', 'favourites', 'nobody']).optional(),
  operatingRadiusKm: z.number().min(0.5).max(25).optional(),
  showProfileDetails: z.boolean().optional(),
  discoverable: z.boolean().optional(),
  locationVisibility: z.enum(['precise', 'approximate', 'hidden']).optional(),
  preferredCategory: z.enum(['all', 'motorcycle', 'scooter']).optional(),
  maxDistanceKm: z.number().min(0.5).max(25).optional(),
  onlineOnly: z.boolean().optional(),
  notifMessages: z.boolean().optional(),
  notifNearby: z.boolean().optional(),
  notifEmail: z.boolean().optional(),
  theme: z.enum(['system', 'light', 'dark']).optional(),
  /* safety & verification */
  womenConnectEnabled: z.boolean().optional(),
  womenConnectVisible: z.boolean().optional(),
  messageRequests: z.boolean().optional(),
  sosShareLocation: z.boolean().optional(),
  sosShareMinutes: z.number().int().min(5).max(1440).optional(),
  notifSafety: z.boolean().optional(),
  locationPrecisionKm: z.number().min(0.2).max(5).optional(),
});

preferencesRouter.patch('/preferences', requireAuth('rider', 'customer'), rateLimit({ bucket: 'prefs', max: 60, windowMs: 10 * 60 * 1000 }), (req, res) => {
  const parsed = prefsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'validation_failed',
      message: 'One or more preferences are invalid.',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  const p = parsed.data;
  const userId = req.user!.id;
  const map: Record<string, string> = {
    whoCanContact: 'who_can_contact',
    operatingRadiusKm: 'operating_radius_km',
    showProfileDetails: 'show_profile_details',
    discoverable: 'discoverable',
    locationVisibility: 'location_visibility',
    preferredCategory: 'preferred_category',
    maxDistanceKm: 'max_distance_km',
    onlineOnly: 'online_only',
    notifMessages: 'notif_messages',
    notifNearby: 'notif_nearby',
    notifEmail: 'notif_email',
    theme: 'theme',
    womenConnectEnabled: 'women_connect_enabled',
    womenConnectVisible: 'women_connect_visible',
    messageRequests: 'message_requests',
    sosShareLocation: 'sos_share_location',
    sosShareMinutes: 'sos_share_minutes',
    notifSafety: 'notif_safety',
    locationPrecisionKm: 'location_precision_km',
  };
  const sets: string[] = [];
  const values: any[] = [];
  for (const [k, col] of Object.entries(map)) {
    const v = (p as any)[k];
    if (v === undefined) continue;
    sets.push(`${col} = ?`);
    values.push(typeof v === 'boolean' ? (v ? 1 : 0) : v);
  }
  if (p.womenConnectVisible === true) {
    const eligible = q.get<any>(
      "SELECT status FROM verifications WHERE user_id = ? AND kind = 'womenconnect'",
      userId,
    );
    if (eligible?.status !== 'verified') {
      return res.status(403).json({
        error: 'womenconnect_not_eligible',
        message: 'WomenConnect visibility needs completed eligibility review (Verification → WomenConnect). You can turn it on the moment that is approved.',
      });
    }
  }
  if (!sets.length) return res.status(400).json({ error: 'nothing_to_update' });
  sets.push('updated_at = ?');
  values.push(nowIso(), userId);
  q.run(`UPDATE preferences SET ${sets.join(', ')} WHERE user_id = ?`, ...values);
  res.json({ preferences: loadMe(userId)!.preferences });
});
