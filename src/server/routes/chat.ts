import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db, nowIso, q } from '../db.js';
import { distanceKm, isValidLat, isValidLng } from '../geo.js';
import { publishToUser, notify } from '../realtime.js';
import { rateLimit, requireAuth } from '../security.js';
import { messageRestriction } from '../safety/enforcement.js';

export const chatRouter = Router();

const MAX_MESSAGE = 1000;

function isBlocked(a: string, b: string): boolean {
  return !!q.get(
    `SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`,
    a,
    b,
    b,
    a,
  );
}

/**
 * Whether the *sender* may add another message to this conversation right now.
 * Pending requests allow exactly one introductory message from the requester.
 */
function sendGuard(conv: any, userId: string): { ok: true } | { ok: false; status: number; code: string; message: string } {
  const restriction = messageRestriction(userId);
  if (restriction) {
    return {
      ok: false,
      status: 403,
      code: 'messaging_restricted',
      message: `Messaging is paused on this account until ${restriction.ends_at ? new Date(restriction.ends_at).toUTCString() : 'further review'}. You can appeal from Safety → My cases.`,
    };
  }
  if (conv.status === 'declined') {
    return { ok: false, status: 403, code: 'declined', message: 'This person declined the conversation request.' };
  }
  if (conv.status === 'pending') {
    if (conv.requested_by === userId) {
      const count = q.get<any>('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND sender_id = ?', conv.id, userId)!.n;
      if (count >= 1) {
        return {
          ok: false,
          status: 403,
          code: 'awaiting_approval',
          message: 'Your first message is waiting for approval. You can send more once they accept.',
        };
      }
    }
  }
  return { ok: true };
}

function membership(conversationId: string, userId: string) {
  return q.get<any>(
    'SELECT * FROM conversations WHERE id = ? AND (user_a = ? OR user_b = ?)',
    conversationId,
    userId,
    userId,
  );
}

function peerOf(conv: any, userId: string): string {
  return conv.user_a === userId ? conv.user_b : conv.user_a;
}

function presenceOf(userId: string) {
  const row = q.get<any>('SELECT status, expires_at, updated_at FROM presence WHERE user_id = ?', userId);
  if (!row || row.status !== 'online' || !row.expires_at) return 'offline';
  return new Date(row.expires_at).getTime() > Date.now() ? 'online' : 'offline';
}

chatRouter.get('/conversations', requireAuth('rider', 'customer'), (req, res) => {
  const userId = req.user!.id;
  const rows = q.all<any>(
    `SELECT c.*,
            CASE WHEN c.user_a = ? THEN c.user_b ELSE c.user_a END AS peer_id
       FROM conversations c
      WHERE c.user_a = ? OR c.user_b = ?
      ORDER BY COALESCE(c.last_message_at, c.created_at) DESC
      LIMIT 100`,
    userId,
    userId,
    userId,
  );

  const conversations = rows
    .filter((c) => !isBlocked(userId, c.peer_id))
    .map((c) => {
      const peer = q.get<any>('SELECT id, full_name, avatar_url, role FROM users WHERE id = ?', c.peer_id);
      const rider = q.get<any>('SELECT bike_make, bike_model, vehicle_category FROM rider_profiles WHERE user_id = ?', c.peer_id);
      const last = q.get<any>(
        'SELECT id, sender_id, body, created_at, read_at FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 1',
        c.id,
      );
      const unread = q.get<any>(
        'SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND sender_id != ? AND read_at IS NULL',
        c.id,
        userId,
      );
      return {
        id: c.id,
        peer: {
          id: peer?.id,
          fullName: peer?.full_name,
          avatarUrl: peer?.avatar_url,
          role: peer?.role,
          vehicle: rider ? `${rider.bike_make} ${rider.bike_model}` : null,
          category: rider?.vehicle_category ?? null,
          online: presenceOf(c.peer_id) === 'online',
        },
        lastMessage: last
          ? { id: last.id, body: last.body, createdAt: last.created_at, mine: last.sender_id === userId, read: !!last.read_at }
          : null,
        unreadCount: unread?.n || 0,
        createdAt: c.created_at,
        lastMessageAt: c.last_message_at,
        status: c.status ?? 'active',
        pendingForMe: c.status === 'pending' && c.requested_by !== userId,
        awaitingTheirApproval: c.status === 'pending' && c.requested_by === userId,
      };
    });

  res.json({
    conversations,
    requests: conversations.filter((c) => c.pendingForMe),
    totalUnread: conversations.reduce((sum, c) => sum + c.unreadCount, 0),
  });
});

