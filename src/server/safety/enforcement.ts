/**
 * Enforcement & shared safety primitives.
 *
 * Everything a moderator does goes through this module so that:
 *   * sanctions are time-boxed, reasoned and attributable;
 *   * every state change is appended to the audit log *and* the case timeline;
 *   * nothing here can invent a location or change a rider's availability.
 */
import crypto from 'node:crypto';
import { db, nowIso, q } from '../db.js';

export type SanctionKind =
  | 'warning'
  | 'message_restriction'
  | 'discovery_restriction'
  | 'suspension'
  | 'womenconnect_suspension';

export interface Sanction {
  id: string;
  user_id: string;
  report_id: string | null;
  kind: SanctionKind;
  reason: string;
  issued_by: string;
  starts_at: string;
  ends_at: string | null;
  revoked_at: string | null;
}

/** Sanctions currently in force (not revoked, not expired). */
export function activeSanctions(userId: string): Sanction[] {
  const now = nowIso();
  return q.all<Sanction>(
    `SELECT * FROM sanctions
      WHERE user_id = ?
        AND revoked_at IS NULL
        AND (ends_at IS NULL OR ends_at > ?)
      ORDER BY created_at DESC`,
    userId,
    now,
  );
}

export function hasSanction(userId: string, kind: SanctionKind): boolean {
  return activeSanctions(userId).some((s) => s.kind === kind);
}

/** Rider is hidden from discovery while a discovery restriction is in force. */
export function discoverySuppressed(userId: string): boolean {
  return hasSanction(userId, 'discovery_restriction') || hasSanction(userId, 'suspension');
}

export function womenConnectSuppressed(userId: string): boolean {
  return hasSanction(userId, 'womenconnect_suspension') || hasSanction(userId, 'suspension');
}

export function messageRestriction(userId: string): Sanction | null {
  return activeSanctions(userId).find((s) => s.kind === 'message_restriction') || null;
}

export function issueSanction(input: {
  userId: string;
  issuedBy: string;
  kind: SanctionKind;
  reason: string;
  days?: number | null;
  reportId?: string | null;
}): Sanction {
  const id = crypto.randomUUID();
  const ts = nowIso();
  const endsAt = input.days ? new Date(Date.now() + input.days * 86400 * 1000).toISOString() : null;
  q.run(
    `INSERT INTO sanctions (id, user_id, report_id, kind, reason, issued_by, starts_at, ends_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.userId,
    input.reportId ?? null,
    input.kind,
    input.reason,
    input.issuedBy,
    ts,
    endsAt,
    ts,
  );
  return q.get<Sanction>('SELECT * FROM sanctions WHERE id = ?', id)!;
}

export function revokeSanction(id: string, by: string) {
  q.run('UPDATE sanctions SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL', nowIso(), by, id);
}

/* ------------------------------------------------------------------ */
/* Audit                                                               */
/* ------------------------------------------------------------------ */

export function logAudit(input: {
  adminId: string;
  action: string;
  targetUserId?: string | null;
  note?: string | null;
  entity?: string | null;
  entityId?: string | null;
  detail?: unknown;
}) {
  q.run(
    `INSERT INTO admin_audit (id, admin_id, action, target_user_id, note, entity, entity_id, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    crypto.randomUUID(),
    input.adminId,
    input.action,
    input.targetUserId ?? null,
    input.note ?? null,
    input.entity ?? null,
    input.entityId ?? null,
    input.detail === undefined ? null : JSON.stringify(input.detail),
    nowIso(),
  );
}

/* ------------------------------------------------------------------ */
/* Cases                                                               */
/* ------------------------------------------------------------------ */

/** Human-readable, non-sequential-looking case reference: OR-2026-7F3K9Q. */
export function newCaseRef(): string {
  const alphabet = 'ACDEFGHJKLMNPQRTUVWXY34679';
  let tail = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) tail += alphabet[bytes[i] % alphabet.length];
  return `OR-${new Date().getUTCFullYear()}-${tail}`;
}

export type ReportEventKind =
  | 'created'
  | 'triaged'
  | 'assigned'
  | 'note'
  | 'notified_respondent'
  | 'respondent_reply'
  | 'resolution'
  | 'appeal'
  | 'appeal_decision'
  | 'evidence'
  | 'escalated';

export function addReportEvent(input: {
  reportId: string;
  kind: ReportEventKind;
  actorId?: string | null;
  actorRole?: string | null;
  body?: string | null;
  visibility?: 'internal' | 'reporter' | 'respondent' | 'all';
}) {
  q.run(
    `INSERT INTO report_events (id, report_id, actor_id, actor_role, kind, body, visibility, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    crypto.randomUUID(),
    input.reportId,
    input.actorId ?? null,
    input.actorRole ?? null,
    input.kind,
    input.body ?? null,
    input.visibility ?? 'internal',
    nowIso(),
  );
}

/** Timeline rows visible to a participant (reporter or respondent). */
export function eventsForParticipant(reportId: string, audience: 'reporter' | 'respondent') {
  return q.all<any>(
    `SELECT kind, body, visibility, created_at FROM report_events
      WHERE report_id = ? AND (visibility = 'all' OR visibility = ?)
      ORDER BY created_at ASC`,
    reportId,
    audience,
  );
}

/**
 * Detects coordinated/malicious reporting without judging anyone:
 * returns facts only — the moderator decides. Never auto-suspends.
 */
export function reporterPattern(reporterId: string) {
  const since = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
  const total = q.get<any>('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at > ?', reporterId, since)!.n;
  const dismissed = q.get<any>(
    "SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at > ? AND case_status = 'resolved_dismissed'",
    reporterId,
    since,
  )!.n;
  const distinctTargets = q.get<any>(
    'SELECT COUNT(DISTINCT reported_id) AS n FROM reports WHERE reporter_id = ? AND created_at > ?',
    reporterId,
    since,
  )!.n;
  return { reports30d: total, dismissed30d: dismissed, distinctTargets30d: distinctTargets };
}

/** The mirror image: how often has this account been reported, by how many people. */
export function reportedPattern(userId: string) {
  const since = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
  const open = q.get<any>(
    "SELECT COUNT(*) AS n FROM reports WHERE reported_id = ? AND created_at > ? AND case_status NOT LIKE 'resolved%'",
    userId,
    since,
  )!.n;
  const total = q.get<any>('SELECT COUNT(*) AS n FROM reports WHERE reported_id = ? AND created_at > ?', userId, since)!.n;
  const distinct = q.get<any>(
    'SELECT COUNT(DISTINCT reporter_id) AS n FROM reports WHERE reported_id = ? AND created_at > ?',
    userId,
    since,
  )!.n;
  return { reports30d: total, openNow: open, distinctReporters30d: distinct };
}

/** Convenience transaction helper. */
export function tx<T>(fn: () => T): T {
  return db.transaction(fn)();
}
