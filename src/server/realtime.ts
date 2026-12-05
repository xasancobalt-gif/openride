/**
 * In-process realtime hub built on Server-Sent Events.
 *
 * SSE was chosen over WebSockets because it survives restrictive proxies,
 * reconnects automatically in the browser and needs no extra dependency.
 * For multi-instance deployments, publish through PostgreSQL LISTEN/NOTIFY
 * (or Redis pub/sub) and fan out to the local connections held here — see
 * docs/ARCHITECTURE.md.
 */
import type { Response } from 'express';
import crypto from 'node:crypto';
import { nowIso, q } from './db.js';

interface Client {
  id: string;
  userId: string;
  role: string;
  res: Response;
}

const clients = new Map<string, Client>();

export function addClient(userId: string, role: string, res: Response): string {
  const id = crypto.randomUUID();
  clients.set(id, { id, userId, role, res });
  return id;
}

export function removeClient(id: string) {
  clients.delete(id);
}

export function send(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function publishToUser(userId: string, event: string, data: unknown) {
  let delivered = 0;
  for (const c of clients.values()) {
    if (c.userId !== userId) continue;
    try {
      send(c.res, event, data);
      delivered++;
    } catch {
      clients.delete(c.id);
    }
  }
  return delivered;
}

export function publishToRole(role: string, event: string, data: unknown, excludeUserId?: string) {
  for (const c of clients.values()) {
    if (c.role !== role || c.userId === excludeUserId) continue;
    try {
      send(c.res, event, data);
    } catch {
      clients.delete(c.id);
    }
  }
}

export function onlineUserIds(): Set<string> {
  return new Set([...clients.values()].map((c) => c.userId));
}

export function connectionCount(): number {
  return clients.size;
}

/** Persist + push a notification, respecting the user's preferences. */
export function notify(opts: {
  userId: string;
  type: string;
  title: string;
  body?: string;
  data?: Record<string, unknown>;
  respectPreference?: 'messages' | 'nearby' | null;
}) {
  if (opts.respectPreference) {
    const prefs = q.get<any>('SELECT notif_messages, notif_nearby FROM preferences WHERE user_id = ?', opts.userId);
    if (prefs) {
      if (opts.respectPreference === 'messages' && !prefs.notif_messages) return;
      if (opts.respectPreference === 'nearby' && !prefs.notif_nearby) return;
    }
  }
  const id = crypto.randomUUID();
  q.run(
    `INSERT INTO notifications (id, user_id, type, title, body, data, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id,
    opts.userId,
    opts.type,
    opts.title,
    opts.body || null,
    opts.data ? JSON.stringify(opts.data) : null,
    nowIso(),
  );
  publishToUser(opts.userId, 'notification', {
    id,
    type: opts.type,
    title: opts.title,
    body: opts.body || null,
    data: opts.data || null,
    createdAt: nowIso(),
  });
}