const startSchema = z.object({
  peerId: z.string().uuid(),
  message: z.string().trim().min(1).max(MAX_MESSAGE).optional(),
  origin: z.object({ lat: z.number(), lng: z.number() }).optional(),
});

/** Starts (or reopens) a one-to-one conversation. Only authenticated users may do this. */
chatRouter.post(
  '/conversations',
  requireAuth('rider', 'customer'),
  rateLimit({ bucket: 'conv-start', max: 20, windowMs: 10 * 60 * 1000, key: (req) => req.user!.id }),
  (req, res) => {
    const parsed = startSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'validation_failed', message: 'Invalid request.' });
    const me = req.user!;
    const { peerId, message, origin } = parsed.data;

    if (peerId === me.id) return res.status(400).json({ error: 'invalid_peer' });
    const peer = q.get<any>('SELECT id, full_name, role, status FROM users WHERE id = ?', peerId);
    if (!peer || peer.status !== 'active') return res.status(404).json({ error: 'peer_not_found' });
    if (isBlocked(me.id, peerId)) {
      return res.status(403).json({ error: 'blocked', message: 'You cannot message this user.' });
    }

    // A rider's contact preferences decide whether a new customer thread may start.
    if (me.role === 'customer' && peer.role === 'rider') {
      const prefs = q.get<any>('SELECT * FROM preferences WHERE user_id = ?', peerId);
      if (!prefs) return res.status(404).json({ error: 'peer_not_found' });
      if (prefs.who_can_contact === 'nobody') {
        return res.status(403).json({
          error: 'contact_disabled',
          message: 'This rider is not accepting new messages right now.',
        });
      }
      if (prefs.who_can_contact === 'favourites') {
        const fav = q.get('SELECT 1 FROM favourites WHERE user_id = ? AND rider_id = ?', me.id, peerId);
        if (!fav) {
          return res.status(403).json({
            error: 'favourites_only',
            message: 'This rider only accepts messages from saved favourite customers.',
          });
        }
      }
      if (prefs.who_can_contact === 'nearby_only') {
        const presence = q.get<any>('SELECT lat, lng FROM presence WHERE user_id = ?', peerId);
        if (!isValidLat(origin?.lat) || !isValidLng(origin?.lng) || !presence?.lat) {
          return res.status(403).json({
            error: 'location_required',
            message: 'This rider only accepts messages from customers within their operating distance. Share your location to continue.',
          });
        }
        const km = distanceKm({ lat: origin!.lat, lng: origin!.lng }, { lat: presence.lat, lng: presence.lng });
        if (km > (prefs.operating_radius_km || 5)) {
          return res.status(403).json({
            error: 'too_far',
            message: `This rider only accepts messages within ${prefs.operating_radius_km} km of their location.`,
          });
        }
      }
    }
    if (me.role === 'rider' && peer.role === 'rider') {
      return res.status(400).json({ error: 'invalid_peer', message: 'Rider-to-rider messaging is not part of OpenRide.' });
    }

    // A sender whose account is under a messaging restriction cannot open threads either.
    const restriction = messageRestriction(me.id);
    if (restriction) {
      return res.status(403).json({
        error: 'messaging_restricted',
        message: 'Messaging is paused on this account. You can appeal from Safety → My cases.',
      });
    }

    // Someone who declined this person cannot be re-contacted for 30 days.
    const [a, b] = [me.id, peerId].sort();
    let conv = q.get<any>('SELECT * FROM conversations WHERE user_a = ? AND user_b = ?', a, b);
    if (conv?.status === 'declined' && conv.declined_at) {
      const days = (Date.now() - new Date(conv.declined_at).getTime()) / 86400000;
      if (days < 30) {
        return res.status(403).json({
          error: 'declined_recently',
          message: 'This person declined contact recently. Try again in a few weeks, or never — they are free to refuse.',
        });
      }
      q.run('DELETE FROM conversations WHERE id = ?', conv.id);
      conv = null;
    }

    const ts = nowIso();
    if (!conv) {
      // Riders (and customers) who ask for approval get a request, not a thread.
      const recipientPrefs = q.get<any>('SELECT message_requests, who_can_contact FROM preferences WHERE user_id = ?', peerId);
      const favourite = !!q.get('SELECT 1 FROM favourites WHERE user_id = ? AND rider_id = ?', peerId, me.id);
      const needsApproval = !!recipientPrefs?.message_requests && !favourite && me.role === 'customer';
      const id = crypto.randomUUID();
      q.run(
        'INSERT INTO conversations (id, user_a, user_b, created_at, status, requested_by) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        a,
        b,
        ts,
        needsApproval ? 'pending' : 'active',
        needsApproval ? me.id : null,
      );
      conv = { id, user_a: a, user_b: b, created_at: ts, last_message_at: null, status: needsApproval ? 'pending' : 'active', requested_by: needsApproval ? me.id : null };
      if (needsApproval) {
        notify({
          userId: peerId,
          type: 'message_request',
          title: `Message request from ${me.fullName}`,
          body: message ? message.slice(0, 120) : 'Someone nearby would like to connect.',
          data: { conversationId: conv.id, kind: 'request' },
          respectPreference: 'messages',
        });
      }
    }

    if (message) {
      const guard = sendGuard(conv, me.id);
      if (!guard.ok) return res.status(guard.status).json({ error: guard.code, message: guard.message });
      const result = insertMessage(conv.id, me.id, message);
      publishToUser(peerId, 'message:new', result.event);
      notify({
        userId: peerId,
        type: 'message',
        title: `New message from ${me.fullName}`,
        body: message.slice(0, 120),
        data: { conversationId: conv.id },
        respectPreference: 'messages',
      });
    }
    return res.status(conv.last_message_at ? 200 : 201).json({ conversationId: conv.id });
  },
);

