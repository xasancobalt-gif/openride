import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db, nowIso, q } from '../db.js';
import { env } from '../env.js';
import {
  SESSION_COOKIE,
  bearerFrom,
  burnPasswordCheck,
  clearSessionCookie,
  createSession,
  destroySession,
  hashPassword,
  parseCookies,
  passwordProblems,
  rateLimit,
  requireAuth,
  setSessionCookie,
  verifyPassword,
} from '../security.js';
import { verificationSummary } from '../safety/verification.js';
import type { SessionUser } from '../types.js';

export const authRouter = Router();

const VEHICLE_CATEGORIES = [
  'motorcycle',
  'scooter',
  'moped',
  'electric_scooter',
  'electric_motorcycle',
] as const;

export const normalizeEmail = (value: string) => value.trim().toLowerCase();
export const normalizePhone = (value: string) => {
  const digits = value.replace(/[^\d]/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
};

const optionalString = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

const avatarSchema = z
  .string()
  .max(env.MAX_AVATAR_BYTES)
  .refine((v) => /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(v) || /^https:\/\//.test(v), {
    message: 'Avatar must be an image data URL or an https URL',
  })
  .optional();

const signupSchema = z
  .object({
    role: z.enum(['rider', 'customer']),
    fullName: z.string().trim().min(2).max(80),
    email: z.string().trim().email().max(160).optional().or(z.literal('')),
    phone: z.string().trim().min(6).max(20).optional().or(z.literal('')),
    password: z.string().min(1).max(200),
    avatarUrl: avatarSchema,
    city: optionalString(80),
    rider: z
      .object({
        bikeMake: z.string().trim().min(1).max(60),
        bikeModel: z.string().trim().min(1).max(60),
        vehicleCategory: z.enum(VEHICLE_CATEGORIES),
        regNumber: optionalString(20),
        operatingArea: optionalString(120),
        bio: optionalString(400),
        yearsExperience: z.number().int().min(0).max(70).optional(),
        helmetAvailable: z.boolean().optional(),
      })
      .optional(),
    customer: z
      .object({
        homeArea: optionalString(120),
        bio: optionalString(400),
      })
      .optional(),
  })
  .superRefine((val, ctx) => {
    if (!val.email && !val.phone) {
      ctx.addIssue({ code: 'custom', path: ['email'], message: 'Provide an email or a mobile number.' });
    }
    if (val.email === '') delete (val as any).email;
    if (val.phone === '') delete (val as any).phone;
    if (val.role === 'rider' && !val.rider) {
      ctx.addIssue({ code: 'custom', path: ['rider'], message: 'Vehicle details are required for riders.' });
    }
    const problems = passwordProblems(val.password);
    if (problems.length) {
      ctx.addIssue({ code: 'custom', path: ['password'], message: problems.join(' ') });
    }
  });

function publicUser(row: any): SessionUser {
  return {
    id: row.id,
    role: row.role,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    avatarUrl: row.avatar_url,
    city: row.city,
    status: row.status,
  };
}

