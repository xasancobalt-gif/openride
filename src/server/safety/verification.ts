/**
 * Verification levels and the WomenConnect eligibility gate.
 *
 *   Level 1  contact verified  — email or phone code confirmed
 *   Level 2  identity verified — manual moderator review by default, or a
 *                                configured identity provider through a webhook
 *   Level 3  eligibility       — WomenConnect participation, reviewed by a human
 *
 * Hard rules encoded here:
 *   * No document is ever stored. We keep a masked suffix (last 4 characters), an
 *     opaque provider reference and the reviewer's note.
 *   * Nothing infers gender from a name, photo or appearance. Eligibility is an
 *     explicit, private, human-reviewed declaration with an appeal path.
 *   * A verification badge never means "safe". The UI copy and the API payload
 *     both say exactly what was and was not checked.
 */
import crypto from 'node:crypto';
import { env } from '../env.js';
import { nowIso, q } from '../db.js';
import { maskDestination } from './delivery.js';

export type VerificationKind = 'email' | 'phone' | 'identity' | 'womenconnect';
export type VerificationStatus = 'unverified' | 'pending' | 'verified' | 'rejected' | 'expired' | 'revoked';

export interface VerificationRow {
  id: string;
  user_id: string;
  kind: VerificationKind;
  status: VerificationStatus;
  method: string | null;
  provider: string | null;
  provider_ref: string | null;
  masked_ref: string | null;
  submitted_at: string | null;
  verified_at: string | null;
  expires_at: string | null;
  reviewer_id: string | null;
  review_note: string | null;
  attempts: number;
  created_at: string;
  updated_at: string;
}

export function getVerification(userId: string, kind: VerificationKind): VerificationRow | undefined {
  return q.get<VerificationRow>('SELECT * FROM verifications WHERE user_id = ? AND kind = ?', userId, kind);
}

function upsert(userId: string, kind: VerificationKind, patch: Partial<VerificationRow>) {
  const ts = nowIso();
  const existing = getVerification(userId, kind);
  if (!existing) {
    const id = crypto.randomUUID();
    q.run(
      `INSERT INTO verifications (id, user_id, kind, status, method, provider, provider_ref, masked_ref,
                                  submitted_at, verified_at, expires_at, reviewer_id, review_note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      userId,
      kind,
      patch.status ?? 'unverified',
      patch.method ?? null,
      patch.provider ?? null,
      patch.provider_ref ?? null,
      patch.masked_ref ?? null,
      patch.submitted_at ?? null,
      patch.verified_at ?? null,
      patch.expires_at ?? null,
      patch.reviewer_id ?? null,
      patch.review_note ?? null,
      ts,
      ts,
    );
    return getVerification(userId, kind)!;
  }
  const cols: string[] = [];
  const values: any[] = [];
  for (const key of [
    'status',
    'method',
    'provider',
    'provider_ref',
    'masked_ref',
    'submitted_at',
    'verified_at',
    'expires_at',
    'reviewer_id',
    'review_note',
  ] as const) {
    if (patch[key] !== undefined) {
      cols.push(`${key} = ?`);
      values.push(patch[key]);
    }
  }
  if (cols.length) {
    cols.push('updated_at = ?');
    values.push(ts, userId, kind);
    q.run(`UPDATE verifications SET ${cols.join(', ')} WHERE user_id = ? AND kind = ?`, ...values);
  }
  return getVerification(userId, kind)!;
}

export function logVerificationEvent(verificationId: string, status: string, actorId: string | null, actorRole: string | null, note?: string) {
  q.run(
    `INSERT INTO verification_events (id, verification_id, status, actor_id, actor_role, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    crypto.randomUUID(),
    verificationId,
    status,
    actorId,
    actorRole,
    note ?? null,
    nowIso(),
  );
}

/* ------------------------------------------------------------------ */
/* Contact codes (Level 1)                                             */
/* ------------------------------------------------------------------ */

const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function hashCode(userId: string, kind: string, code: string) {
  return crypto.createHash('sha256').update(`${userId}:${kind}:${code}:openridge`).digest('hex');
}

export function issueContactCode(userId: string, kind: 'email' | 'phone') {
  const user = q.get<any>('SELECT email, phone FROM users WHERE id = ?', userId)!;
  const destination = kind === 'email' ? user.email : user.phone;
  if (!destination) {
    return { ok: false as const, error: 'missing_destination' };
  }
  // Only the newest code is valid.
  q.run('DELETE FROM verification_codes WHERE user_id = ? AND kind = ? AND consumed_at IS NULL', userId, kind);
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();
  q.run(
    `INSERT INTO verification_codes (id, user_id, kind, channel, destination, code_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    userId,
    kind,
    kind === 'email' ? 'email' : 'sms',
    maskDestination(destination) || '',
    hashCode(userId, kind, code),
    expiresAt,
    nowIso(),
  );
  return { ok: true as const, id, code, destination: maskDestination(destination), expiresAt, userId, kind };
}

export function confirmContactCode(userId: string, kind: 'email' | 'phone', code: string) {
  const row = q.get<any>(
    `SELECT * FROM verification_codes WHERE user_id = ? AND kind = ? AND consumed_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    userId,
    kind,
  );
  if (!row) return { ok: false as const, error: 'no_code' };
  if (new Date(row.expires_at).getTime() < Date.now()) return { ok: false as const, error: 'expired' };
  if (row.attempts >= MAX_ATTEMPTS) return { ok: false as const, error: 'too_many_attempts' };
  if (row.code_hash !== hashCode(userId, kind, code.trim())) {
    q.run('UPDATE verification_codes SET attempts = attempts + 1 WHERE id = ?', row.id);
    return { ok: false as const, error: 'invalid' };
  }
  q.run('UPDATE verification_codes SET consumed_at = ? WHERE id = ?', nowIso(), row.id);
  const v = upsert(userId, kind, {
    status: 'verified',
    method: kind === 'email' ? 'email_code' : 'sms_code',
    provider: 'local',
    verified_at: nowIso(),
    review_note: null,
  });
  logVerificationEvent(v.id, 'verified', userId, 'owner', 'Contact code confirmed.');
  return { ok: true as const, verification: v };
}

/* ------------------------------------------------------------------ */
/* Identity & eligibility (Levels 2 and 3)                             */
/* ------------------------------------------------------------------ */

/**
 * Provider adapter. `manual` (default) parks the request for a human moderator.
 * `webhook` forwards to `VERIFICATION_WEBHOOK_URL` (e.g. a KYC provider) and
 * stores only its reference. Both paths end in an explicit reviewed state.
 */
async function providerSubmit(userId: string, kind: VerificationKind, payload: Record<string, unknown>) {
  if (env.VERIFICATION_PROVIDER !== 'webhook' || !env.VERIFICATION_WEBHOOK_URL) {
    return { provider: 'manual', providerRef: null as string | null, autoStatus: null as VerificationStatus | null, error: null as string | null };
  }
  try {
    const res = await fetch(env.VERIFICATION_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'OpenRide-Verification/1.0' },
      body: JSON.stringify({ userId, kind, ...payload, requestedAt: nowIso() }),
    });
    if (!res.ok) return { provider: 'webhook', providerRef: null, autoStatus: null, error: `provider returned ${res.status}` };
    const data: any = await res.json().catch(() => ({}));
    const ref = typeof data?.reference === 'string' ? data.reference.slice(0, 120) : null;
    const decision = data?.decision === 'verified' ? 'verified' : data?.decision === 'rejected' ? 'rejected' : null;
    return { provider: 'webhook', providerRef: ref, autoStatus: decision, error: null };
  } catch {
    return { provider: 'webhook', providerRef: null, autoStatus: null, error: 'provider unreachable' };
  }
}