function insertMessage(conversationId: string, senderId: string, body: string) {
  const id = crypto.randomUUID();
  const ts = nowIso();
  const clean = body.replace(/\u0000/g, '').trim().slice(0, MAX_MESSAGE);
  const tx = db.transaction(() => {
    q.run(
      'INSERT INTO messages (id, conversation_id, sender_id, body, created_at) VALUES (?, ?, ?, ?, ?)',
      id,
      conversationId,
      senderId,
      clean,
      ts,
    );
    q.run('UPDATE conversations SET last_message_at = ? WHERE id = ?', ts, conversationId);
  });
  tx();
  return {
    message: { id, conversationId, senderId, body: clean, createdAt: ts, readAt: null },
    event: { conversationId, message: { id, senderId, body: clean, createdAt: ts } },
  };
}

chatRouter.get('/conversations/:id/messages', requireAuth('rider', 'customer'), (req, res) => {
  const conv = membership(req.params.id, req.user!.id);
  if (!conv) return res.status(404).json({ error: 'not_found' });
  const peerId = peerOf(conv, req.user!.id);
  if (isBlocked(req.user!.id, peerId)) {
    return res.status(403).json({ error: 'blocked', message: 'This conversation is unavailable.' });
  }
  const messages = q.all<any>(
    `SELECT id, sender_id, body, created_at, read_at FROM messages
      WHERE conversation_id = ? ORDER BY created_at ASC LIMIT 500`,
    conv.id,
  );
  const peer = q.get<any>('SELECT id, full_name, avatar_url, role FROM users WHERE id = ?', peerId);
  const rider = q.get<any>('SELECT bike_make, bike_model, vehicle_category FROM rider_profiles WHERE user_id = ?', peerId);
  res.json({
    conversation: {
      id: conv.id,
      createdAt: conv.created_at,
      status: conv.status ?? 'active',
      requestedByMe: conv.requested_by === req.user!.id,
      pendingForMe: conv.status === 'pending' && conv.requested_by !== req.user!.id,
    },
    peer: {
      id: peer?.id,
      fullName: peer?.full_name,
      avatarUrl: peer?.avatar_url,
      role: peer?.role,
      vehicle: rider ? `${rider.bike_make} ${rider.bike_model}` : null,
      category: rider?.vehicle_category ?? null,
      online: presenceOf(peerId) === 'online',
    },
    messages: messages.map((m) => ({
      id: m.id,
      senderId: m.sender_id,
      body: m.body,
      createdAt: m.created_at,
      readAt: m.read_at,
      mine: m.sender_id === req.user!.id,
    })),
  });
});

const messageSchema = z.object({ body: z.string().trim().min(1).max(MAX_MESSAGE) });