export function loadMe(userId: string) {
  const user = q.get<any>('SELECT * FROM users WHERE id = ? AND status != ?', userId, 'deleted');
  if (!user) return null;
  const rider = q.get<any>('SELECT * FROM rider_profiles WHERE user_id = ?', userId);
  const customer = q.get<any>('SELECT * FROM customer_profiles WHERE user_id = ?', userId);
  const prefs = q.get<any>('SELECT * FROM preferences WHERE user_id = ?', userId);
  const presence = q.get<any>('SELECT * FROM presence WHERE user_id = ?', userId);
  return {
    user: publicUser(user),
    riderProfile: rider
      ? {
          bikeMake: rider.bike_make,
          bikeModel: rider.bike_model,
          vehicleCategory: rider.vehicle_category,
          regLast4: rider.reg_last4,
          regVisible: !!rider.reg_visible,
          operatingArea: rider.operating_area,
          bio: rider.bio,
          yearsExperience: rider.years_experience,
          helmetAvailable: !!rider.helmet_available,
        }
      : null,
    customerProfile: customer
      ? { homeArea: customer.home_area, bio: customer.bio }
      : null,
    preferences: prefs ? serializePreferences(prefs) : null,
    verification: verificationSummary(userId),
    safety: {
      activeSosId:
        q.get<any>("SELECT id FROM sos_events WHERE user_id = ? AND status = 'active' LIMIT 1", userId)?.id ?? null,
      contacts: q.get<any>('SELECT COUNT(*) AS n FROM trusted_contacts WHERE user_id = ? AND active = 1', userId)!.n,
      activeSanctions: q.all<any>(
        'SELECT id, kind, ends_at FROM sanctions WHERE user_id = ? AND revoked_at IS NULL AND (ends_at IS NULL OR ends_at > ?)',
        userId,
        nowIso(),
      ).length,
      messageRestricted: !!q.get<any>(
        "SELECT 1 FROM sanctions WHERE user_id = ? AND revoked_at IS NULL AND (ends_at IS NULL OR ends_at > ?) AND kind = 'message_restriction'",
        userId,
        nowIso(),
      ),
    },
    presence: presence
      ? {
          status: presence.status,
          lat: presence.lat,
          lng: presence.lng,
          accuracyM: presence.accuracy_m,
          source: presence.source,
          updatedAt: presence.updated_at,
          expiresAt: presence.expires_at,
        }
      : { status: 'offline' as const },
  };
}

export function serializePreferences(p: any) {
  return {
    whoCanContact: p.who_can_contact,
    operatingRadiusKm: p.operating_radius_km,
    showProfileDetails: !!p.show_profile_details,
    discoverable: !!p.discoverable,
    locationVisibility: p.location_visibility,
    preferredCategory: p.preferred_category,
    maxDistanceKm: p.max_distance_km,
    onlineOnly: !!p.online_only,
    notifMessages: !!p.notif_messages,
    notifNearby: !!p.notif_nearby,
    notifEmail: !!p.notif_email,
    theme: p.theme,
    womenConnectEnabled: !!p.women_connect_enabled,
    womenConnectVisible: !!p.women_connect_visible,
    messageRequests: !!p.message_requests,
    sosShareLocation: !!p.sos_share_location,
    sosShareMinutes: p.sos_share_minutes,
    notifSafety: !!p.notif_safety,
    locationPrecisionKm: p.location_precision_km,
  };
}