export async function submitIdentity(userId: string, input: { documentType: string; last4: string }) {
  const masked = `${input.documentType} ••••${input.last4}`;
  const providerResult = await providerSubmit(userId, 'identity', {
    documentType: input.documentType,
    last4: input.last4,
  });
  const status: VerificationStatus = (providerResult.autoStatus ?? 'pending') as VerificationStatus;
  const expiresAt =
    status === 'verified'
      ? new Date(Date.now() + env.IDENTITY_VALID_MONTHS * 30 * 86400 * 1000).toISOString()
      : null;
  const v = upsert(userId, 'identity', {
    status,
    method: providerResult.provider === 'manual' ? 'manual_review' : 'provider',
    provider: providerResult.provider,
    provider_ref: providerResult.providerRef,
    masked_ref: masked,
    submitted_at: nowIso(),
    verified_at: status === 'verified' ? nowIso() : null,
    expires_at: expiresAt,
    review_note: providerResult.error ? `Provider error: ${providerResult.error}` : null,
  });
  logVerificationEvent(v.id, status, userId, 'owner', 'Identity verification submitted.');
  return v;
}

export async function submitEligibility(userId: string, input: { attestation: string }) {
  if (!hasCurrentIdentity(userId)) {
    return { ok: false as const, error: 'identity_required' };
  }
  const v = upsert(userId, 'womenconnect', {
    status: 'pending',
    method: 'manual_review',
    provider: 'manual',
    masked_ref: 'Private eligibility declaration',
    submitted_at: nowIso(),
    review_note: input.attestation.slice(0, 40),
  });
  logVerificationEvent(v.id, 'pending', userId, 'owner', 'Eligibility review requested.');
  return { ok: true as const, verification: v };
}

