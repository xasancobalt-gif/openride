/**
 * Security primitives: password hashing, opaque sessions, CSRF hardening,
 * rate limiting and role-based authorisation middleware.
 */
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { env, isProd } from './env.js';
import { nowIso, isoPlusSeconds, q } from './db.js';
import type { Role, SessionUser } from './types.js';

/* ------------------------------------------------------------------ */
/* Passwords — scrypt (memory-hard, in the Node standard library)      */
/* ------------------------------------------------------------------ */

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password.normalize('NFKC'), salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, N, r, p, saltB64, hashB64] = stored.split('$');
    if (scheme !== 'scrypt') return false;
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(hashB64, 'base64');
    const actual = crypto.scryptSync(password.normalize('NFKC'), salt, expected.length, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
      maxmem: 64 * 1024 * 1024,
    });
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/** Constant-ish work for unknown accounts: prevents user enumeration by timing. */
const DUMMY_HASH = hashPassword(crypto.randomBytes(24).toString('hex'));
export function burnPasswordCheck(password: string): void {
  verifyPassword(password, DUMMY_HASH);
}

export function passwordProblems(password: string): string[] {
  const problems: string[] = [];
  if (password.length < 10) problems.push('Use at least 10 characters.');
  if (!/[a-zA-Z]/.test(password)) problems.push('Include at least one letter.');
  if (!/[0-9]/.test(password)) problems.push('Include at least one number.');
  if (/^(password|123456|qwerty|letmein)/i.test(password)) problems.push('That password is too common.');
  return problems;
}

/* ------------------------------------------------------------------ */
/* Sessions — opaque random tokens, only a SHA-256 digest is stored    */
/* ------------------------------------------------------------------ */

export const SESSION_COOKIE = 'openride_session';

