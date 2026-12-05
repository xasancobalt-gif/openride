/**
 * Reports, cases and appeals — the fair-investigation layer.
 *
 * Fairness rules this module implements:
 *   1. A report never changes an account's status. Only a moderator decision can.
 *   2. Urgent categories are triaged to the top of the queue with a shorter SLA.
 *   3. Missing evidence is not a reason to close a case; the case records what
 *      could and could not be verified.
 *   4. Reporting and final discipline are separate steps (`case_status` vs
 *      `sanctions`), so an emergency pause never doubles as a verdict.
 *   5. The respondent is only told about a case once a moderator decides the case
 *      is substantial enough to answer. This protects complainants from
 *      retaliatory mass-reporting and avoids alarming people over noise.
 *   6. Either side can appeal; appeals go to a human, with the decision logged.
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { nowIso, q } from '../db.js';
import { notify, publishToRole } from '../realtime.js';
import { rateLimit, requireAuth } from '../security.js';
import { addReportEvent, eventsForParticipant, newCaseRef, reportedPattern, reporterPattern, activeSanctions } from '../safety/enforcement.js';

export const reportsRouter = Router();

const CATEGORIES = [
  'harassment',
  'threats',
  'spam',
  'scam_fraud',
  'impersonation',
  'inappropriate_content',
  'discrimination',
  'location_misuse',
  'safety_risk',
  'false_reporting',
  'other',
] as const;

type Category = (typeof CATEGORIES)[number];

const LEGACY_REASON: Record<Category, string> = {
  harassment: 'harassment',
  threats: 'safety',
  spam: 'spam',
  scam_fraud: 'other',
  impersonation: 'fake_profile',
  inappropriate_content: 'inappropriate',
  discrimination: 'harassment',
  location_misuse: 'safety',
  safety_risk: 'safety',
  false_reporting: 'other',
  other: 'other',
};

const URGENT: Category[] = ['threats', 'safety_risk'];
const PRIORITY: Record<Category, number> = {
  threats: 100,
  safety_risk: 100,
  location_misuse: 70,
  impersonation: 60,
  harassment: 50,
  discrimination: 50,
  scam_fraud: 40,
  inappropriate_content: 30,
  spam: 20,
  false_reporting: 20,
  other: 10,
};

const evidenceItem = z.object({
  kind: z.enum(['text', 'image']),
  body: z.string().min(1).max(900_000),
});

const createSchema = z.object({
  userId: z.string().uuid(),
  category: z.enum(CATEGORIES).optional(),
  /** Legacy field kept so older clients keep working. */
  reason: z.enum(['harassment', 'spam', 'fake_profile', 'safety', 'inappropriate', 'other']).optional(),
  details: z.string().trim().max(4000).optional(),
  incidentAt: z.string().datetime().optional(),
  evidence: z.array(evidenceItem).max(3).optional(),
});

function legacyToCategory(reason: string): Category {
  switch (reason) {
    case 'harassment':
      return 'harassment';
    case 'spam':
      return 'spam';
    case 'fake_profile':
      return 'impersonation';
    case 'safety':
      return 'safety_risk';
    case 'inappropriate':
      return 'inappropriate_content';
    default:
      return 'other';
  }
}