chatRouter.post(
  '/conversations/:id/messages',
  requireAuth('rider', 'customer'),
  rateLimit({ bucket: 'messages', max: 30, windowMs: 60 * 1000, key: (req) => req.user!.id }),
  (req, res) => {
    const conv = membership(req.params.id, req.user!.id);
    if (!conv) return res.status(404).json({ error: 'not_found' });
    const peerId = peerOf(conv, req.user!.id);
    if (isBlocked(req.user!.id, peerId)) {
      return res.status(403).json({ error: 'blocked', message: 'This conversation is unavailable.' });
    }
    const guard = sendGuard(conv, req.user!.id);
    if (!guard.ok) return res.status(guard.status).json({ error: guard.code, message: guard.message });
    const parsed = messageSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'validation_failed', message: `Messages can be 1–${MAX_MESSAGE} characters.` });
    }
    const { message, event } = insertMessage(conv.id, req.user!.id, parsed.data.body);
    publishToUser(peerId, 'message:new', event);
    notify({
      userId: peerId,
      type: 'message',
      title: `New message from ${req.user!.fullName}`,
      body: message.body.slice(0, 120),
      data: { conversationId: conv.id },
      respectPreference: 'messages',
    });
    res.status(201).json({ message });
  },
);

chatRouter.post('/conversations/:id/accept', requireAuth('rider', 'customer'), (req, res) => {
  const conv = membership(req.params.id, req.user!.id);
  if (!conv) return res.status(404).json({ error: 'not_found' });
  if (conv.status !== 'pending') return res.status(409).json({ error: 'not_pending' });
  if (conv.requested_by === req.user!.id) return res.status(403).json({ error: 'not_your_decision' });
  q.run("UPDATE conversations SET status = 'active' WHERE id = ?", conv.id);
  publishToUser(conv.requested_by, 'message:accepted', { conversationId: conv.id });
  notify({
    userId: conv.requested_by,
    type: 'message',
    title: 'Request accepted',
    body: `${req.user!.fullName} accepted your message request.`,
    data: { conversationId: conv.id },
    respectPreference: 'messages',
  });
  res.json({ ok: true, status: 'active' });
});

chatRouter.post('/conversations/:id/decline', requireAuth('rider', 'customer'), (req, res) => {
  const conv = membership(req.params.id, req.user!.id);
  if (!conv) return res.status(404).json({ error: 'not_found' });
  if (conv.status !== 'pending') return res.status(409).json({ error: 'not_pending' });
  if (conv.requested_by === req.user!.id) return res.status(403).json({ error: 'not_your_decision' });
  q.run("UPDATE conversations SET status = 'declined', declined_at = ? WHERE id = ?", nowIso(), conv.id);
  res.json({ ok: true, status: 'declined', message: 'Declined. They will not be able to message you about this again for 30 days.' });
});

chatRouter.post('/conversations/:id/read', requireAuth('rider', 'customer'), (req, res) => {
  const conv = membership(req.params.id, req.user!.id);
  if (!conv) return res.status(404).json({ error: 'not_found' });
  const ts = nowIso();
  q.run(
    'UPDATE messages SET read_at = ? WHERE conversation_id = ? AND sender_id != ? AND read_at IS NULL',
    ts,
    conv.id,
    req.user!.id,
  );
  publishToUser(peerOf(conv, req.user!.id), 'message:read', { conversationId: conv.id, at: ts });
  res.json({ ok: true, at: ts });
});

/** Presence lookup for a conversation peer only — never a directory. */
chatRouter.get(
  '/presence/:userId',
  requireAuth('rider', 'customer'),
  rateLimit({ bucket: 'presence-lookup', max: 60, windowMs: 60 * 1000, key: (req) => req.user!.id }),
  (req, res) => {
    const target = q.get<any>('SELECT id, role, status FROM users WHERE id = ?', req.params.userId);
    if (!target) return res.status(404).json({ error: 'not_found' });
    const sharesConversation = q.get(
      'SELECT 1 FROM conversations WHERE (user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?)',
      req.user!.id,
      target.id,
      target.id,
      req.user!.id,
    );
    // Presence is only meaningful between people already talking to each other.
    // Both sides are checked so neither customer nor rider can be polled by a stranger.
    if (!sharesConversation) return res.status(403).json({ error: 'forbidden' });
    const blocked = q.get(
      'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)',
      req.user!.id,
      target.id,
      target.id,
      req.user!.id,
    );
    if (blocked) return res.status(404).json({ error: 'not_found' });
    res.json({
      userId: target.id,
      online: target.status === 'active' && presenceOf(target.id) === 'online',
    });
  },
);