authRouter.post(
  '/signup',
  rateLimit({ bucket: 'signup', max: 20, windowMs: 60 * 60 * 1000 }),
  (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_failed',
        message: 'Please check the highlighted fields.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const data = parsed.data;
    const email = data.email ? normalizeEmail(data.email) : null;
    const phone = data.phone ? normalizePhone(data.phone) : null;

    if (email && q.get('SELECT 1 FROM users WHERE email = ?', email)) {
      return res.status(409).json({ error: 'email_taken', message: 'That email is already registered.' });
    }
    if (phone && q.get('SELECT 1 FROM users WHERE phone = ?', phone)) {
      return res.status(409).json({ error: 'phone_taken', message: 'That mobile number is already registered.' });
    }

    const id = crypto.randomUUID();
    const ts = nowIso();
    const passwordHash = hashPassword(data.password);
    const regLast4 = data.rider?.regNumber
      ? data.rider.regNumber.replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase()
      : null;

    const create = db.transaction(() => {
      q.run(
        `INSERT INTO users (id, role, full_name, email, phone, password_hash, avatar_url, city, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
        id,
        data.role,
        data.fullName,
        email,
        phone,
        passwordHash,
        data.avatarUrl || null,
        data.city || (data.rider?.operatingArea ?? data.customer?.homeArea ?? null),
        ts,
        ts,
      );
      if (data.role === 'rider' && data.rider) {
        q.run(
          `INSERT INTO rider_profiles
             (user_id, bike_make, bike_model, vehicle_category, reg_last4, reg_visible,
              operating_area, bio, years_experience, helmet_available, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
          id,
          data.rider.bikeMake,
          data.rider.bikeModel,
          data.rider.vehicleCategory,
          regLast4,
          data.rider.operatingArea || data.city || null,
          data.rider.bio || null,
          data.rider.yearsExperience ?? null,
          data.rider.helmetAvailable ? 1 : 0,
          ts,
          ts,
        );
      }
      if (data.role === 'customer') {
        q.run(
          `INSERT INTO customer_profiles (user_id, home_area, bio, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
          id,
          data.customer?.homeArea || data.city || null,
          data.customer?.bio || null,
          ts,
          ts,
        );
      }
      q.run(
        `INSERT INTO preferences (user_id, updated_at,
            who_can_contact, operating_radius_km, show_profile_details, discoverable, location_visibility,
            preferred_category, max_distance_km, online_only, notif_messages, notif_nearby, notif_email, theme)
         VALUES (?, ?, 'everyone', 5, 1, 1, 'approximate', 'all', 5, 1, 1, 1, 0, 'system')`,
        id,
        ts,
      );
      q.run(
        `INSERT INTO presence (user_id, status, source, updated_at) VALUES (?, 'offline', 'gps', ?)`,
        id,
        ts,
      );
    });
    create();

    const token = createSession(id, req);
    setSessionCookie(req, res, token);
    const me = loadMe(id)!;
    // Opt-in: a client with no cookie support asks for the token in the body.
    const wantsBearer = String(req.headers['x-openride-session'] || '') === 'bearer';
    return res.status(201).json(wantsBearer ? { ...me, sessionToken: token } : me);
  },
);

const loginSchema = z.object({
  identifier: z.string().trim().min(3).max(160),
  password: z.string().min(1).max(200),
});

authRouter.post(
  '/login',
  rateLimit({
    bucket: 'login',
    max: 12,
    windowMs: 15 * 60 * 1000,
    key: (req) => `${req.ip}:${String(req.body?.identifier || '').slice(0, 60).toLowerCase()}`,
  }),
  (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'validation_failed', message: 'Enter your details.' });
    }
    const { identifier, password } = parsed.data;
    const email = normalizeEmail(identifier);
    const phone = normalizePhone(identifier);
    const user = q.get<any>(
      'SELECT * FROM users WHERE email = ? OR (phone IS NOT NULL AND phone = ?) LIMIT 1',
      email,
      phone,
    );
    if (!user) {
      burnPasswordCheck(password);
      return res.status(401).json({ error: 'invalid_credentials', message: 'Email/mobile or password is incorrect.' });
    }
    if (!verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'invalid_credentials', message: 'Email/mobile or password is incorrect.' });
    }
    if (user.status === 'deleted') {
      return res.status(403).json({ error: 'account_deleted', message: 'This account no longer exists.' });
    }
    if (user.status === 'suspended') {
      const until = user.suspended_until ? new Date(user.suspended_until) : null;
      if (!until || until.getTime() > Date.now()) {
        return res.status(403).json({
          error: 'account_suspended',
          message: user.suspended_reason || 'This account is suspended by moderation.',
        });
      }
      q.run('UPDATE users SET status = ?, suspended_reason = NULL, suspended_until = NULL WHERE id = ?', 'active', user.id);
    }
    const token = createSession(user.id, req);
    setSessionCookie(req, res, token);
    q.run('UPDATE users SET last_seen_at = ? WHERE id = ?', nowIso(), user.id);
    const payload = loadMe(user.id)!;
    const wantsBearer = String(req.headers['x-openride-session'] || '') === 'bearer';
    return res.json(wantsBearer ? { ...payload, sessionToken: token } : payload);
  },
);

authRouter.post('/logout', (req, res) => {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE] || bearerFrom(req);
  destroySession(token);
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth(), (req, res) => {
  const me = loadMe(req.user!.id);
  if (!me) return res.status(401).json({ error: 'unauthenticated' });
  res.json(me);
});
