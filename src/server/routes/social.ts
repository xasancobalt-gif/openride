import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { nowIso, q } from '../db.js';
import { publishToRole } from '../realtime.js';
import { destroyAllSessions, hashPassword, rateLimit, requireAuth, verifyPassword } from '../security.js';
import { verificationSummary } from '../safety/verification.js';

export const socialRouter = Router();

/* --------------------------------- blocks -------------------------------- */

socialRouter.get('/blocks', requireAuth('rider', 'customer'), (req, res) => {
  const rows = q.all<any>(
    `SELECT u.id, u.full_name, u.avatar_url, u.role, b.created_at
       FROM blocks b JOIN users u ON u.id = b.blocked_id
      WHERE b.blocker_id = ? ORDER BY b.created_at DESC`,
    req.user!.id,
  );
  res.json({
    blocks: rows.map((r) => ({
      id: r.id,
      fullName: r.full_name,
      avatarUrl: r.avatar_url,
      role: r.role,
      createdAt: r.created_at,
    })),
  });
});

socialRouter.post('/blocks', requireAuth('rider', 'customer'), rateLimit({ bucket: 'blocks', max: 60, windowMs: 10 * 60 * 1000 }), (req, res) => {
  const schema = z.object({ userId: z.string().uuid() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed' });
  const { userId } = parsed.data;
  if (userId === req.user!.id) return res.status(400).json({ error: 'cannot_block_self' });
  const target = q.get('SELECT 1 FROM users WHERE id = ?', userId);
  if (!target) return res.status(404).json({ error: 'not_found' });
  q.run('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)', req.user!.id, userId, nowIso());
  publishToRole('customer', 'discovery:dirty', { reason: 'block' });
  res.status(201).json({ ok: true });
});

socialRouter.delete('/blocks/:userId', requireAuth('rider', 'customer'), (req, res) => {
  q.run('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', req.user!.id, req.params.userId);
  publishToRole('customer', 'discovery:dirty', { reason: 'unblock' });
  res.json({ ok: true });
});

/* ------------------------------- favourites ------------------------------ */

socialRouter.get('/favourites', requireAuth('rider', 'customer'), (req, res) => {
  const viewerRole = req.user!.role;
  const rows = q.all<any>(
    `SELECT u.id, u.full_name, u.avatar_url, u.city, rp.bike_make, rp.bike_model, rp.vehicle_category,
            p.status AS presence_status, p.expires_at, f.created_at
       FROM favourites f
       JOIN users u ON u.id = f.rider_id
       LEFT JOIN rider_profiles rp ON rp.user_id = u.id
       LEFT JOIN presence p ON p.user_id = u.id
      WHERE f.user_id = ? AND u.status = 'active'
      ORDER BY f.created_at DESC`,
    req.user!.id,
  );
  const blocked = new Set(
    q
      .all<any>('SELECT blocked_id FROM blocks WHERE blocker_id = ?', req.user!.id)
      .map((r) => r.blocked_id),
  );
  res.json({
    favourites: rows
      .filter((r) => !blocked.has(r.id))
      .map((r) => ({
        id: r.id,
        fullName: r.full_name,
        avatarUrl: r.avatar_url,
        city: r.city,
        role: viewerRole === 'customer' ? 'rider' : 'customer',
        bikeMake: r.bike_make ?? undefined,
        bikeModel: r.bike_model ?? undefined,
        category: r.vehicle_category ?? undefined,
        online: r.presence_status === 'online' && !!r.expires_at && new Date(r.expires_at).getTime() > Date.now(),
        savedAt: r.created_at,
      })),
  });
});

socialRouter.post('/favourites/:riderId', requireAuth('rider', 'customer'), (req, res) => {
  const target = q.get<any>("SELECT id, role FROM users WHERE id = ? AND status = 'active'", req.params.riderId);
  if (!target || target.id === req.user!.id) return res.status(404).json({ error: 'not_found' });
  // Customers save riders; riders save customers they have talked to.
  if (req.user!.role === 'customer' && target.role !== 'rider') {
    return res.status(400).json({ error: 'invalid_target', message: 'Customers can save riders only.' });
  }
  q.run('INSERT OR IGNORE INTO favourites (user_id, rider_id, created_at) VALUES (?, ?, ?)', req.user!.id, target.id, nowIso());
  res.status(201).json({ ok: true });
});

socialRouter.delete('/favourites/:riderId', requireAuth('rider', 'customer'), (req, res) => {
  q.run('DELETE FROM favourites WHERE user_id = ? AND rider_id = ?', req.user!.id, req.params.riderId);
  res.json({ ok: true });
});

/* ------------------------------ notifications ---------------------------- */

socialRouter.get('/notifications', requireAuth('rider', 'customer', 'admin'), (req, res) => {
  const rows = q.all<any>(
    'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
    req.user!.id,
  );
  const unread = q.get<any>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', req.user!.id);
  res.json({
    notifications: rows.map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      body: r.body,
      data: r.data ? JSON.parse(r.data) : null,
      readAt: r.read_at,
      createdAt: r.created_at,
    })),
    unreadCount: unread?.n || 0,
  });
});

