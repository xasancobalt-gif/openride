/**
 * Safety API: trusted contacts, emergency SOS, safety check-ins and voluntary
 * location sharing.
 *
 * Honesty rules enforced by this module (and asserted in the test suite):
 *   * SOS never claims police/ambulance contact — there is no such integration.
 *     It shows exactly which contacts were notified and what the gateway reported.
 *   * If no delivery gateway is configured, deliveries are recorded as
 *     `not_configured` and the UI says the contact was *not* reached.
 *   * A missed check-in is reported as a missed check-in, never as an emergency.
 *   * Locations inside SOS/check-in/share records are latest-only and are wiped
 *     when the event ends. No trails are stored.
 *   * Trusted contacts are private: no endpoint exposes them to anyone else,
 *     including moderators.
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../env.js';
import { db, nowIso, q } from '../db.js';
import { notify, publishToUser } from '../realtime.js';
import { rateLimit, requireAuth } from '../security.js';
import { deliver, gatewayConfigured, gatewayName, maskDestination, type DeliveryStatus } from '../safety/delivery.js';
import { activeSanctions } from '../safety/enforcement.js';

export const safetyRouter = Router();

const MAX_CONTACTS = 5;
const MAX_SHARE_MINUTES = 24 * 60;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function contactsFor(userId: string, onlyActive = true) {
  return q.all<any>(
    `SELECT * FROM trusted_contacts WHERE user_id = ?${onlyActive ? ' AND active = 1' : ''} ORDER BY created_at ASC`,
    userId,
  );
}

export function serializeContact(c: any) {
  return {
    id: c.id,
    name: c.name,
    relationship: c.relationship,
    channel: c.channel,
    phoneMasked: maskDestination(c.phone),
    emailMasked: maskDestination(c.email),
    verified: !!c.verified_at,
    verifiedAt: c.verified_at,
    notifySos: !!c.notify_sos,
    notifyCheckin: !!c.notify_checkin,
    canSeeLocation: !!c.can_see_location,
    active: !!c.active,
    createdAt: c.created_at,
  };
}

function normalizePhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return `+${digits.slice(1).replace(/\D/g, '')}`;
  if (digits.length === 10) return `+91${digits}`;
  return digits;
}

function hashChallenge(contactId: string, code: string) {
  return crypto.createHash('sha256').update(`${contactId}:${code}:openride-contact`).digest('hex');
}

function activeSosFor(userId: string) {
  return q.get<any>("SELECT * FROM sos_events WHERE user_id = ? AND status = 'active' ORDER BY triggered_at DESC LIMIT 1", userId);
}

function serializeSos(row: any, includeLocation: boolean) {
  return {
    id: row.id,
    status: row.status,
    triggeredAt: row.triggered_at,
    cancelledAt: row.cancelled_at,
    resolvedAt: row.resolved_at,
    shareLocation: !!row.share_location,
    position: includeLocation && row.lat != null && row.lng != null ? { lat: row.lat, lng: row.lng } : null,
    accuracyM: includeLocation ? row.accuracy_m : null,
    source: row.source,
    locationUpdatedAt: row.location_updated_at,
    note: row.note,
  };
}

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

safetyRouter.get('/safety', requireAuth('rider', 'customer'), (req, res) => {
  const userId = req.user!.id;
  const contacts = contactsFor(userId, false);
  const sos = activeSosFor(userId);
  const checkin = q.get<any>("SELECT * FROM safety_checkins WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1", userId);
  const share = q.get<any>("SELECT * FROM location_shares WHERE user_id = ? AND status = 'active' AND share_until > ?", userId, nowIso());
  const recentSos = q.all<any>(
    'SELECT id, status, triggered_at, cancelled_at, resolved_at FROM sos_events WHERE user_id = ? ORDER BY triggered_at DESC LIMIT 5',
    userId,
  );
  const sanctions = activeSanctions(userId).map((s) => ({ kind: s.kind, reason: s.reason, endsAt: s.ends_at }));
  const openCases = q.get<any>(
    "SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND case_status NOT LIKE 'resolved%'",
    userId,
  )!.n;

  res.json({
    emergency: {
      number: env.EMERGENCY_NUMBER,
      /** The UI must not claim any of these are automatic. */
      integrations: { emergencyServices: false, police: false, ambulance: false },
    },
    delivery: { configured: gatewayConfigured(), label: gatewayName() },
    contacts: contacts.map(serializeContact),
    activeSos: sos ? serializeSos(sos, true) : null,
    recentSos: recentSos.map((r) => ({
      id: r.id,
      status: r.status,
      triggeredAt: r.triggered_at,
      cancelledAt: r.cancelled_at,
      resolvedAt: r.resolved_at,
    })),
    checkin: checkin
      ? {
          id: checkin.id,
          label: checkin.label,
          intervalMinutes: checkin.interval_minutes,
          dueAt: checkin.due_at,
          status: checkin.status,
          contactIds: JSON.parse(checkin.contact_ids || '[]'),
        }
      : null,
    locationShare: share ? { id: share.id, until: share.share_until } : null,
    sanctions,
    openCases,
    preferences: (() => {
      const p = q.get<any>('SELECT sos_share_location, sos_share_minutes, notif_safety FROM preferences WHERE user_id = ?', userId);
      return { sosShareLocation: !!p?.sos_share_location, sosShareMinutes: p?.sos_share_minutes ?? 60, notifSafety: !!p?.notif_safety };
    })(),
  });
});

