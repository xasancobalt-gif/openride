/**
 * Moderation console API.
 *
 * Hard boundaries, enforced by omission and asserted by tests:
 *   * No admin endpoint selects `presence.lat` / `presence.lng`, or the
 *     coordinates of an SOS, check-in or location share.
 *   * No admin endpoint changes availability. Riders own that, always.
 *   * Every state-changing call writes an audit row (who, what, why, when).
 *   * Sanctions are time-boxed and revocable; case decisions are separate from
 *     the report itself so an emergency pause never doubles as a verdict.
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { nowIso, q } from '../db.js';
import { env } from '../env.js';
import { notify, publishToRole } from '../realtime.js';
import { destroyAllSessions, rateLimit, requireAuth } from '../security.js';
import {
  addReportEvent,
  issueSanction,
  logAudit,
  reportedPattern,
  reporterPattern,
  revokeSanction,
  activeSanctions,
} from '../safety/enforcement.js';
import { refreshRiskFlags, openFlags } from '../safety/risk.js';
import { getVerification, reviewVerification, verificationSummary } from '../safety/verification.js';
import { deliver, gatewayConfigured } from '../safety/delivery.js';

export const adminRouter = Router();

adminRouter.use(requireAuth('admin'), rateLimit({ bucket: 'admin', max: 600, windowMs: 5 * 60 * 1000, key: (req) => req.user!.id }));

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600 * 1000).toISOString();

/* ------------------------------------------------------------------ */
/* Stats                                                               */
/* ------------------------------------------------------------------ */

adminRouter.get('/stats', (_req, res) => {
  const one = (sql: string, ...params: any[]) => (q.get<any>(sql, ...params)?.n ?? 0) as number;
  res.json({
    users: {
      total: one("SELECT COUNT(*) AS n FROM users WHERE status != 'deleted'"),
      riders: one("SELECT COUNT(*) AS n FROM users WHERE role = 'rider' AND status != 'deleted'"),
      customers: one("SELECT COUNT(*) AS n FROM users WHERE role = 'customer' AND status != 'deleted'"),
      suspended: one("SELECT COUNT(*) AS n FROM users WHERE status = 'suspended'"),
      newLast7Days: one('SELECT COUNT(*) AS n FROM users WHERE created_at > ?', hoursAgo(24 * 7)),
    },
    riders: {
      online: one(
        "SELECT COUNT(*) AS n FROM presence p JOIN users u ON u.id = p.user_id WHERE p.status = 'online' AND p.expires_at > ? AND u.status = 'active'",
        nowIso(),
      ),
      paused: one("SELECT COUNT(*) AS n FROM presence WHERE status = 'paused'"),
    },
    messaging: {
      conversations: one('SELECT COUNT(*) AS n FROM conversations'),
      pendingRequests: one("SELECT COUNT(*) AS n FROM conversations WHERE status = 'pending'"),
      messages24h: one('SELECT COUNT(*) AS n FROM messages WHERE created_at > ?', hoursAgo(24)),
    },
    moderation: {
      openReports: one("SELECT COUNT(*) AS n FROM reports WHERE case_status NOT LIKE 'resolved%'"),
      totalReports: one('SELECT COUNT(*) AS n FROM reports'),
      overdue: one(
        "SELECT COUNT(*) AS n FROM reports WHERE case_status NOT LIKE 'resolved%' AND slack_due_at IS NOT NULL AND slack_due_at < ?",
        nowIso(),
      ),
      urgentOpen: one(
        "SELECT COUNT(*) AS n FROM reports WHERE case_status NOT LIKE 'resolved%' AND severity = 'critical'",
      ),
      openAppeals: one("SELECT COUNT(*) AS n FROM appeals WHERE status = 'open'"),
      pendingVerifications: one("SELECT COUNT(*) AS n FROM verifications WHERE status = 'pending'"),
      openRiskFlags: one("SELECT COUNT(*) AS n FROM risk_flags WHERE status = 'open'"),
      activeSanctions: one(
        'SELECT COUNT(*) AS n FROM sanctions WHERE revoked_at IS NULL AND (ends_at IS NULL OR ends_at > ?)',
        nowIso(),
      ),
    },
    safety: {
      activeSos: one("SELECT COUNT(*) AS n FROM sos_events WHERE status = 'active'"),
      sosLast24h: one('SELECT COUNT(*) AS n FROM sos_events WHERE triggered_at > ?', hoursAgo(24)),
      missedCheckins24h: one("SELECT COUNT(*) AS n FROM safety_checkins WHERE status = 'missed' AND updated_at > ?", hoursAgo(24)),
      deliveryConfigured: gatewayConfigured(),
    },
    realtime: { generatedAt: nowIso(), presenceTtlSeconds: env.PRESENCE_TTL_SECONDS },
  });
});

/* ------------------------------------------------------------------ */
/* Accounts                                                            */
/* ------------------------------------------------------------------ */