socialRouter.post('/notifications/read-all', requireAuth('rider', 'customer', 'admin'), (req, res) => {
  q.run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', nowIso(), req.user!.id);
  res.json({ ok: true });
});

socialRouter.post('/notifications/:id/read', requireAuth('rider', 'customer', 'admin'), (req, res) => {
  q.run('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ?', nowIso(), req.params.id, req.user!.id);
  res.json({ ok: true });
});

/* -------------------------------- account -------------------------------- */

socialRouter.post('/account/password', requireAuth('rider', 'customer', 'admin'), rateLimit({ bucket: 'pwchange', max: 8, windowMs: 15 * 60 * 1000 }), (req, res) => {
  const schema = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(10).max(200) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed', message: 'New password must be at least 10 characters.' });
  const user = q.get<any>('SELECT * FROM users WHERE id = ?', req.user!.id)!;
  if (!verifyPassword(parsed.data.currentPassword, user.password_hash)) {
    return res.status(403).json({ error: 'invalid_password', message: 'Current password is incorrect.' });
  }
  q.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hashPassword(parsed.data.newPassword), nowIso(), user.id);
  destroyAllSessions(user.id);
  res.json({ ok: true, message: 'Password updated. Please sign in again.' });
});

/**
 * Machine-readable export of everything this account owns.
 *
 * Included: profile, preferences, role profile, verification summary, trusted
 * contacts (masked), cases you filed or were notified about, sanctions, appeals,
 * conversations and the messages you authored, favourites, blocks, notifications
 * and your safety event metadata.
 *
 * Deliberately excluded: other people's content, other people's contact details,
 * moderator-internal notes, and any position — positions are transient and are
 * never retained for history.
 */
