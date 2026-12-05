/**
 * Verification API — Levels 1–3, plus the appeal path.
 *
 * Nothing here awards a badge automatically except the contact-code check, which
 * the account owner performs themselves. Identity and eligibility always end in a
 * human decision (or a provider decision that the operator configured).
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../env.js';
import { nowIso, q } from '../db.js';
import { notify } from '../realtime.js';
import { rateLimit, requireAuth } from '../security.js';
import { deliver } from '../safety/delivery.js';
import {
  confirmContactCode,
  getVerification,
  issueContactCode,
  reviewVerification,
  submitEligibility,
  submitIdentity,
  verificationSummary,
} from '../safety/verification.js';

export const verificationRouter = Router();

const DOCUMENT_TYPES = ['driving_licence', 'aadhaar', 'passport', 'voter_id', 'other'] as const;

verificationRouter.get('/verification', requireAuth('rider', 'customer'), (req, res) => {
  const userId = req.user!.id;
  const summary = verificationSummary(userId);
  const rows = q.all<any>('SELECT * FROM verifications WHERE user_id = ?', userId);
  const events = q.all<any>(
    `SELECT e.status, e.created_at, e.actor_role, e.note
       FROM verification_events e JOIN verifications v ON v.id = e.verification_id
      WHERE v.user_id = ? ORDER BY e.created_at DESC LIMIT 20`,
    userId,
  );
  const appeals = q.all<any>(
    `SELECT id, subject_type, subject_id, status, created_at, decided_at, decision_note
       FROM appeals WHERE user_id = ? ORDER BY created_at DESC LIMIT 10`,
    userId,
  );
  res.json({
    summary,
    records: rows.map((r) => ({
      kind: r.kind,
      status: r.status,
      method: r.method,
      maskedRef: r.masked_ref,
      submittedAt: r.submitted_at,
      verifiedAt: r.verified_at,
      expiresAt: r.expires_at,
      reviewNote: r.status === 'rejected' ? r.review_note : null,
      provider: r.provider,
    })),
    events: events.map((e) => ({ status: e.status, at: e.created_at, by: e.actor_role, note: e.note })),
    appeals: appeals.map((a) => ({
      id: a.id,
      subjectType: a.subject_type,
      status: a.status,
      createdAt: a.created_at,
      decidedAt: a.decided_at,
      decisionNote: a.decision_note,
    })),
    providerLabel: env.VERIFICATION_PROVIDER === 'webhook' && env.VERIFICATION_WEBHOOK_URL ? env.SAFETY_WEBHOOK_NAME : 'Manual moderator review',
    identityValidMonths: env.IDENTITY_VALID_MONTHS,
  });
});

/* --------------------------- Level 1: contacts --------------------------- */

const contactSchema = z.object({ kind: z.enum(['email', 'phone']) });

verificationRouter.post(
  '/verification/contact/start',
  requireAuth('rider', 'customer'),
  rateLimit({ bucket: 'verify-code', max: 6, windowMs: 15 * 60 * 1000, key: (req) => req.user!.id }),
  async (req, res) => {
    const parsed = contactSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'validation_failed' });
    const issued = issueContactCode(req.user!.id, parsed.data.kind);
    if (!issued.ok) {
      return res.status(400).json({
        error: 'missing_destination',
        message: parsed.data.kind === 'email' ? 'Add an email address to your account first.' : 'Add a mobile number to your account first.',
      });
    }
    const delivery = await deliver({
      userId: req.user!.id,
      channel: parsed.data.kind === 'email' ? 'email' : 'sms',
      template: 'verification_code',
      subject: 'Your OpenRide verification code',
      body: `Your OpenRide verification code is ${issued.code}. It expires in 10 minutes. If you did not request this, ignore this message.`,
      destination: parsed.data.kind === 'email' ? req.user!.email : req.user!.phone,
    });
    res.json({
      ok: true,
      maskedDestination: issued.destination,
      expiresAt: issued.expiresAt,
      delivery: { channel: delivery.channel, status: delivery.status, error: delivery.error },
      // Demo installs have no gateway; the code is returned so the flow is testable.
      // This is impossible to enable silently: it requires DEMO_MODE=1.
      demoCode: env.DEMO_MODE ? issued.code : undefined,
    });
  },
);