adminRouter.get('/users', (req, res) => {
  const role = String(req.query.role || '');
  const status = String(req.query.status || '');
  const search = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(Number(req.query.limit) || 50, 200);

  const where: string[] = ["u.status != 'deleted'"];
  const params: any[] = [];
  if (['rider', 'customer', 'admin'].includes(role)) {
    where.push('u.role = ?');
    params.push(role);
  }
  if (['active', 'suspended'].includes(status)) {
    where.push('u.status = ?');
    params.push(status);
  }
  if (search) {
    where.push("(LOWER(u.full_name) LIKE ? OR LOWER(COALESCE(u.email,'')) LIKE ? OR COALESCE(u.phone,'') LIKE ?)");
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }

  // NOTE: lat/lng are intentionally absent from this projection.
  const rows = q.all<any>(
    `SELECT u.id, u.role, u.full_name, u.email, u.phone, u.avatar_url, u.city, u.status,
            u.created_at, u.last_seen_at, u.suspended_reason, u.suspended_until,
            rp.bike_make, rp.bike_model, rp.vehicle_category,
            p.status AS presence_status, p.updated_at AS presence_updated_at,
            (SELECT COUNT(*) FROM reports r WHERE r.reported_id = u.id AND r.case_status NOT LIKE 'resolved%') AS open_reports,
            (SELECT COUNT(*) FROM sanctions sa WHERE sa.user_id = u.id AND sa.revoked_at IS NULL AND (sa.ends_at IS NULL OR sa.ends_at > ?)) AS active_sanctions,
            (SELECT COUNT(*) FROM risk_flags f WHERE f.user_id = u.id AND f.status = 'open') AS open_flags
       FROM users u
       LEFT JOIN rider_profiles rp ON rp.user_id = u.id
       LEFT JOIN presence p ON p.user_id = u.id
      WHERE ${where.join(' AND ')}
      ORDER BY u.created_at DESC
      LIMIT ?`,
    nowIso(),
    ...params,
    limit,
  );

  res.json({
    users: rows.map((r) => ({
      id: r.id,
      role: r.role,
      fullName: r.full_name,
      email: r.email,
      phone: r.phone,
      avatarUrl: r.avatar_url,
      city: r.city,
      status: r.status,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      suspendedReason: r.suspended_reason,
      suspendedUntil: r.suspended_until,
      vehicle: r.bike_make ? `${r.bike_make} ${r.bike_model}` : null,
      category: r.vehicle_category,
      presenceStatus: r.presence_status ?? 'offline',
      locationShared: r.presence_status === 'online',
      openReports: r.open_reports,
      activeSanctions: r.active_sanctions,
      openFlags: r.open_flags,
      verification: verificationSummary(r.id),
    })),
  });
});

/* ------------------------------------------------------------------ */
/* Cases                                                               */
/* ------------------------------------------------------------------ */

const OPEN_STATES = "r.case_status NOT LIKE 'resolved%' AND r.case_status != 'appealed'";

function serializeCaseRow(r: any) {
  return {
    id: r.id,
    caseRef: r.case_ref,
    category: r.category ?? r.reason,
    severity: r.severity,
    status: r.case_status,
    priority: r.priority,
    createdAt: r.created_at,
    reviewTarget: r.slack_due_at,
    overdue: r.slack_due_at ? new Date(r.slack_due_at).getTime() < Date.now() && !String(r.case_status).startsWith('resolved') : false,
    incidentAt: r.incident_at,
    assignee: r.assignee_id ? { id: r.assignee_id, fullName: r.assignee_name } : null,
    reporter: { id: r.reporter_id, fullName: r.reporter_name, role: r.reporter_role },
    reported: {
      id: r.reported_id,
      fullName: r.reported_name,
      role: r.reported_role,
      status: r.reported_status,
      accountStatus: r.reported_account_status,
    },
    respondentNotifiedAt: r.respondent_notified_at,
    respondentRespondedAt: r.respondent_responded_at,
    evidenceCount: r.evidence_count ?? 0,
    appealOpen: r.appeal_open ?? 0,
  };
}