reportsRouter.post(
  '/reports',
  requireAuth('rider', 'customer'),
  rateLimit({ bucket: 'reports', max: 10, windowMs: 60 * 60 * 1000, key: (req) => req.user!.id }),
  (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'validation_failed', message: 'Choose a category and describe what happened.' });
    }
    const { userId, details, incidentAt, evidence } = parsed.data;
    const category: Category = parsed.data.category ?? (parsed.data.reason ? legacyToCategory(parsed.data.reason) : 'other');
    if (userId === req.user!.id) return res.status(400).json({ error: 'cannot_report_self' });

    const target = q.get<any>("SELECT id, role, status FROM users WHERE id = ? AND status != 'deleted'", userId);
    if (!target) return res.status(404).json({ error: 'not_found' });

    // One open case per pair per week is enough to protect someone; more than that
    // is noise, and duplicating it would let a case be buried.
    const weekAgo = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
    const existing = q.get<any>(
      `SELECT id, case_ref, case_status FROM reports
        WHERE reporter_id = ? AND reported_id = ? AND created_at > ?
          AND case_status NOT LIKE 'resolved%'`,
      req.user!.id,
      userId,
      weekAgo,
    );
    if (existing) {
      return res.status(409).json({
        error: 'duplicate_report',
        message: `You already have an open case about this person (${existing.case_ref}). Add detail through the case thread instead of filing again.`,
        caseRef: existing.case_ref,
        caseId: existing.id,
      });
    }

    const id = crypto.randomUUID();
    const caseRef = newCaseRef();
    const ts = nowIso();
    const severity = URGENT.includes(category) ? 'critical' : category === 'location_misuse' || category === 'impersonation' ? 'urgent' : 'normal';
    const slaHours = severity === 'critical' ? 4 : severity === 'urgent' ? 24 : 72;

    q.run(
      `INSERT INTO reports (id, reporter_id, reported_id, reason, details, status, created_at, case_ref, category,
                            incident_at, severity, case_status, priority, slack_due_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
      id,
      req.user!.id,
      userId,
      LEGACY_REASON[category],
      details || null,
      ts,
      caseRef,
      category,
      incidentAt ?? null,
      severity,
      PRIORITY[category],
      new Date(Date.now() + slaHours * 3600 * 1000).toISOString(),
      ts,
    );

    if (evidence?.length) {
      for (const item of evidence) {
        q.run(
          `INSERT INTO report_evidence (id, report_id, kind, body, sha256, bytes, uploaded_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          crypto.randomUUID(),
          id,
          item.kind,
          item.body,
          crypto.createHash('sha256').update(item.body).digest('hex'),
          Buffer.byteLength(item.body, 'utf8'),
          req.user!.id,
          ts,
        );
      }
      addReportEvent({ reportId: id, kind: 'evidence', actorId: req.user!.id, actorRole: req.user!.role, body: `${evidence.length} evidence item(s) attached`, visibility: 'internal' });
    }

    addReportEvent({
      reportId: id,
      kind: 'created',
      actorId: req.user!.id,
      actorRole: req.user!.role,
      body: 'Case opened.',
      visibility: 'reporter',
    });
    addReportEvent({
      reportId: id,
      kind: 'triaged',
      actorRole: 'system',
      body: `Auto-triaged as ${severity}; first review target ${slaHours}h. No account action has been taken.`,
      visibility: 'internal',
    });

    // Notify moderators (never the reported user at this stage).
    publishToRole('admin', 'moderation:case', { caseId: id, caseRef, severity, category });

    res.status(201).json({
      id,
      caseRef,
      caseStatus: 'open',
      severity,
      reviewTarget: new Date(Date.now() + slaHours * 3600 * 1000).toISOString(),
      message:
        'Your report is filed. Filing a report does not suspend anyone — a moderator reviews it. You can track the case and appeal a decision.',
      next: 'Track this case under Safety → My reports.',
    });
  },
);

/* ------------------------------------------------------------------ */
/* Reporter view                                                       */
/* ------------------------------------------------------------------ */

function caseForParticipant(id: string, userId: string) {
  return q.get<any>(
    `SELECT * FROM reports WHERE id = ? AND (reporter_id = ? OR reported_id = ?)`,
    id,
    userId,
    userId,
  );
}

reportsRouter.get('/reports/mine', requireAuth('rider', 'customer'), (req, res) => {
  const rows = q.all<any>(
    `SELECT r.*, u.full_name AS reported_name, u.avatar_url AS reported_avatar, u.role AS reported_role
       FROM reports r JOIN users u ON u.id = r.reported_id
      WHERE r.reporter_id = ? ORDER BY r.created_at DESC LIMIT 100`,
    req.user!.id,
  );
  res.json({
    reports: rows.map((r) => ({
      id: r.id,
      caseRef: r.case_ref,
      category: r.category ?? r.reason,
      status: r.case_status,
      severity: r.severity,
      createdAt: r.created_at,
      reviewTarget: r.slack_due_at,
      responded: !!r.respondent_response,
      about: { id: r.reported_id, fullName: r.reported_name, avatarUrl: r.reported_avatar, role: r.reported_role },
      canAppeal: r.case_status === 'resolved_dismissed',
      resolution: r.case_status?.startsWith('resolved') ? r.resolution : null,
    })),
  });
});

