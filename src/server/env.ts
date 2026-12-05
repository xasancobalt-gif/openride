/**
 * Environment loading + typed configuration.
 * No secrets are ever hard-coded: everything sensitive comes from the environment.
 */
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = process.env.OPENRIDE_ROOT || process.cwd();

/** Minimal .env loader (keeps the dependency tree small and auditable). */
function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const rawLine of fs.readFileSync(file, 'utf8').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}
loadDotEnv();

const bool = (v: string | undefined, fallback = false) =>
  v === undefined ? fallback : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: num(process.env.PORT, 8787),
  HOST: process.env.HOST || '0.0.0.0',
  DB_PATH: process.env.DB_PATH || path.join(ROOT, 'data', 'openride.db'),
  SESSION_TTL_DAYS: num(process.env.SESSION_TTL_DAYS, 30),
  /** Presence rows older than this are treated as stale and hidden from discovery. */
  PRESENCE_TTL_SECONDS: num(process.env.PRESENCE_TTL_SECONDS, 90),
  /** Absolute ceiling: never trust a presence row older than this, even if not expired. */
  PRESENCE_MAX_AGE_SECONDS: num(process.env.PRESENCE_MAX_AGE_SECONDS, 300),
  TRUST_PROXY: bool(process.env.TRUST_PROXY, true),
  COOKIE_SECURE: bool(process.env.COOKIE_SECURE, process.env.NODE_ENV === 'production'),
  DEMO_MODE: bool(process.env.DEMO_MODE, true),
  RATE_LIMIT_DISABLED: bool(process.env.RATE_LIMIT_DISABLED, false),
  MAX_AVATAR_BYTES: num(process.env.MAX_AVATAR_BYTES, 300_000),
  /** Emit `Secure` cookies only when the request itself is https. */
  PUBLIC_URL: process.env.PUBLIC_URL || '',
  /**
   * CSP frame-ancestors value. Defaults to 'self' (clickjacking protection).
   * Set FRAME_ANCESTORS="*" only for demos that must be embedded elsewhere.
   */
  FRAME_ANCESTORS: process.env.FRAME_ANCESTORS || "'self'",

  /* ------------------------- safety integrations ------------------------- */
  /**
   * Outbound delivery gateway. OpenRide ships no SMS/email provider: an operator
   * points this at their own gateway (MSG91, Twilio, SES, Postmark, a queue…).
   * The gateway receives `POST` JSON and must return 2xx. Without it, emergency
   * notifications are recorded with status `not_configured` and the UI says so.
   */
  SAFETY_WEBHOOK_URL: process.env.SAFETY_WEBHOOK_URL || '',
  /** Shared secret used to HMAC-sign the webhook body (header X-OpenRide-Signature). */
  SAFETY_WEBHOOK_SECRET: process.env.SAFETY_WEBHOOK_SECRET || '',
  /** Human-readable name shown in the UI for the configured gateway. */
  SAFETY_WEBHOOK_NAME: process.env.SAFETY_WEBHOOK_NAME || 'Configured gateway',
  /** Verification provider adapter: `manual` (default, human moderator review) or `webhook`. */
  VERIFICATION_PROVIDER: process.env.VERIFICATION_PROVIDER || 'manual',
  VERIFICATION_WEBHOOK_URL: process.env.VERIFICATION_WEBHOOK_URL || '',
  /** Identity/eligibility verification validity before re-verification is required. */
  IDENTITY_VALID_MONTHS: num(process.env.IDENTITY_VALID_MONTHS, 24),
  /** Emergency number surfaced in the safety UI. */
  EMERGENCY_NUMBER: process.env.EMERGENCY_NUMBER || '112',
};

export const isProd = env.NODE_ENV === 'production';