export function reviewVerification(
  adminId: string,
  userId: string,
  kind: VerificationKind,
  decision: 'verified' | 'rejected',
  note: string,
) {
  const current = getVerification(userId, kind);
  if (!current) return null;
  const verifiedAt = decision === 'verified' ? nowIso() : null;
  const expiresAt =
    decision === 'verified'
      ? new Date(Date.now() + env.IDENTITY_VALID_MONTHS * 30 * 86400 * 1000).toISOString()
      : null;
  const v = upsert(userId, kind, {
    status: decision,
    reviewer_id: adminId,
    review_note: note,
    verified_at: verifiedAt,
    expires_at: expiresAt,
  });
  logVerificationEvent(v.id, decision, adminId, 'admin', note);
  return v;
}

export function revokeVerification(adminId: string, userId: string, kind: VerificationKind, note: string) {
  const v = upsert(userId, kind, { status: 'revoked', reviewer_id: adminId, review_note: note, verified_at: null });
  logVerificationEvent(v.id, 'revoked', adminId, 'admin', note);
  return v;
}

/** Flip anything past its expiry to `expired` (called by the background sweep). */
export function expireVerifications(): number {
  const now = nowIso();
  const rows = q.all<any>(
    "SELECT * FROM verifications WHERE status = 'verified' AND expires_at IS NOT NULL AND expires_at <= ?",
    now,
  );
  for (const row of rows) {
    upsert(row.user_id, row.kind, { status: 'expired', verified_at: null });
    logVerificationEvent(row.id, 'expired', null, 'system', 'Verification expired; re-verification required.');
  }
  return rows.length;
}

/* ------------------------------------------------------------------ */
/* Summary used by the client and by discovery                         */
/* ------------------------------------------------------------------ */

export interface VerificationSummary {
  level: 0 | 1 | 2 | 3;
  email: { status: VerificationStatus; verified: boolean };
  phone: { status: VerificationStatus; verified: boolean };
  identity: { status: VerificationStatus; verified: boolean; verifiedAt: string | null; expiresAt: string | null; method: string | null; maskedRef: string | null; reviewNote: string | null };
  womenConnect: { status: VerificationStatus; eligible: boolean; verifiedAt: string | null };
  provider: string;
}

/** A record is only usable while it is verified *and* not past its expiry. */
function isCurrent(row?: VerificationRow): boolean {
  if (!row || row.status !== 'verified') return false;
  if (!row.expires_at) return true;
  return new Date(row.expires_at).getTime() > Date.now();
}

function effectiveStatus(row?: VerificationRow): VerificationStatus {
  if (!row) return 'unverified';
  if (row.status === 'verified' && !isCurrent(row)) return 'expired';
  return row.status;
}

export function verificationSummary(userId: string): VerificationSummary {
  const rows = q.all<VerificationRow>('SELECT * FROM verifications WHERE user_id = ?', userId);
  const find = (kind: VerificationKind) => rows.find((r) => r.kind === kind);
  const email = find('email');
  const phone = find('phone');
  const identity = find('identity');
  const women = find('womenconnect');
  const emailVerified = isCurrent(email);
  const phoneVerified = isCurrent(phone);
  const identityVerified = isCurrent(identity);
  const womenEligible = isCurrent(women);
  // Level 1 requires a confirmed contact channel, Level 2 a reviewed identity,
  // Level 3 a reviewed eligibility. Expiry is evaluated at read time, so a lapsed
  // verification stops counting immediately rather than at the next sweep.
  const level: 0 | 1 | 2 | 3 = womenEligible ? 3 : identityVerified ? 2 : emailVerified || phoneVerified ? 1 : 0;
  return {
    level,
    email: { status: effectiveStatus(email), verified: emailVerified },
    phone: { status: effectiveStatus(phone), verified: phoneVerified },
    identity: {
      status: effectiveStatus(identity),
      verified: identityVerified,
      verifiedAt: identity?.verified_at ?? null,
      expiresAt: identity?.expires_at ?? null,
      method: identity?.method ?? null,
      maskedRef: identity?.masked_ref ?? null,
      // Only surfaced when the decision was negative — a reason the person can act on.
      reviewNote:
        identity && ['rejected', 'revoked', 'expired'].includes(effectiveStatus(identity)) ? identity.review_note : null,
    },
    womenConnect: {
      status: effectiveStatus(women),
      eligible: womenEligible,
      verifiedAt: women?.verified_at ?? null,
    },
    provider: env.VERIFICATION_PROVIDER === 'webhook' && env.VERIFICATION_WEBHOOK_URL ? 'provider' : 'manual review',
  };
}

/** Used by the eligibility gate: identity must be current, not merely once verified. */
export function hasCurrentIdentity(userId: string): boolean {
  return isCurrent(getVerification(userId, 'identity'));
}

/** Public badges — deliberately coarse. Never leaks documents or review notes. */
export function publicBadges(userId: string) {
  const s = verificationSummary(userId);
  return {
    contactVerified: s.email.verified || s.phone.verified,
    identityVerified: s.identity.verified,
    womenConnectEligible: s.womenConnect.eligible,
    level: s.level,
  };
}