/** Cases where I am the reported party — only those a moderator asked me about. */
reportsRouter.get('/reports/against-me', requireAuth('rider', 'customer'), (req, res) => {
  const rows = q.all<any>(
    `SELECT r.id, r.case_ref, r.category, r.case_status, r.severity, r.created_at, r.respondent_notified_at,
            r.respondent_response, r.case_status AS status
       FROM reports r
      WHERE r.reported_id = ? AND r.respondent_notified_at IS NOT NULL
      ORDER BY r.created_at DESC LIMIT 50`,
    req.user!.id,
  );
  const sanctions = activeSanctions(req.user!.id).map((s) => ({
    id: s.id,
    kind: s.kind,
    reason: s.reason,
    startsAt: s.starts_at,
    endsAt: s.ends_at,
    appeal: q.get<any>(
      "SELECT id, status, created_at FROM appeals WHERE user_id = ? AND subject_type = 'sanction' AND subject_id = ? ORDER BY created_at DESC LIMIT 1",
      req.user!.id,
      s.id,
    ) ?? null,
  }));
  res.json({
    cases: rows.map((r) => ({
      id: r.id,
      caseRef: r.case_ref,
      category: r.category,
      status: r.case_status,
      severity: r.severity,
      createdAt: r.created_at,
      notifiedAt: r.respondent_notified_at,
      myResponse: r.respondent_response,
    })),
    sanctions,
  });
});

/** Facts a user can see about their own reporting footprint — transparency, not judgement. */
reportsRouter.get('/reports/context', requireAuth('rider', 'customer'), (req, res) => {
  res.json({
    myReporting: reporterPattern(req.user!.id),
    reportedAgainstMe: reportedPattern(req.user!.id),
    note: 'Counts only. Pattern indicators are reviewed by a human before any action.',
  });
});