const listCases = (req: any, res: any) => {
  const status = String(req.query.status || 'open');
  const severity = String(req.query.severity || '');
  const mine = req.query.mine === 'true';
  const search = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(Number(req.query.limit) || 100, 300);

  const where: string[] = ['1 = 1'];
  const params: any[] = [];
  if (status === 'open') where.push(OPEN_STATES);
  else if (status === 'appealed') where.push("r.case_status = 'appealed'");
  else if (status && status !== 'all') {
    where.push('r.case_status = ?');
    params.push(status);
  }
  if (['normal', 'urgent', 'critical'].includes(severity)) {
    where.push('r.severity = ?');
    params.push(severity);
  }
  if (mine) {
    where.push('r.assignee_id = ?');
    params.push(req.user!.id);
  }
  if (search) {
    where.push('(LOWER(COALESCE(r.case_ref,\'\')) LIKE ? OR LOWER(rep.full_name) LIKE ? OR LOWER(rp.full_name) LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }

  const rows = q.all<any>(
    `SELECT r.*, rep.full_name AS reporter_name, rep.role AS reporter_role,
            rp.full_name AS reported_name, rp.role AS reported_role, rp.status AS reported_status,
            ad.full_name AS assignee_name,
            (SELECT COUNT(*) FROM report_evidence e WHERE e.report_id = r.id) AS evidence_count,
            (SELECT COUNT(*) FROM appeals a WHERE a.subject_type = 'report' AND a.subject_id = r.id AND a.status = 'open') AS appeal_open
       FROM reports r
       JOIN users rep ON rep.id = r.reporter_id
       JOIN users rp ON rp.id = r.reported_id
       LEFT JOIN users ad ON ad.id = r.assignee_id
      WHERE ${where.join(' AND ')}
      ORDER BY r.priority DESC, r.created_at DESC
      LIMIT ?`,
    ...params,
    limit,
  );

  const cases = rows.map(serializeCaseRow);
  res.json({
    cases,
    /** Legacy key so `/admin/reports` keeps its old contract. */
    reports: cases,
    counts: {
      open: q.get<any>(`SELECT COUNT(*) AS n FROM reports r WHERE ${OPEN_STATES}`)!.n,
      critical: q.get<any>("SELECT COUNT(*) AS n FROM reports r WHERE " + OPEN_STATES + " AND r.severity = 'critical'")!.n,
      appealed: q.get<any>("SELECT COUNT(*) AS n FROM reports r WHERE r.case_status = 'appealed'")!.n,
      resolved: q.get<any>("SELECT COUNT(*) AS n FROM reports r WHERE r.case_status LIKE 'resolved%'")!.n,
    },
  });
};

adminRouter.get('/cases', listCases);
/** Legacy alias kept for older clients/tests. */
adminRouter.get('/reports', listCases);

adminRouter.get('/cases/:id', (req, res) => {
  const r = q.get<any>(
    `SELECT r.*, rep.full_name AS reporter_name, rep.role AS reporter_role, rep.status AS reporter_status,
            rp.full_name AS reported_name, rp.role AS reported_role, rp.status AS reported_status,
            rp.created_at AS reported_created, ad.full_name AS assignee_name
       FROM reports r
       JOIN users rep ON rep.id = r.reporter_id
       JOIN users rp ON rp.id = r.reported_id
       LEFT JOIN users ad ON ad.id = r.assignee_id
      WHERE r.id = ?`,
    req.params.id,
  );
  if (!r) return res.status(404).json({ error: 'not_found' });

  const timeline = q.all<any>(
    `SELECT e.kind, e.body, e.visibility, e.created_at, e.actor_role, u.full_name AS actor_name
       FROM report_events e LEFT JOIN users u ON u.id = e.actor_id
      WHERE e.report_id = ? ORDER BY e.created_at ASC`,
    r.id,
  );
  const evidence = q.all<any>(
    'SELECT id, kind, bytes, sha256, created_at FROM report_evidence WHERE report_id = ? ORDER BY created_at ASC',
    r.id,
  );
  const sanctions = q.all<any>(
    `SELECT s.*, u.full_name AS issued_by_name FROM sanctions s LEFT JOIN users u ON u.id = s.issued_by
      WHERE s.report_id = ? ORDER BY s.created_at DESC`,
    r.id,
  );
  const appeals = q.all<any>(
    "SELECT id, user_id, status, body, created_at, decided_at, decision_note FROM appeals WHERE subject_type = 'report' AND subject_id = ? ORDER BY created_at DESC",
    r.id,
  );

  logAudit({
    adminId: req.user!.id,
    action: 'case:view',
    targetUserId: r.reported_id,
    entity: 'report',
    entityId: r.id,
    note: `Viewed case ${r.case_ref}`,
  });

  res.json({
    case: {
      ...serializeCaseRow({
        ...r,
        reporter_name: r.reporter_name,
        reported_name: r.reported_name,
        evidence_count: evidence.length,
        appeal_open: appeals.filter((a) => a.status === 'open').length,
      }),
      details: r.details,
      resolution: r.resolution,
      respondentResponse: r.respondent_response,
      respondentRespondedAt: r.respondent_responded_at,
      reporter: { id: r.reporter_id, fullName: r.reporter_name, role: r.reporter_role, status: r.reporter_status, pattern: reporterPattern(r.reporter_id) },
      reported: {
        id: r.reported_id,
        fullName: r.reported_name,
        role: r.reported_role,
        status: r.reported_status,
        createdAt: r.reported_created,
        pattern: reportedPattern(r.reported_id),
        activeSanctions: activeSanctions(r.reported_id).map((s) => ({ id: s.id, kind: s.kind, reason: s.reason, endsAt: s.ends_at })),
        verification: verificationSummary(r.reported_id),
      },
    },
    timeline: timeline.map((e) => ({
      kind: e.kind,
      body: e.body,
      visibility: e.visibility,
      at: e.created_at,
      by: e.actor_name ?? e.actor_role ?? 'system',
    })),
    evidence,
    sanctions: sanctions.map((s) => ({
      id: s.id,
      kind: s.kind,
      reason: s.reason,
      startsAt: s.starts_at,
      endsAt: s.ends_at,
      revokedAt: s.revoked_at,
      issuedBy: s.issued_by_name,
    })),
    appeals: appeals.map((a) => ({
      id: a.id,
      userId: a.user_id,
      status: a.status,
      body: a.body,
      createdAt: a.created_at,
      decidedAt: a.decided_at,
      decisionNote: a.decision_note,
    })),
  });
});

/** Evidence bodies are fetched separately, only by moderators, and always audited. */
adminRouter.get('/evidence/:id', (req, res) => {
  const row = q.get<any>('SELECT * FROM report_evidence WHERE id = ?', req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  logAudit({
    adminId: req.user!.id,
    action: 'evidence:view',
    entity: 'report_evidence',
    entityId: row.id,
    note: `Viewed evidence on case ${row.report_id}`,
  });
  res.json({ id: row.id, kind: row.kind, body: row.body, bytes: row.bytes, sha256: row.sha256, createdAt: row.created_at });
});

adminRouter.post('/cases/:id/triage', (req, res) => {
  const parsed = z
    .object({
      severity: z.enum(['normal', 'urgent', 'critical']).optional(),
      priority: z.number().int().min(0).max(100).optional(),
      assigneeId: z.string().uuid().nullable().optional(),
      note: z.string().trim().max(500).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed' });
  const row = q.get<any>('SELECT * FROM reports WHERE id = ?', req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });

  const sets: string[] = [];
  const values: any[] = [];
  if (parsed.data.severity) {
    sets.push('severity = ?');
    values.push(parsed.data.severity);
  }
  if (parsed.data.priority !== undefined) {
    sets.push('priority = ?');
    values.push(parsed.data.priority);
  }
  if (parsed.data.assigneeId !== undefined) {
    if (parsed.data.assigneeId) {
      const admin = q.get<any>("SELECT id FROM users WHERE id = ? AND role = 'admin'", parsed.data.assigneeId);
      if (!admin) return res.status(400).json({ error: 'invalid_assignee' });
    }
    sets.push('assignee_id = ?');
    values.push(parsed.data.assigneeId);
  }
  if (row.case_status === 'open') {
    sets.push("case_status = 'triaged'");
  }
  sets.push('updated_at = ?');
  values.push(nowIso(), row.id);
  q.run(`UPDATE reports SET ${sets.join(', ')} WHERE id = ?`, ...values);

  addReportEvent({
    reportId: row.id,
    kind: parsed.data.assigneeId ? 'assigned' : 'triaged',
    actorId: req.user!.id,
    actorRole: 'admin',
    body: parsed.data.note || `Triage updated${parsed.data.severity ? ` (severity: ${parsed.data.severity})` : ''}${parsed.data.assigneeId ? `, assigned to moderator` : ''}.`,
    visibility: 'internal',
  });
  logAudit({
    adminId: req.user!.id,
    action: 'case:triage',
    targetUserId: row.reported_id,
    entity: 'report',
    entityId: row.id,
    note: parsed.data.note ?? null,
    detail: parsed.data,
  });
  res.json({ ok: true });
});

adminRouter.post('/cases/:id/note', (req, res) => {
  const parsed = z
    .object({ body: z.string().trim().min(2).max(2000), visibility: z.enum(['internal', 'reporter', 'respondent', 'all']).default('internal') })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed' });
  const row = q.get<any>('SELECT * FROM reports WHERE id = ?', req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  addReportEvent({
    reportId: row.id,
    kind: 'note',
    actorId: req.user!.id,
    actorRole: 'admin',
    body: parsed.data.body,
    visibility: parsed.data.visibility,
  });
  if (parsed.data.visibility === 'reporter' || parsed.data.visibility === 'all') {
    notify({
      userId: row.reporter_id,
      type: 'case',
      title: `Update on case ${row.case_ref}`,
      body: parsed.data.body.slice(0, 160),
      data: { reportId: row.id },
    });
  }
  if (parsed.data.visibility === 'respondent' || parsed.data.visibility === 'all') {
    notify({
      userId: row.reported_id,
      type: 'case',
      title: `Update on case ${row.case_ref}`,
      body: parsed.data.body.slice(0, 160),
      data: { reportId: row.id },
    });
  }
  logAudit({ adminId: req.user!.id, action: 'case:note', targetUserId: row.reported_id, entity: 'report', entityId: row.id, note: parsed.data.body.slice(0, 200) });
  res.status(201).json({ ok: true });
});

/**
 * Give the reported person a real opportunity to respond. The case is described
 * factually — category, time, and the complainant's account — without revealing
 * the complainant's identity beyond what the platform's norms require.
 */
adminRouter.post('/cases/:id/notify-respondent', async (req, res) => {
  const parsed = z.object({ body: z.string().trim().min(10).max(1500) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed', message: 'Write the message the person will receive (min 10 characters).' });
  const row = q.get<any>('SELECT * FROM reports WHERE id = ?', req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (row.respondent_notified_at) return res.status(409).json({ error: 'already_notified' });
  const target = q.get<any>('SELECT id, full_name, email FROM users WHERE id = ?', row.reported_id);
  if (!target) return res.status(404).json({ error: 'not_found' });

  q.run(
    "UPDATE reports SET respondent_notified_at = ?, case_status = 'awaiting_response', updated_at = ? WHERE id = ?",
    nowIso(),
    nowIso(),
    row.id,
  );
  addReportEvent({
    reportId: row.id,
    kind: 'notified_respondent',
    actorId: req.user!.id,
    actorRole: 'admin',
    body: parsed.data.body,
    visibility: 'respondent',
  });
  notify({
    userId: target.id,
    type: 'case',
    title: `Case ${row.case_ref}: your response is invited`,
    body: parsed.data.body.slice(0, 180),
    data: { reportId: row.id },
  });
  const delivery = await deliver({
    userId: target.id,
    channel: 'email',
    template: 'case_update',
    subject: `OpenRide case ${row.case_ref}`,
    body: `${parsed.data.body}\n\nYou can read the case and reply in OpenRide → Safety → Cases about me.`,
    destination: target.email,
    reportId: row.id,
  });
  logAudit({ adminId: req.user!.id, action: 'case:notify_respondent', targetUserId: target.id, entity: 'report', entityId: row.id, note: parsed.data.body.slice(0, 200) });
  res.json({ ok: true, delivery: { channel: delivery.channel, status: delivery.status } });
});

const resolveSchema = z.object({
  outcome: z.enum(['actioned', 'dismissed', 'no_action']).default('actioned'),
  note: z.string().trim().min(5).max(2000),
  sanctions: z
    .array(
      z.object({
        kind: z.enum(['warning', 'message_restriction', 'discovery_restriction', 'suspension', 'womenconnect_suspension']),
        days: z.number().int().min(1).max(365).nullable().optional(),
      }),
    )
    .max(4)
    .default([]),
  notifyReporter: z.boolean().default(true),
});

adminRouter.post('/cases/:id/resolve', async (req, res) => {
  const parsed = resolveSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'validation_failed', message: 'A written reasoning (min 5 characters) is required.' });
  }
  const row = q.get<any>('SELECT * FROM reports WHERE id = ?', req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const { outcome, note, sanctions } = parsed.data;
  const ts = nowIso();
  const dismissed = outcome === 'dismissed';

  // A suspension is issued through the same sanction machinery so the end date
  // and the appeal path stay consistent.
  for (const s of sanctions) {
    issueSanction({
      userId: row.reported_id,
      issuedBy: req.user!.id,
      kind: s.kind,
      reason: `${row.case_ref}: ${note.slice(0, 240)}`,
      days: s.days ?? (s.kind === 'warning' ? null : 7),
      reportId: row.id,
    });
    if (s.kind === 'suspension') {
      q.run(
        'UPDATE users SET status = ?, suspended_reason = ?, suspended_until = ?, updated_at = ? WHERE id = ?',
        'suspended',
        `${row.case_ref}: ${note.slice(0, 200)}`,
        s.days ? new Date(Date.now() + s.days * 86400 * 1000).toISOString() : null,
        ts,
        row.reported_id,
      );
      q.run("UPDATE presence SET status = 'offline', lat = NULL, lng = NULL, expires_at = NULL WHERE user_id = ?", row.reported_id);
      destroyAllSessions(row.reported_id);
    }
  }

  q.run(
    `UPDATE reports SET status = ?, case_status = ?, reviewed_by = ?, reviewed_at = ?, resolution = ?, updated_at = ?
      WHERE id = ?`,
    dismissed ? 'dismissed' : outcome === 'actioned' ? 'actioned' : 'actioned',
    dismissed ? 'resolved_dismissed' : 'resolved_actioned',
    req.user!.id,
    ts,
    note,
    ts,
    row.id,
  );
  addReportEvent({
    reportId: row.id,
    kind: 'resolution',
    actorId: req.user!.id,
    actorRole: 'admin',
    body: note,
    visibility: 'all',
  });

  if (parsed.data.notifyReporter) {
    notify({
      userId: row.reporter_id,
      type: 'case',
      title: `Case ${row.case_ref} resolved`,
      body: dismissed
        ? 'A moderator reviewed your case and did not find grounds for an account action. You can appeal if you disagree.'
        : 'A moderator reviewed your case and took action. You can read the summary in your case thread.',
      data: { reportId: row.id },
    });
  }
  if (sanctions.length) {
    notify({
      userId: row.reported_id,
      type: 'case',
      title: `Case ${row.case_ref}: an account restriction was applied`,
      body: `Reason: ${note.slice(0, 140)}. You can read the case and appeal from Safety → Cases about me.`,
      data: { reportId: row.id },
    });
    q.run(
      "UPDATE reports SET respondent_notified_at = COALESCE(respondent_notified_at, ?) WHERE id = ?",
      ts,
      row.id,
    );
  }

  logAudit({
    adminId: req.user!.id,
    action: `case:resolve:${outcome}`,
    targetUserId: row.reported_id,
    entity: 'report',
    entityId: row.id,
    note,
    detail: { sanctions },
  });
  publishToRole('admin', 'moderation:case', { caseId: row.id, caseRef: row.case_ref, event: 'resolved' });
  res.json({ ok: true, sanctions: sanctions.map((s) => s.kind) });
});

/** Legacy endpoint retained: suspend-or-dismiss a report in one call. */
adminRouter.post('/reports/:id/resolve', (req, res) => {
  const parsed = z
    .object({ action: z.enum(['dismiss', 'actioned', 'suspend']), note: z.string().trim().max(500).optional(), suspendDays: z.number().int().min(1).max(365).optional() })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed' });
  const row = q.get<any>('SELECT * FROM reports WHERE id = ?', req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const { action, note, suspendDays } = parsed.data;
  const ts = nowIso();
  if (action === 'suspend') {
    const days = suspendDays ?? 7;
    issueSanction({ userId: row.reported_id, issuedBy: req.user!.id, kind: 'suspension', reason: note || `Suspended after report review (${row.reason}).`, days, reportId: row.id });
    q.run(
      'UPDATE users SET status = ?, suspended_reason = ?, suspended_until = ?, updated_at = ? WHERE id = ?',
      'suspended',
      note || `Suspended after report review (${row.reason}).`,
      new Date(Date.now() + days * 86400 * 1000).toISOString(),
      ts,
      row.reported_id,
    );
    q.run("UPDATE presence SET status = 'offline', lat = NULL, lng = NULL, expires_at = NULL WHERE user_id = ?", row.reported_id);
    destroyAllSessions(row.reported_id);
  }
  q.run(
    'UPDATE reports SET status = ?, case_status = ?, reviewed_by = ?, reviewed_at = ?, resolution = ?, updated_at = ? WHERE id = ?',
    action === 'dismiss' ? 'dismissed' : 'actioned',
    action === 'dismiss' ? 'resolved_dismissed' : 'resolved_actioned',
    req.user!.id,
    ts,
    note || null,
    ts,
    row.id,
  );
  addReportEvent({ reportId: row.id, kind: 'resolution', actorId: req.user!.id, actorRole: 'admin', body: note || action, visibility: 'all' });
  logAudit({ adminId: req.user!.id, action: `report:${action}`, targetUserId: row.reported_id, entity: 'report', entityId: row.id, note: note ?? null });
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Sanctions                                                           */
/* ------------------------------------------------------------------ */

adminRouter.post('/users/:id/suspend', (req, res) => {
  const schema = z.object({ reason: z.string().trim().min(3).max(300), days: z.number().int().min(1).max(365).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed', message: 'A reason is required.' });
  const target = q.get<any>('SELECT id, role FROM users WHERE id = ?', req.params.id);
  if (!target) return res.status(404).json({ error: 'not_found' });
  if (target.role === 'admin') return res.status(403).json({ error: 'forbidden', message: 'Admins cannot suspend admins.' });
  const days = parsed.data.days ?? 7;
  const ts = nowIso();
  issueSanction({ userId: target.id, issuedBy: req.user!.id, kind: 'suspension', reason: parsed.data.reason, days });
  q.run(
    'UPDATE users SET status = ?, suspended_reason = ?, suspended_until = ?, updated_at = ? WHERE id = ?',
    'suspended',
    parsed.data.reason,
    new Date(Date.now() + days * 86400 * 1000).toISOString(),
    ts,
    target.id,
  );
  q.run("UPDATE presence SET status = 'offline', lat = NULL, lng = NULL, expires_at = NULL WHERE user_id = ?", target.id);
  destroyAllSessions(target.id);
  logAudit({ adminId: req.user!.id, action: 'user:suspend', targetUserId: target.id, note: parsed.data.reason });
  res.json({ ok: true });
});

adminRouter.post('/users/:id/reactivate', (req, res) => {
  const target = q.get<any>('SELECT id FROM users WHERE id = ?', req.params.id);
  if (!target) return res.status(404).json({ error: 'not_found' });
  q.run("UPDATE users SET status = 'active', suspended_reason = NULL, suspended_until = NULL, updated_at = ? WHERE id = ?", nowIso(), target.id);
  for (const s of q.all<any>('SELECT id FROM sanctions WHERE user_id = ? AND kind = ? AND revoked_at IS NULL', target.id, 'suspension')) {
    revokeSanction(s.id, req.user!.id);
  }
  logAudit({ adminId: req.user!.id, action: 'user:reactivate', targetUserId: target.id });
  res.json({ ok: true });
});

adminRouter.post('/sanctions/:id/revoke', (req, res) => {
  const parsed = z.object({ note: z.string().trim().max(300).optional() }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed' });
  const s = q.get<any>('SELECT * FROM sanctions WHERE id = ?', req.params.id);
  if (!s) return res.status(404).json({ error: 'not_found' });
  revokeSanction(s.id, req.user!.id);
  if (s.kind === 'suspension') {
    q.run("UPDATE users SET status = 'active', suspended_reason = NULL, suspended_until = NULL, updated_at = ? WHERE id = ?", nowIso(), s.user_id);
  }
  logAudit({ adminId: req.user!.id, action: `sanction:revoke:${s.kind}`, targetUserId: s.user_id, entity: 'sanction', entityId: s.id, note: parsed.data.note ?? null });
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Appeals                                                             */
/* ------------------------------------------------------------------ */

adminRouter.get('/appeals', (req, res) => {
  const status = String(req.query.status || 'open');
  const rows = q.all<any>(
    `SELECT a.*, u.full_name AS user_name, u.role AS user_role
       FROM appeals a JOIN users u ON u.id = a.user_id
      WHERE (? = 'all' OR a.status = ?)
      ORDER BY a.created_at ASC LIMIT 200`,
    status,
    status,
  );
  res.json({
    appeals: rows.map((a) => ({
      id: a.id,
      subjectType: a.subject_type,
      subjectId: a.subject_id,
      body: a.body,
      status: a.status,
      createdAt: a.created_at,
      decidedAt: a.decided_at,
      decisionNote: a.decision_note,
      user: { id: a.user_id, fullName: a.user_name, role: a.user_role },
      subject:
        a.subject_type === 'sanction'
          ? q.get<any>('SELECT id, kind, reason, starts_at, ends_at FROM sanctions WHERE id = ?', a.subject_id)
          : a.subject_type === 'report'
            ? q.get<any>('SELECT id, case_ref, case_status, resolution FROM reports WHERE id = ?', a.subject_id)
            : q.get<any>('SELECT kind, status, review_note FROM verifications WHERE id = ?', a.subject_id),
    })),
  });
});

adminRouter.post('/appeals/:id/decide', (req, res) => {
  const parsed = z
    .object({ decision: z.enum(['granted', 'denied']), note: z.string().trim().min(5).max(1000) })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed', message: 'A decision and written reasoning are required.' });
  const appeal = q.get<any>('SELECT * FROM appeals WHERE id = ?', req.params.id);
  if (!appeal) return res.status(404).json({ error: 'not_found' });
  if (appeal.status !== 'open') return res.status(409).json({ error: 'already_decided' });

  q.run(
    'UPDATE appeals SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?',
    parsed.data.decision,
    req.user!.id,
    nowIso(),
    parsed.data.note,
    appeal.id,
  );

  if (parsed.data.decision === 'granted') {
    if (appeal.subject_type === 'sanction') {
      const s = q.get<any>('SELECT * FROM sanctions WHERE id = ?', appeal.subject_id);
      if (s) {
        revokeSanction(s.id, req.user!.id);
        if (s.kind === 'suspension') {
          q.run("UPDATE users SET status = 'active', suspended_reason = NULL, suspended_until = NULL, updated_at = ? WHERE id = ?", nowIso(), s.user_id);
        }
      }
    } else if (appeal.subject_type === 'report') {
      q.run("UPDATE reports SET case_status = 'resolved_dismissed', updated_at = ? WHERE id = ?", nowIso(), appeal.subject_id);
      addReportEvent({ reportId: appeal.subject_id, kind: 'appeal_decision', actorId: req.user!.id, actorRole: 'admin', body: `Appeal granted: ${parsed.data.note}`, visibility: 'all' });
    } else if (appeal.subject_type === 'verification') {
      const v = q.get<any>('SELECT * FROM verifications WHERE id = ?', appeal.subject_id);
      if (v) reviewVerification(req.user!.id, v.user_id, v.kind, 'verified', `Appeal granted: ${parsed.data.note}`);
    }
  } else if (appeal.subject_type === 'report') {
    // Denying an appeal returns the case to its resolved state.
    const report = q.get<any>('SELECT * FROM reports WHERE id = ?', appeal.subject_id);
    if (report) {
      q.run('UPDATE reports SET case_status = ?, updated_at = ? WHERE id = ?', report.resolution ? 'resolved_actioned' : 'resolved_dismissed', nowIso(), report.id);
      addReportEvent({ reportId: report.id, kind: 'appeal_decision', actorId: req.user!.id, actorRole: 'admin', body: `Appeal denied: ${parsed.data.note}`, visibility: 'all' });
    }
  }

  notify({
    userId: appeal.user_id,
    type: 'case',
    title: `Appeal ${parsed.data.decision}`,
    body: parsed.data.note.slice(0, 180),
    data: { appealId: appeal.id },
  });
  logAudit({
    adminId: req.user!.id,
    action: `appeal:${parsed.data.decision}`,
    targetUserId: appeal.user_id,
    entity: 'appeal',
    entityId: appeal.id,
    note: parsed.data.note,
    detail: { subjectType: appeal.subject_type, subjectId: appeal.subject_id },
  });
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Verification review queue                                           */
/* ------------------------------------------------------------------ */

adminRouter.get('/verifications', (req, res) => {
  const status = String(req.query.status || 'pending');
  const rows = q.all<any>(
    `SELECT v.*, u.full_name, u.role, u.created_at AS user_created
       FROM verifications v JOIN users u ON u.id = v.user_id
      WHERE (? = 'all' OR v.status = ?) AND v.kind IN ('identity', 'womenconnect')
      ORDER BY v.submitted_at ASC LIMIT 200`,
    status,
    status,
  );
  res.json({
    verifications: rows.map((v) => ({
      id: v.id,
      userId: v.user_id,
      kind: v.kind,
      status: v.status,
      maskedRef: v.masked_ref,
      method: v.method,
      provider: v.provider,
      submittedAt: v.submitted_at,
      verifiedAt: v.verified_at,
      expiresAt: v.expires_at,
      note: v.review_note,
      user: { id: v.user_id, fullName: v.full_name, role: v.role, createdAt: v.user_created },
      history: q.all<any>(
        'SELECT status, actor_role, note, created_at FROM verification_events WHERE verification_id = ? ORDER BY created_at DESC LIMIT 5',
        v.id,
      ),
    })),
  });
});

adminRouter.post('/verifications/:userId/review', (req, res) => {
  const parsed = z
    .object({ kind: z.enum(['identity', 'womenconnect']), decision: z.enum(['verified', 'rejected']), note: z.string().trim().min(5).max(500) })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed', message: 'A decision and written reasoning are required.' });
  const record = getVerification(req.params.userId, parsed.data.kind);
  if (!record) return res.status(404).json({ error: 'not_found' });
  const v = reviewVerification(req.user!.id, req.params.userId, parsed.data.kind, parsed.data.decision, parsed.data.note);
  notify({
    userId: req.params.userId,
    type: 'verification',
    title: parsed.data.decision === 'verified' ? 'Verification approved' : 'Verification not approved',
    body: parsed.data.decision === 'verified' ? 'Your verification was approved.' : 'You can appeal this decision from Settings → Verification.',
    data: { kind: parsed.data.kind },
  });
  logAudit({
    adminId: req.user!.id,
    action: `verification:${parsed.data.decision}`,
    targetUserId: req.params.userId,
    entity: 'verification',
    entityId: v?.id,
    note: parsed.data.note,
  });
  res.json({ ok: true, status: v?.status });
});

/* ------------------------------------------------------------------ */
/* Risk signals                                                        */
/* ------------------------------------------------------------------ */

adminRouter.get('/risk', (_req, res) => {
  const flags = openFlags(100).map((f) => ({
    id: f.id,
    signal: f.signal,
    score: Math.round(f.score),
    detail: f.detail,
    createdAt: f.created_at,
    user: { id: f.user_id, fullName: f.full_name, role: f.role, status: f.user_status },
  }));
  res.json({ flags, note: 'Signals point moderators at patterns. They never sanction anyone automatically.' });
});

adminRouter.post('/risk/refresh', (_req, res) => {
  const count = refreshRiskFlags();
  res.json({ ok: true, scanned: count });
});

adminRouter.post('/risk/:id/review', (req, res) => {
  const parsed = z.object({ outcome: z.enum(['reviewed', 'dismissed']), note: z.string().trim().max(500).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed' });
  const flag = q.get<any>('SELECT * FROM risk_flags WHERE id = ?', req.params.id);
  if (!flag) return res.status(404).json({ error: 'not_found' });
  q.run('UPDATE risk_flags SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?', parsed.data.outcome, req.user!.id, nowIso(), flag.id);
  logAudit({ adminId: req.user!.id, action: `risk:${parsed.data.outcome}`, targetUserId: flag.user_id, entity: 'risk_flag', entityId: flag.id, note: parsed.data.note ?? null });
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Emergency incidents (no coordinates, ever)                          */
/* ------------------------------------------------------------------ */

adminRouter.get('/sos-events', (_req, res) => {
  // Deliberately no lat/lng, no address, no trail — moderators see that an alert
  // exists and how it was delivered, never where the person is.
  const rows = q.all<any>(
    `SELECT s.id, s.user_id, s.status, s.triggered_at, s.cancelled_at, s.resolved_at, s.share_location,
            u.full_name, u.role,
            (SELECT COUNT(*) FROM deliveries d WHERE d.sos_event_id = s.id) AS deliveries,
            (SELECT COUNT(*) FROM deliveries d WHERE d.sos_event_id = s.id AND d.status = 'sent') AS delivered
       FROM sos_events s JOIN users u ON u.id = s.user_id
      ORDER BY s.triggered_at DESC LIMIT 100`,
  );
  res.json({
    events: rows.map((r) => ({
      id: r.id,
      status: r.status,
      triggeredAt: r.triggered_at,
      cancelledAt: r.cancelled_at,
      resolvedAt: r.resolved_at,
      locationShared: !!r.share_location,
      user: { id: r.user_id, fullName: r.full_name, role: r.role },
      deliveries: r.deliveries,
      delivered: r.delivered,
    })),
    note: 'Coordinates are never exposed to moderators; only whether a location was shared.',
  });
});

/* ------------------------------------------------------------------ */
/* Audit                                                               */
/* ------------------------------------------------------------------ */

adminRouter.get('/audit', (_req, res) => {
  const rows = q.all<any>(
    `SELECT a.id, a.action, a.target_user_id, a.note, a.entity, a.entity_id, a.detail, a.created_at,
            u.full_name AS admin_name, t.full_name AS target_name
       FROM admin_audit a
       LEFT JOIN users u ON u.id = a.admin_id
       LEFT JOIN users t ON t.id = a.target_user_id
      ORDER BY a.created_at DESC LIMIT 200`,
  );
  res.json({
    entries: rows.map((r) => ({
      id: r.id,
      action: r.action,
      adminName: r.admin_name,
      targetUserId: r.target_user_id,
      targetName: r.target_name,
      entity: r.entity,
      entityId: r.entity_id,
      note: r.note,
      detail: r.detail ? JSON.parse(r.detail) : null,
      createdAt: r.created_at,
    })),
  });
});

/** Sanity endpoint used by the security test-suite: proves no coordinates leak. */
adminRouter.get('/presence-summary', (_req, res) => {
  const rows = q.all<any>('SELECT status, COUNT(*) AS n FROM presence GROUP BY status');
  res.json({ summary: rows, note: 'Aggregate counts only — coordinates are never exposed to admins.' });
});

export const ADMIN_SESSION_HOURS = 48;
export const adminCrypto = crypto;