/* ------------------------------------------------------------------ */
/* Trusted contacts                                                    */
/* ------------------------------------------------------------------ */

const contactBase = z.object({
    name: z.string().trim().min(2).max(60),
    relationship: z.string().trim().max(40).optional(),
    phone: z.string().trim().max(20).optional(),
    email: z.string().trim().max(120).optional(),
    channel: z.enum(['sms', 'email', 'inapp']).default('inapp'),
    notifySos: z.boolean().default(true),
    notifyCheckin: z.boolean().default(true),
  canSeeLocation: z.boolean().default(true),
});

const contactInput = contactBase.refine((v) => !!(v.phone || v.email) || v.channel === 'inapp', {
  message: 'Add a mobile number or an email for this contact.',
});

safetyRouter.post('/safety/contacts', requireAuth('rider', 'customer'), rateLimit({ bucket: 'contacts', max: 30, windowMs: 60 * 60 * 1000 }), (req, res) => {
  const parsed = contactInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed', message: parsed.error.issues[0]?.message || 'Check the contact details.' });
  const existing = contactsFor(req.user!.id, false);
  if (existing.length >= MAX_CONTACTS) {
    return res.status(409).json({ error: 'contact_limit', message: `You can store up to ${MAX_CONTACTS} trusted contacts.` });
  }
  const v = parsed.data;
  const id = crypto.randomUUID();
  const ts = nowIso();
  q.run(
    `INSERT INTO trusted_contacts (id, user_id, name, relationship, phone, email, channel, notify_sos, notify_checkin,
                                   can_see_location, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    id,
    req.user!.id,
    v.name,
    v.relationship ?? null,
    v.phone ? normalizePhone(v.phone) : null,
    v.email || null,
    v.channel,
    v.notifySos ? 1 : 0,
    v.notifyCheckin ? 1 : 0,
    v.canSeeLocation ? 1 : 0,
    ts,
    ts,
  );
  res.status(201).json({ contact: serializeContact(q.get<any>('SELECT * FROM trusted_contacts WHERE id = ?', id)) });
});

safetyRouter.patch('/safety/contacts/:id', requireAuth('rider', 'customer'), (req, res) => {
  const parsed = contactBase.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed' });
  const row = q.get<any>('SELECT * FROM trusted_contacts WHERE id = ? AND user_id = ?', req.params.id, req.user!.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const v = parsed.data;
  const sets: string[] = [];
  const values: any[] = [];
  const push = (col: string, value: any) => {
    sets.push(`${col} = ?`);
    values.push(value);
  };
  if (v.name !== undefined) push('name', v.name);
  if (v.relationship !== undefined) push('relationship', v.relationship);
  if (v.phone !== undefined) push('phone', v.phone ? normalizePhone(v.phone) : null);
  if (v.email !== undefined) push('email', v.email || null);
  if (v.channel !== undefined) push('channel', v.channel);
  if (v.notifySos !== undefined) push('notify_sos', v.notifySos ? 1 : 0);
  if (v.notifyCheckin !== undefined) push('notify_checkin', v.notifyCheckin ? 1 : 0);
  if (v.canSeeLocation !== undefined) push('can_see_location', v.canSeeLocation ? 1 : 0);
  if (!sets.length) return res.status(400).json({ error: 'nothing_to_update' });
  push('updated_at', nowIso());
  values.push(req.params.id, req.user!.id);
  q.run(`UPDATE trusted_contacts SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`, ...values);
  res.json({ contact: serializeContact(q.get<any>('SELECT * FROM trusted_contacts WHERE id = ?', req.params.id)) });
});

safetyRouter.delete('/safety/contacts/:id', requireAuth('rider', 'customer'), (req, res) => {
  const row = q.get<any>('SELECT * FROM trusted_contacts WHERE id = ? AND user_id = ?', req.params.id, req.user!.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  q.run('UPDATE trusted_contacts SET active = 0, revoked_at = ?, updated_at = ? WHERE id = ?', nowIso(), nowIso(), row.id);
  res.json({ ok: true });
});

/** Ownership verification of a contact. Code delivery uses the same honest gateway. */
safetyRouter.post(
  '/safety/contacts/:id/verify',
  requireAuth('rider', 'customer'),
  rateLimit({ bucket: 'contact-verify', max: 10, windowMs: 60 * 60 * 1000 }),
  async (req, res) => {
    const row = q.get<any>('SELECT * FROM trusted_contacts WHERE id = ? AND user_id = ? AND active = 1', req.params.id, req.user!.id);
    if (!row) return res.status(404).json({ error: 'not_found' });
    const destination = row.channel === 'email' ? row.email : row.phone;
    if (!destination) {
      return res.status(400).json({
        error: 'no_destination',
        message: 'This contact has no phone number or email, so ownership cannot be confirmed.',
      });
    }
    q.run('DELETE FROM contact_challenges WHERE contact_id = ? AND consumed_at IS NULL', row.id);
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    q.run(
      `INSERT INTO contact_challenges (id, contact_id, user_id, code_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      row.id,
      req.user!.id,
      hashChallenge(row.id, code),
      new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      nowIso(),
    );
    const delivery = await deliver({
      userId: req.user!.id,
      contactId: row.id,
      channel: row.channel === 'email' ? 'email' : 'sms',
      template: 'contact_verification',
      subject: 'Confirm you are an OpenRide trusted contact',
      body: `Someone added you as an OpenRide trusted contact. Confirm with code ${code}, valid for 10 minutes. If this was not expected, ignore this message.`,
      destination,
    });
    res.json({
      ok: true,
      delivery: { channel: delivery.channel, status: delivery.status, error: delivery.error },
      demoCode: env.DEMO_MODE ? code : undefined,
    });
  },
);

safetyRouter.post('/safety/contacts/:id/confirm', requireAuth('rider', 'customer'), (req, res) => {
  const parsed = z.object({ code: z.string().trim().min(4).max(8) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed' });
  const row = q.get<any>('SELECT * FROM trusted_contacts WHERE id = ? AND user_id = ?', req.params.id, req.user!.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const challenge = q.get<any>(
    'SELECT * FROM contact_challenges WHERE contact_id = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1',
    row.id,
  );
  if (!challenge) return res.status(400).json({ error: 'no_challenge', message: 'Start verification first.' });
  if (new Date(challenge.expires_at).getTime() < Date.now()) {
    return res.status(400).json({ error: 'expired', message: 'That code expired. Send a new one.' });
  }
  if (challenge.attempts >= 5) return res.status(429).json({ error: 'too_many_attempts' });
  if (challenge.code_hash !== hashChallenge(row.id, parsed.data.code.trim())) {
    q.run('UPDATE contact_challenges SET attempts = attempts + 1 WHERE id = ?', challenge.id);
    return res.status(400).json({ error: 'invalid_code', message: 'That code does not match.' });
  }
  q.run('UPDATE contact_challenges SET consumed_at = ? WHERE id = ?', nowIso(), challenge.id);
  q.run(
    "UPDATE trusted_contacts SET verified_at = ?, verification_method = 'code', updated_at = ? WHERE id = ?",
    nowIso(),
    nowIso(),
    row.id,
  );
  res.json({ ok: true, contact: serializeContact(q.get<any>('SELECT * FROM trusted_contacts WHERE id = ?', row.id)) });
});

/* ------------------------------------------------------------------ */
/* Emergency SOS                                                       */
/* ------------------------------------------------------------------ */

const sosSchema = z.object({
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  accuracyM: z.number().min(0).max(100000).nullable().optional(),
  source: z.enum(['gps', 'demo', 'none']).default('gps'),
  shareLocation: z.boolean().default(true),
  note: z.string().trim().max(280).optional(),
});

safetyRouter.post(
  '/safety/sos',
  requireAuth('rider', 'customer'),
  rateLimit({ bucket: 'sos', max: 6, windowMs: 60 * 60 * 1000, key: (req) => req.user!.id }),
  async (req, res) => {
    const parsed = sosSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'validation_failed' });
    const existing = activeSosFor(req.user!.id);
    if (existing) {
      return res.status(200).json({ event: serializeSos(existing, true), alreadyActive: true });
    }
    const v = parsed.data;
    const hasCoords = typeof v.lat === 'number' && typeof v.lng === 'number';
    const shareLocation = v.shareLocation && hasCoords;
    const user = q.get<any>('SELECT full_name FROM users WHERE id = ?', req.user!.id)!;
    const id = crypto.randomUUID();
    const ts = nowIso();
    q.run(
      `INSERT INTO sos_events (id, user_id, status, triggered_at, share_location, lat, lng, accuracy_m, source,
                               location_updated_at, note, panic)
       VALUES (?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      id,
      req.user!.id,
      ts,
      shareLocation ? 1 : 0,
      shareLocation ? v.lat : null,
      shareLocation ? v.lng : null,
      shareLocation ? v.accuracyM ?? null : null,
      shareLocation ? v.source : 'none',
      shareLocation ? ts : null,
      v.note ?? null,
    );

    const contacts = contactsFor(req.user!.id).filter((c) => c.notify_sos);
    const deliveryResults: any[] = [];
    for (const contact of contacts) {
      const destination = contact.channel === 'email' ? contact.email : contact.channel === 'sms' ? contact.phone : null;
      const locationLine =
        shareLocation && contact.can_see_location
          ? `Their last shared position: https://www.openstreetmap.org/?mlat=${v.lat!.toFixed(5)}&mlon=${v.lng!.toFixed(5)}#map=16/${v.lat!.toFixed(5)}/${v.lng!.toFixed(5)} (accuracy: ${Math.round(v.accuracyM ?? 0)} m, updated ${ts}).`
          : 'They have not shared their location with you.';
      const body = `EMERGENCY ALERT from ${user.full_name} via OpenRide at ${ts}. ${locationLine} This is an automated alert — OpenRide has not contacted emergency services. Try to reach them directly${env.EMERGENCY_NUMBER ? `; local emergency number: ${env.EMERGENCY_NUMBER}` : ''}.`;
      const result = await deliver({
        userId: req.user!.id,
        contactId: contact.id,
        channel: contact.channel,
        template: 'sos',
        subject: 'OpenRide emergency alert',
        body,
        destination,
        sosEventId: id,
      });
      deliveryResults.push({
        contactId: contact.id,
        contactName: contact.name,
        channel: contact.channel,
        destination: maskDestination(destination),
        status: result.status as DeliveryStatus,
        error: result.error,
      });
    }

    notify({
      userId: req.user!.id,
      type: 'safety',
      title: 'Emergency alert created',
      body:
        contacts.length === 0
          ? 'No trusted contacts are configured, so nobody was notified. Call emergency services directly.'
          : `Notified ${contacts.length} trusted contact${contacts.length === 1 ? '' : 's'} through ${gatewayConfigured() ? gatewayName() : 'no configured gateway'}.`,
      data: { sosEventId: id },
    });

    res.status(201).json({
      event: serializeSos(q.get<any>('SELECT * FROM sos_events WHERE id = ?', id), true),
      deliveries: deliveryResults,
      contactsNotified: deliveryResults.filter((d) => d.status === 'sent').length,
      contactsConfigured: contacts.length,
      deliveryConfigured: gatewayConfigured(),
      emergencyNumber: env.EMERGENCY_NUMBER,
      disclaimer:
        'OpenRide has not contacted police or emergency services. This alert only reaches the trusted contacts you configured, through the channels your instance has set up.',
    });
  },
);

safetyRouter.get('/safety/sos/active', requireAuth('rider', 'customer'), (req, res) => {
  const row = activeSosFor(req.user!.id);
  res.json({ event: row ? serializeSos(row, true) : null });
});

safetyRouter.post('/safety/sos/:id/location', requireAuth('rider', 'customer'), (req, res) => {
  const parsed = z.object({ lat: z.number(), lng: z.number(), accuracyM: z.number().optional(), source: z.enum(['gps', 'demo']).default('gps') }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed' });
  const row = q.get<any>('SELECT * FROM sos_events WHERE id = ? AND user_id = ?', req.params.id, req.user!.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (row.status !== 'active') return res.status(409).json({ error: 'not_active' });
  if (!row.share_location) return res.status(409).json({ error: 'sharing_disabled', message: 'Location sharing is off for this alert.' });
  q.run(
    'UPDATE sos_events SET lat = ?, lng = ?, accuracy_m = ?, source = ?, location_updated_at = ? WHERE id = ?',
    parsed.data.lat,
    parsed.data.lng,
    parsed.data.accuracyM ?? null,
    parsed.data.source,
    nowIso(),
    row.id,
  );
  res.json({ ok: true });
});

safetyRouter.post('/safety/sos/:id/cancel', requireAuth('rider', 'customer'), async (req, res) => {
  const row = q.get<any>('SELECT * FROM sos_events WHERE id = ? AND user_id = ?', req.params.id, req.user!.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (row.status !== 'active') return res.status(409).json({ error: 'not_active' });
  const ts = nowIso();
  q.run(
    "UPDATE sos_events SET status = 'cancelled', cancelled_at = ?, lat = NULL, lng = NULL, accuracy_m = NULL, location_updated_at = NULL WHERE id = ?",
    ts,
    row.id,
  );
  // Tell the contacts who were already alerted that the alarm was withdrawn.
  const contacts = contactsFor(req.user!.id).filter((c) => c.notify_sos);
  for (const contact of contacts) {
    await deliver({
      userId: req.user!.id,
      contactId: contact.id,
      channel: contact.channel,
      template: 'sos_cancelled',
      subject: 'OpenRide alert cancelled',
      body: 'An OpenRide emergency alert you received has been cancelled by the person who raised it. No action needed.',
      destination: contact.channel === 'email' ? contact.email : contact.channel === 'sms' ? contact.phone : null,
      sosEventId: row.id,
    });
  }
  res.json({ ok: true, event: serializeSos(q.get<any>('SELECT * FROM sos_events WHERE id = ?', row.id), true) });
});

safetyRouter.post('/safety/sos/:id/resolve', requireAuth('rider', 'customer'), (req, res) => {
  const parsed = z.object({ note: z.string().trim().max(280).optional() }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed' });
  const row = q.get<any>('SELECT * FROM sos_events WHERE id = ? AND user_id = ?', req.params.id, req.user!.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (row.status !== 'active') return res.status(409).json({ error: 'not_active' });
  q.run(
    `UPDATE sos_events SET status = 'resolved', resolved_at = ?, resolved_by = ?, resolution_note = ?,
       lat = NULL, lng = NULL, accuracy_m = NULL, location_updated_at = NULL
     WHERE id = ?`,
    nowIso(),
    req.user!.id,
    parsed.data.note ?? null,
    row.id,
  );
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Safety check-ins                                                    */
/* ------------------------------------------------------------------ */

const checkinSchema = z.object({
  label: z.string().trim().max(120).optional(),
  intervalMinutes: z.number().int().min(5).max(240),
  graceMinutes: z.number().int().min(0).max(120).default(10),
  shareLocation: z.boolean().default(false),
  contactIds: z.array(z.string().uuid()).max(MAX_CONTACTS).default([]),
});

safetyRouter.post('/safety/checkins', requireAuth('rider', 'customer'), rateLimit({ bucket: 'checkins', max: 30, windowMs: 60 * 60 * 1000 }), (req, res) => {
  const parsed = checkinSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed', message: 'Check the interval and contacts.' });
  const mine = contactsFor(req.user!.id, false).map((c) => c.id);
  const invalid = parsed.data.contactIds.filter((id) => !mine.includes(id));
  if (invalid.length) return res.status(400).json({ error: 'invalid_contact' });
  q.run("UPDATE safety_checkins SET status = 'cancelled', updated_at = ? WHERE user_id = ? AND status = 'active'", nowIso(), req.user!.id);
  const id = crypto.randomUUID();
  const ts = nowIso();
  q.run(
    `INSERT INTO safety_checkins (id, user_id, label, interval_minutes, grace_minutes, share_location, contact_ids,
                                  status, started_at, due_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
    id,
    req.user!.id,
    parsed.data.label ?? null,
    parsed.data.intervalMinutes,
    parsed.data.graceMinutes,
    parsed.data.shareLocation ? 1 : 0,
    JSON.stringify(parsed.data.contactIds),
    ts,
    new Date(Date.now() + parsed.data.intervalMinutes * 60 * 1000).toISOString(),
    ts,
    ts,
  );
  const created = q.get<any>('SELECT * FROM safety_checkins WHERE id = ?', id);
  res.status(201).json({
    checkin: {
      id: created.id,
      label: created.label,
      intervalMinutes: created.interval_minutes,
      graceMinutes: created.grace_minutes,
      shareLocation: !!created.share_location,
      contactIds: JSON.parse(created.contact_ids || '[]'),
      status: created.status,
      startedAt: created.started_at,
      dueAt: created.due_at,
    },
  });
});

safetyRouter.post('/safety/checkins/:id/heartbeat', requireAuth('rider', 'customer'), (req, res) => {
  const row = q.get<any>('SELECT * FROM safety_checkins WHERE id = ? AND user_id = ?', req.params.id, req.user!.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (row.status !== 'active') return res.status(409).json({ error: 'not_active' });
  const ts = nowIso();
  const next = new Date(Date.now() + row.interval_minutes * 60 * 1000).toISOString();
  q.run(
    `UPDATE safety_checkins SET last_checkin_at = ?, due_at = ?, missed_notified_at = NULL, updated_at = ? WHERE id = ?`,
    ts,
    next,
    ts,
    row.id,
  );
  res.json({ ok: true, dueAt: next });
});

/** Ends the check-in because the person arrived safely. Stops reminders, wipes position. */
safetyRouter.post('/safety/checkins/:id/complete', requireAuth('rider', 'customer'), (req, res) => {
  const row = q.get<any>('SELECT * FROM safety_checkins WHERE id = ? AND user_id = ?', req.params.id, req.user!.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (row.status !== 'active') return res.status(409).json({ error: 'not_active' });
  q.run(
    `UPDATE safety_checkins SET status = 'completed', last_checkin_at = ?, lat = NULL, lng = NULL,
            location_updated_at = NULL, updated_at = ? WHERE id = ?`,
    nowIso(),
    nowIso(),
    row.id,
  );
  res.json({ ok: true, message: 'Check-in completed. No further reminders will be sent.' });
});

safetyRouter.post('/safety/checkins/:id/cancel', requireAuth('rider', 'customer'), async (req, res) => {
  const row = q.get<any>('SELECT * FROM safety_checkins WHERE id = ? AND user_id = ?', req.params.id, req.user!.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  q.run(
    "UPDATE safety_checkins SET status = 'cancelled', lat = NULL, lng = NULL, location_updated_at = NULL, updated_at = ? WHERE id = ?",
    nowIso(),
    row.id,
  );
  res.json({ ok: true, message: 'Check-in stopped. No further reminders will be sent.' });
});

/* ------------------------------------------------------------------ */
/* Voluntary location sharing with trusted contacts                    */
/* ------------------------------------------------------------------ */

safetyRouter.post('/safety/share', requireAuth('rider', 'customer'), rateLimit({ bucket: 'share', max: 20, windowMs: 60 * 60 * 1000 }), async (req, res) => {
  const parsed = z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      accuracyM: z.number().min(0).max(100000).optional(),
      minutes: z.number().int().min(5).max(MAX_SHARE_MINUTES),
      contactIds: z.array(z.string().uuid()).min(1).max(MAX_CONTACTS),
      source: z.enum(['gps', 'demo']).default('gps'),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed', message: 'Choose contacts and a duration.' });
  const mine = contactsFor(req.user!.id).filter((c) => c.can_see_location);
  const chosen = mine.filter((c) => parsed.data.contactIds.includes(c.id));
  if (!chosen.length) {
    return res.status(403).json({
      error: 'no_eligible_contacts',
      message: 'None of those contacts are allowed to see your location. Update the contact settings first.',
    });
  }
  q.run("UPDATE location_shares SET status = 'stopped', lat = NULL, lng = NULL, updated_at = ? WHERE user_id = ? AND status = 'active'", nowIso(), req.user!.id);
  const id = crypto.randomUUID();
  const until = new Date(Date.now() + parsed.data.minutes * 60 * 1000).toISOString();
  const user = q.get<any>('SELECT full_name FROM users WHERE id = ?', req.user!.id)!;
  q.run(
    `INSERT INTO location_shares (id, user_id, contact_ids, lat, lng, accuracy_m, source, share_until, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
    id,
    req.user!.id,
    JSON.stringify(chosen.map((c) => c.id)),
    parsed.data.lat,
    parsed.data.lng,
    parsed.data.accuracyM ?? null,
    parsed.data.source,
    until,
    nowIso(),
    nowIso(),
  );
  const results = [];
  for (const c of chosen) {
    const r = await deliver({
      userId: req.user!.id,
      contactId: c.id,
      channel: c.channel,
      template: 'location_share',
      subject: 'OpenRide location shared with you',
      body: `${user.full_name} is sharing their location with you until ${until}: https://www.openstreetmap.org/?mlat=${parsed.data.lat.toFixed(5)}&mlon=${parsed.data.lng.toFixed(5)}#map=16/${parsed.data.lat.toFixed(5)}/${parsed.data.lng.toFixed(5)}`,
      destination: c.channel === 'email' ? c.email : c.channel === 'sms' ? c.phone : null,
    });
    results.push({ contactId: c.id, status: r.status });
  }
  res.status(201).json({ share: { id, until }, deliveries: results });
});

safetyRouter.post('/safety/share/:id/stop', requireAuth('rider', 'customer'), (req, res) => {
  const row = q.get<any>('SELECT * FROM location_shares WHERE id = ? AND user_id = ?', req.params.id, req.user!.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  q.run(
    "UPDATE location_shares SET status = 'stopped', lat = NULL, lng = NULL, accuracy_m = NULL, updated_at = ? WHERE id = ?",
    nowIso(),
    row.id,
  );
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Background sweep: expire stale shares, flag missed check-ins        */
/* ------------------------------------------------------------------ */

export async function sweepSafetyState() {
  const ts = nowIso();
  const expired = q.all<any>("SELECT * FROM location_shares WHERE status = 'active' AND share_until <= ?", ts);
  for (const share of expired) {
    q.run("UPDATE location_shares SET status = 'expired', lat = NULL, lng = NULL, accuracy_m = NULL, updated_at = ? WHERE id = ?", ts, share.id);
    publishToUser(share.user_id, 'safety:update', { kind: 'share_expired', shareId: share.id });
  }

  const overdue = q.all<any>(
    `SELECT * FROM safety_checkins
      WHERE status = 'active' AND missed_notified_at IS NULL
        AND datetime(due_at, '+' || grace_minutes || ' minutes') <= datetime(?)`,
    ts,
  );
  for (const checkin of overdue) {
    const contactIds: string[] = JSON.parse(checkin.contact_ids || '[]');
    const contacts = contactIds.length
      ? q.all<any>(`SELECT * FROM trusted_contacts WHERE id IN (${contactIds.map(() => '?').join(',')}) AND active = 1`, ...contactIds)
      : [];
    const user = q.get<any>('SELECT full_name FROM users WHERE id = ?', checkin.user_id);
    for (const contact of contacts.filter((c) => c.notify_checkin)) {
      await deliver({
        userId: checkin.user_id,
        contactId: contact.id,
        channel: contact.channel,
        template: 'checkin_missed',
        subject: 'OpenRide check-in missed',
        body: `${user?.full_name ?? 'Someone you know'} missed an OpenRide safety check-in at ${checkin.due_at}. This is not a confirmed emergency — please try to reach them directly.`,
        destination: contact.channel === 'email' ? contact.email : contact.channel === 'sms' ? contact.phone : null,
        checkinId: checkin.id,
      });
    }
    q.run("UPDATE safety_checkins SET status = 'missed', missed_notified_at = ?, updated_at = ? WHERE id = ?", ts, ts, checkin.id);
    notify({
      userId: checkin.user_id,
      type: 'safety',
      title: 'Check-in missed',
      body: 'Your check-in window passed. Your contacts were told it was missed — not that anything happened.',
    });
  }

  // Clear locations from ended check-ins.
  q.run(
    `UPDATE safety_checkins SET lat = NULL, lng = NULL, location_updated_at = NULL
      WHERE status != 'active' AND lat IS NOT NULL`,
  );
  return { expiredShares: expired.length, missedCheckins: overdue.length };
}

/** Used by the client for "what did my contact actually receive" transparency. */
safetyRouter.get('/safety/deliveries', requireAuth('rider', 'customer'), (req, res) => {
  const rows = q.all<any>(
    `SELECT id, channel, template, status, error, destination, created_at, sent_at
       FROM deliveries WHERE user_id = ? ORDER BY created_at DESC LIMIT 25`,
    req.user!.id,
  );
  res.json({
    deliveries: rows.map((r) => ({
      id: r.id,
      channel: r.channel,
      template: r.template,
      status: r.status,
      error: r.error,
      destination: r.destination,
      createdAt: r.created_at,
      sentAt: r.sent_at,
    })),
  });
});

export const safetyHelpers = { serializeContact, serializeSos, contactsFor, activeSosFor, db };