export function tokenDigest(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string, req: Request): string {
  const token = crypto.randomBytes(32).toString('base64url');
  q.run(
    `INSERT INTO sessions (id, user_id, created_at, expires_at, last_used_at, ua, ip_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    tokenDigest(token),
    userId,
    nowIso(),
    isoPlusSeconds(env.SESSION_TTL_DAYS * 86400),
    nowIso(),
    String(req.headers['user-agent'] || '').slice(0, 200),
    ipHash(req),
  );
  return token;
}

export function destroySession(token: string | undefined) {
  if (!token) return;
  q.run('DELETE FROM sessions WHERE id = ?', tokenDigest(token));
}

export function destroyAllSessions(userId: string) {
  q.run('DELETE FROM sessions WHERE user_id = ?', userId);
}

export function ipHash(req: Request): string {
  const ip = req.ip || 'unknown';
  return crypto.createHash('sha256').update(`${ip}:openride`).digest('hex').slice(0, 32);
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export function setSessionCookie(req: Request, res: Response, token: string) {
  const secure = env.COOKIE_SECURE || req.protocol === 'https';
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: env.SESSION_TTL_DAYS * 86400 * 1000,
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

/* ------------------------------------------------------------------ */
/* Rate limiting (in-memory sliding window; swap for Redis at scale)   */
/* ------------------------------------------------------------------ */

const buckets = new Map<string, number[]>();

export function rateLimit(opts: { bucket: string; max: number; windowMs: number; key?: (req: Request) => string }) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (env.RATE_LIMIT_DISABLED) return next();
    const id = opts.key ? opts.key(req) : req.ip || 'anon';
    const key = `${opts.bucket}:${id}`;
    const now = Date.now();
    const hits = (buckets.get(key) || []).filter((t) => now - t < opts.windowMs);
    if (hits.length >= opts.max) {
      const retryAfter = Math.ceil((opts.windowMs - (now - hits[0])) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfter)));
      return res.status(429).json({
        error: 'rate_limited',
        message: 'Too many requests. Please slow down and try again shortly.',
        retryAfterSeconds: Math.max(1, retryAfter),
      });
    }
    hits.push(now);
    buckets.set(key, hits);
    next();
  };
}

setInterval(() => {
  const now = Date.now();
  for (const [key, hits] of buckets) {
    const alive = hits.filter((t) => now - t < 60 * 60 * 1000);
    if (alive.length === 0) buckets.delete(key);
    else buckets.set(key, alive);
  }
}, 10 * 60 * 1000).unref();

/* ------------------------------------------------------------------ */
/* Auth / RBAC middleware                                             */
/* ------------------------------------------------------------------ */

const SESSION_SELECT = `
  SELECT u.id, u.role, u.full_name, u.email, u.phone, u.avatar_url, u.city, u.status,
         s.id AS session_id, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
   WHERE s.id = ?`;

/**
 * Session token resolution.
 *
 * The HTTP-only cookie is the primary transport. Sandboxed/embedded contexts and
 * some privacy modes block cookies and storage entirely; for those, the client may
 * opt into an in-memory bearer token (never persisted to storage) by sending
 * `X-OpenRide-Session: bearer` at sign-in and `Authorization: Bearer <token>` after.
 */
export function bearerFrom(req: Request): string | undefined {
  const header = String(req.headers.authorization || '');
  if (!header.toLowerCase().startsWith('bearer ')) return undefined;
  const token = header.slice(7).trim();
  return token || undefined;
}

export function attachUser(req: Request, _res: Response, next: NextFunction) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE] || bearerFrom(req);
  if (!token) return next();
  const row = q.get<any>(SESSION_SELECT, tokenDigest(token));
  if (!row) return next();
  if (new Date(row.expires_at).getTime() < Date.now()) {
    q.run('DELETE FROM sessions WHERE id = ?', tokenDigest(token));
    return next();
  }
  if (row.status === 'deleted') return next();
  req.user = {
    id: row.id,
    role: row.role,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    avatarUrl: row.avatar_url,
    city: row.city,
    status: row.status,
  } satisfies SessionUser;
  req.sessionId = row.session_id;
  return next();
}

export function requireAuth(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'unauthenticated', message: 'Sign in to continue.' });
    }
    if (req.user.status === 'suspended') {
      return res.status(403).json({
        error: 'account_suspended',
        message: 'This account is suspended. Contact the moderation team.',
      });
    }
    if (roles.length && !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'forbidden', message: 'Your role cannot access this.' });
    }
    // touch session
    q.run('UPDATE sessions SET last_used_at = ? WHERE id = ?', nowIso(), req.sessionId);
    q.run('UPDATE users SET last_seen_at = ? WHERE id = ?', nowIso(), req.user.id);
    return next();
  };
}

/**
 * CSRF defence for state-changing requests:
 *  - cookie is SameSite=Lax and HttpOnly
 *  - JSON-only bodies (no cross-site <form> can produce application/json)
 *  - Origin, when present, must match the host we are serving
 */
export function csrfGuard(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      const host = req.headers.host || '';
      const allowed = [host, env.PUBLIC_URL ? new URL(env.PUBLIC_URL).host : ''].filter(Boolean);
      if (!allowed.includes(originHost)) {
        return res.status(403).json({ error: 'bad_origin', message: 'Cross-origin request blocked.' });
      }
    } catch {
      return res.status(403).json({ error: 'bad_origin', message: 'Invalid Origin header.' });
    }
  }
  const ct = String(req.headers['content-type'] || '');
  const hasBody = Number(req.headers['content-length'] || 0) > 0 || !!req.headers['transfer-encoding'];
  if (req.method !== 'DELETE' && hasBody && !ct.includes('application/json')) {
    return res.status(415).json({ error: 'unsupported_media_type', message: 'Send JSON.' });
  }
  return next();
}

/** Baseline hardening headers (no dependency required). */
export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // X-Frame-Options is the legacy control; CSP frame-ancestors is authoritative
  // and configurable so an operator can embed a demo build if they choose to.
  if (env.FRAME_ANCESTORS === "'self'") res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  if (isProd) {
    // img-src allows the optional OSM raster layer; everything else is same-origin.
    res.setHeader(
      'Content-Security-Policy',
      `frame-ancestors ${env.FRAME_ANCESTORS}; default-src 'self'; ` +
        `img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org; ` +
        `style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; ` +
        `font-src 'self' data:; base-uri 'self'; form-action 'self'; object-src 'none'`,
    );
  }
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  return next();
}