reportsRouter.get('/reports/:id', requireAuth('rider', 'customer'), (req, res) => {
  const row = caseForParticipant(req.params.id, req.user!.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const isReporter = row.reporter_id === req.user!.id;
  // A respondent only learns about a case once a moderator has asked them to respond.
  if (!isReporter && !row.respondent_notified_at) {
    return res.status(404).json({ error: 'not_found' });
  }
  const otherId = isReporter ? row.reported_id : row.reporter_id;
  const other = q.get<any>('SELECT id, full_name, avatar_url, role FROM users WHERE id = ?', otherId);
  const events = eventsForParticipant(row.id, isReporter ? 'reporter' : 'respondent');
  const myAppeal = q.get<any>(
    "SELECT id, status, created_at, decision_note FROM appeals WHERE user_id = ? AND subject_type = 'report' AND subject_id = ? ORDER BY created_at DESC LIMIT 1",
    req.user!.id,
    row.id,
  );
  res.json({
    id: row.id,
    caseRef: row.case_ref,
    category: row.category ?? row.reason,
    severity: row.severity,
    status: row.case_status,
    createdAt: row.created_at,
    incidentAt: row.incident_at,
    reviewTarget: row.slack_due_at,
    role: isReporter ? 'reporter' : 'respondent',
    about: other
      ? { id: other.id, fullName: other.full_name, avatarUrl: other.avatar_url, role: other.role }
      : { id: otherId, fullName: 'Deleted user', avatarUrl: null, role: 'unknown' },
    details: isReporter ? row.details : null,
    myResponse: isReporter ? null : row.respondent_response,
    canRespond: !isReporter && !!row.respondent_notified_at && !row.respondent_response && !row.case_status.startsWith('resolved'),
    resolution: row.case_status.startsWith('resolved') ? row.resolution : null,
    timeline: events.map((e) => ({ kind: e.kind, body: e.body, at: e.created_at })),
    appeal: myAppeal ? { id: myAppeal.id, status: myAppeal.status, createdAt: myAppeal.created_at, decisionNote: myAppeal.decision_note } : null,
    canAppeal:
      !myAppeal &&
      ((isReporter && row.case_status === 'resolved_dismissed') ||
        (!isReporter && row.case_status === 'resolved_actioned')),
  });
});

reportsRouter.post('/reports/:id/respond', requireAuth('rider', 'customer'), rateLimit({ bucket: 'case-respond', max: 6, windowMs: 60 * 60 * 1000 }), (req, res) => {
  const parsed = z.object({ body: z.string().trim().min(20).max(2000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed', message: 'Write at least 20 characters.' });
  const row = q.get<any>('SELECT * FROM reports WHERE id = ? AND reported_id = ?', req.params.id, req.user!.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!row.respondent_notified_at) {
    return res.status(403).json({ error: 'not_open_for_response', message: 'A moderator has not asked you to respond to this case.' });
  }
  if (row.respondent_response) return res.status(409).json({ error: 'already_responded', message: 'You already responded to this case.' });
  if (row.case_status.startsWith('resolved')) return res.status(409).json({ error: 'case_closed' });
  q.run(
    "UPDATE reports SET respondent_response = ?, respondent_responded_at = ?, case_status = 'investigating', updated_at = ? WHERE id = ?",
    parsed.data.body,
    nowIso(),
    nowIso(),
    row.id,
  );
  addReportEvent({ reportId: row.id, kind: 'respondent_reply', actorId: req.user!.id, actorRole: req.user!.role, body: parsed.data.body, visibility: 'reporter' });
  publishToRole('admin', 'moderation:case', { caseId: row.id, caseRef: row.case_ref, event: 'respondent_reply' });
  notify({
    userId: row.reporter_id,
    type: 'case',
    title: `Case ${row.case_ref}: the other person responded`,
    body: 'A moderator will weigh both accounts. You can read the response in your case thread.',
    data: { reportId: row.id },
    respectPreference: null,
  });
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Appeals                                                             */
/* ------------------------------------------------------------------ */

reportsRouter.post('/reports/:id/appeal', requireAuth('rider', 'customer'), rateLimit({ bucket: 'case-appeal', max: 4, windowMs: 24 * 60 * 60 * 1000 }), (req, res) => {
  const parsed = z.object({ body: z.string().trim().min(20).max(1500) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed', message: 'Explain why the decision should be reviewed (min 20 characters).' });
  const row = caseForParticipant(req.params.id, req.user!.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!row.case_status.startsWith('resolved')) {
    return res.status(409).json({ error: 'not_resolved', message: 'This case is still open — no decision to appeal yet.' });
  }
  const open = q.get(
    "SELECT 1 FROM appeals WHERE user_id = ? AND subject_type = 'report' AND subject_id = ? AND status = 'open'",
    req.user!.id,
    row.id,
  );
  if (open) return res.status(409).json({ error: 'appeal_open', message: 'Your appeal is already in the queue.' });
  const id = crypto.randomUUID();
  q.run(
    `INSERT INTO appeals (id, user_id, subject_type, subject_id, body, status, created_at)
     VALUES (?, ?, 'report', ?, ?, 'open', ?)`,
    id,
    req.user!.id,
    row.id,
    parsed.data.body,
    nowIso(),
  );
  addReportEvent({ reportId: row.id, kind: 'appeal', actorId: req.user!.id, actorRole: req.user!.role, body: parsed.data.body, visibility: 'all' });
  q.run("UPDATE reports SET case_status = 'appealed', updated_at = ? WHERE id = ?", nowIso(), row.id);
  publishToRole('admin', 'moderation:case', { caseId: row.id, caseRef: row.case_ref, event: 'appeal' });
  res.status(201).json({ ok: true, appealId: id, message: 'Appeal filed. A moderator will review it; you will be notified of the outcome.' });
});

reportsRouter.post('/sanctions/:id/appeal', requireAuth('rider', 'customer'), rateLimit({ bucket: 'sanction-appeal', max: 4, windowMs: 24 * 60 * 60 * 1000 }), (req, res) => {
  const parsed = z.object({ body: z.string().trim().min(20).max(1500) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed', message: 'Explain your appeal in at least 20 characters.' });
  const sanction = q.get<any>('SELECT * FROM sanctions WHERE id = ? AND user_id = ?', req.params.id, req.user!.id);
  if (!sanction) return res.status(404).json({ error: 'not_found' });
  const open = q.get(
    "SELECT 1 FROM appeals WHERE user_id = ? AND subject_type = 'sanction' AND subject_id = ? AND status = 'open'",
    req.user!.id,
    sanction.id,
  );
  if (open) return res.status(409).json({ error: 'appeal_open', message: 'Your appeal is already in the queue.' });
  const id = crypto.randomUUID();
  q.run(
    `INSERT INTO appeals (id, user_id, subject_type, subject_id, body, status, created_at)
     VALUES (?, ?, 'sanction', ?, ?, 'open', ?)`,
    id,
    req.user!.id,
    sanction.id,
    parsed.data.body,
    nowIso(),
  );
  publishToRole('admin', 'moderation:case', { event: 'sanction_appeal', sanctionId: sanction.id });
  res.status(201).json({ ok: true, appealId: id });
});