socialRouter.get('/account/export', requireAuth('rider', 'customer'), rateLimit({ bucket: 'export', max: 3, windowMs: 60 * 60 * 1000 }), (req, res) => {
  const userId = req.user!.id;
  const user = q.get<any>('SELECT id, role, full_name, email, phone, city, created_at, status FROM users WHERE id = ?', userId);
  const preferences = q.get<any>('SELECT * FROM preferences WHERE user_id = ?', userId) ?? null;
  const riderProfile = q.get<any>('SELECT * FROM rider_profiles WHERE user_id = ?', userId) ?? null;
  const customerProfile = q.get<any>('SELECT * FROM customer_profiles WHERE user_id = ?', userId) ?? null;
  const contacts = q.all<any>('SELECT id, name, relationship, channel, phone, email, notify_sos, notify_checkin, can_see_location, verified_at, active, created_at FROM trusted_contacts WHERE user_id = ?', userId);
  const cases = q.all<any>(
    `SELECT id, case_ref, category, severity, case_status, created_at, incident_at, details
       FROM reports WHERE reporter_id = ? ORDER BY created_at DESC`,
    userId,
  );
  const casesAgainst = q.all<any>(
    `SELECT id, case_ref, category, case_status, created_at, respondent_notified_at, respondent_response
       FROM reports WHERE reported_id = ? AND respondent_notified_at IS NOT NULL ORDER BY created_at DESC`,
    userId,
  );
  const sanctions = q.all<any>('SELECT id, kind, reason, starts_at, ends_at, revoked_at FROM sanctions WHERE user_id = ?', userId);
  const appeals = q.all<any>('SELECT id, subject_type, status, created_at, decided_at, decision_note FROM appeals WHERE user_id = ?', userId);
  const conversationRows = q.all<any>(
    `SELECT c.id, c.created_at, c.status, CASE WHEN c.user_a = ? THEN c.user_b ELSE c.user_a END AS peer_id
       FROM conversations c WHERE c.user_a = ? OR c.user_b = ?`,
    userId,
    userId,
    userId,
  );
  const messages = q.all<any>(
    `SELECT conversation_id, body, created_at, read_at FROM messages WHERE sender_id = ? ORDER BY created_at ASC`,
    userId,
  );
  const favourites = q.all<any>('SELECT rider_id, created_at FROM favourites WHERE user_id = ?', userId);
  const blocks = q.all<any>('SELECT blocked_id, created_at FROM blocks WHERE blocker_id = ?', userId);
  const notifications = q.all<any>('SELECT type, title, body, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 200', userId);
  const sos = q.all<any>('SELECT id, status, triggered_at, cancelled_at, resolved_at, share_location, source FROM sos_events WHERE user_id = ? ORDER BY triggered_at DESC', userId);
  const checkins = q.all<any>('SELECT id, label, interval_minutes, status, started_at, due_at, last_checkin_at FROM safety_checkins WHERE user_id = ?', userId);

  res.setHeader('Content-Disposition', `attachment; filename="openride-export-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({
    exportedAt: new Date().toISOString(),
    note: 'Positions are never retained for history, so no location trail exists to export. Other people\'s content and moderator-internal notes are not included.',
    account: user,
    preferences,
    riderProfile: riderProfile
      ? {
          bikeMake: riderProfile.bike_make,
          bikeModel: riderProfile.bike_model,
          vehicleCategory: riderProfile.vehicle_category,
          regLast4: riderProfile.reg_last4,
          operatingArea: riderProfile.operating_area,
          bio: riderProfile.bio,
          yearsExperience: riderProfile.years_experience,
          helmetAvailable: !!riderProfile.helmet_available,
        }
      : null,
    customerProfile,
    verification: verificationSummary(userId),
    trustedContacts: contacts.map((c) => ({
      id: c.id,
      name: c.name,
      relationship: c.relationship,
      channel: c.channel,
      phoneMasked: c.phone ? `••••${String(c.phone).slice(-3)}` : null,
      emailMasked: c.email ? `${String(c.email).slice(0, 2)}•••@${String(c.email).split('@')[1]}` : null,
      notifySos: !!c.notify_sos,
      notifyCheckin: !!c.notify_checkin,
      canSeeLocation: !!c.can_see_location,
      verifiedAt: c.verified_at,
      active: !!c.active,
      createdAt: c.created_at,
    })),
    casesFiled: cases,
    casesAboutYou: casesAgainst,
    sanctions,
    appeals,
    conversations: conversationRows.map((c) => ({
      id: c.id,
      peerId: c.peer_id,
      status: c.status,
      createdAt: c.created_at,
      yourMessages: messages.filter((m) => m.conversation_id === c.id).map((m) => ({ body: m.body, createdAt: m.created_at, readAt: m.read_at })),
    })),
    favourites,
    blocks,
    notifications,
    emergencyEvents: sos,
    checkIns: checkins,
  });
});

socialRouter.post('/account/delete', requireAuth('rider', 'customer'), rateLimit({ bucket: 'delete', max: 5, windowMs: 60 * 60 * 1000 }), (req, res) => {
  const schema = z.object({ password: z.string().min(1), confirm: z.literal('DELETE') });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_failed', message: 'Type DELETE to confirm.' });
  const user = q.get<any>('SELECT * FROM users WHERE id = ?', req.user!.id)!;
  if (!verifyPassword(parsed.data.password, user.password_hash)) {
    return res.status(403).json({ error: 'invalid_password', message: 'Password is incorrect.' });
  }
  const ts = nowIso();
  // Personal data is scrubbed. The email column keeps a unique placeholder so the
  // original address is freed for re-registration (the table requires email or phone).
  q.run(
    `UPDATE users SET status = 'deleted', full_name = 'Deleted user',
       email = ?, phone = NULL, avatar_url = NULL, city = NULL, updated_at = ? WHERE id = ?`,
    `deleted+${user.id}@invalid.openride`,
    ts,
    user.id,
  );
  q.run(`UPDATE presence SET status = 'offline', lat = NULL, lng = NULL, expires_at = NULL WHERE user_id = ?`, user.id);
  // Safety data is personal data: contacts, alerts, check-ins, shares, one-time
  // codes and verification references are deleted rather than kept with the
  // scrubbed account. Moderation records keep the (now anonymous) user id so an
  // investigation history cannot be rewritten by deleting an account.
  q.run('DELETE FROM contact_challenges WHERE user_id = ?', user.id);
  q.run('DELETE FROM trusted_contacts WHERE user_id = ?', user.id);
  q.run('DELETE FROM sos_events WHERE user_id = ?', user.id);
  q.run('DELETE FROM safety_checkins WHERE user_id = ?', user.id);
  q.run('DELETE FROM location_shares WHERE user_id = ?', user.id);
  q.run('DELETE FROM verification_codes WHERE user_id = ?', user.id);
  q.run('DELETE FROM verification_events WHERE verification_id IN (SELECT id FROM verifications WHERE user_id = ?)', user.id);
  q.run('DELETE FROM verifications WHERE user_id = ?', user.id);
  q.run('DELETE FROM deliveries WHERE user_id = ?', user.id);
  q.run('DELETE FROM risk_flags WHERE user_id = ?', user.id);
  q.run("UPDATE conversations SET status = 'active' WHERE user_a = ? OR user_b = ?", user.id, user.id);
  q.run('DELETE FROM favourites WHERE user_id = ? OR rider_id = ?', user.id, user.id);
  destroyAllSessions(user.id);
  publishToRole('customer', 'discovery:dirty', { reason: 'account_deleted' });
  res.json({ ok: true, message: 'Your account has been deleted.' });
});