verificationRouter.post(
  '/verification/contact/confirm',
  requireAuth('rider', 'customer'),
  rateLimit({ bucket: 'verify-confirm', max: 20, windowMs: 15 * 60 * 1000, key: (req) => req.user!.id }),
  (req, res) => {
    const parsed = z.object({ kind: z.enum(['email', 'phone']), code: z.string().trim().min(4).max(8) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'validation_failed' });
    const result = confirmContactCode(req.user!.id, parsed.data.kind, parsed.data.code);
    if (!result.ok) {
      const messages: Record<string, string> = {
        invalid: 'That code does not match. Check the digits and try again.',
        expired: 'That code expired. Request a new one.',
        no_code: 'Request a new code first.',
        too_many_attempts: 'Too many attempts. Request a new code.',
      };
      return res.status(400).json({ error: result.error, message: messages[result.error] || 'Verification failed.' });
    }
    notify({
      userId: req.user!.id,
      type: 'verification',
      title: 'Contact verified',
      body: `Your ${parsed.data.kind} is now verified (Level 1).`,
    });
    res.json({ ok: true, summary: verificationSummary(req.user!.id) });
  },
);

/* ------------------------- Level 2: identity ---------------------------- */

verificationRouter.post(
  '/verification/identity',
  requireAuth('rider', 'customer'),
  rateLimit({ bucket: 'verify-identity', max: 4, windowMs: 60 * 60 * 1000, key: (req) => req.user!.id }),
  async (req, res) => {
    const parsed = z
      .object({ documentType: z.enum(DOCUMENT_TYPES), last4: z.string().trim().regex(/^[A-Za-z0-9]{4}$/) })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_failed',
        message: 'Choose a document type and enter its last four characters. Do not send a photo or the full number.',
      });
    }
    const existing = getVerification(req.user!.id, 'identity');
    if (existing?.status === 'pending') {
      return res.status(409).json({ error: 'already_pending', message: 'Your identity review is already in progress.' });
    }
    const v = await submitIdentity(req.user!.id, parsed.data);
    res.status(201).json({
      ok: true,
      status: v.status,
      message:
        v.status === 'verified'
          ? 'Identity verified.'
          : 'Received. A human moderator reviews identity requests — usually within two working days.',
      summary: verificationSummary(req.user!.id),
    });
  },
);

/* --------------------- Level 3: WomenConnect eligibility ----------------- */

verificationRouter.post(
  '/verification/womenconnect',
  requireAuth('rider'),
  rateLimit({ bucket: 'verify-eligibility', max: 4, windowMs: 60 * 60 * 1000, key: (req) => req.user!.id }),
  async (req, res) => {
    const parsed = z.object({ attestation: z.string().trim().min(20).max(500) }).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'validation_failed',
        message: 'Describe how you would like moderators to confirm eligibility (at least 20 characters).',
      });
    }
    const result = await submitEligibility(req.user!.id, parsed.data);
    if (!result.ok) {
      return res.status(403).json({
        error: 'identity_required',
        message: 'Complete identity verification (Level 2) before requesting WomenConnect eligibility.',
      });
    }
    res.status(201).json({
      ok: true,
      status: result.verification.status,
      message: 'Submitted for private human review. You will be notified when a decision is made.',
      summary: verificationSummary(req.user!.id),
    });
  },
);

/* ------------------------------- appeals -------------------------------- */

verificationRouter.post(
  '/verification/appeal',
  requireAuth('rider', 'customer'),
  rateLimit({ bucket: 'verification-appeal', max: 4, windowMs: 24 * 60 * 60 * 1000, key: (req) => req.user!.id }),
  (req, res) => {
    const parsed = z
      .object({ kind: z.enum(['identity', 'womenconnect']), body: z.string().trim().min(20).max(1000) })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'validation_failed', message: 'Explain your situation in at least 20 characters.' });
    }
    const record = getVerification(req.user!.id, parsed.data.kind);
    if (!record) return res.status(404).json({ error: 'not_found' });
    if (!['rejected', 'revoked', 'expired'].includes(record.status)) {
      return res.status(409).json({ error: 'not_appealable', message: 'There is no negative decision to appeal for this verification.' });
    }
    const open = q.get(
      "SELECT 1 FROM appeals WHERE user_id = ? AND subject_type = 'verification' AND subject_id = ? AND status = 'open'",
      req.user!.id,
      record.id,
    );
    if (open) return res.status(409).json({ error: 'appeal_open', message: 'You already have an open appeal for this decision.' });

    const id = crypto.randomUUID();
    q.run(
      `INSERT INTO appeals (id, user_id, subject_type, subject_id, body, status, created_at)
       VALUES (?, ?, 'verification', ?, ?, 'open', ?)`,
      id,
      req.user!.id,
      record.id,
      parsed.data.body,
      nowIso(),
    );
    res.status(201).json({ ok: true, appealId: id, message: 'Appeal received. A moderator will review it.' });
  },
);

/** Exposed for the moderation UI: the review queue itself lives in admin.ts. */
export { reviewVerification };
