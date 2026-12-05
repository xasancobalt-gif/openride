/**
 * Risk signals.
 *
 * These heuristics exist to *point a human at something*, never to punish. No
 * automated path in OpenRide suspends, hides or restricts an account; the only
 * automatic actions are rate limits and the protective defaults described in
 * docs/SAFETY.md (message-request approval, one-message intro).
 *
 * Signals are stored without message bodies or coordinates — a score, a label and
 * a short factual detail string.
 */
import crypto from 'node:crypto';
import { nowIso, q } from '../db.js';

export interface RiskSignal {
  signal: string;
  score: number;
  detail: string;
}

/** Cheap, transparent heuristics for an individual message (no ML, no scoring of people). */
export function messageRisk(body: string): { score: number; tags: string[] } {
  const text = body.toLowerCase();
  const tags: string[] = [];
  let score = 0;
  if (/(https?:\/\/|www\.)/i.test(body)) {
    tags.push('link');
    score += 15;
  }
  if (/(\+?\d[\d\s-]{8,}\d)/.test(body)) {
    tags.push('phone_number');
    score += 10;
  }
  if (/(upi|paytm|gpay|phonepe|neft|bank account|transfer)/i.test(text)) {
    tags.push('payment_language');
    score += 25;
  }
  if (/(\bwhatsapp\b|\btelegram\b|\binstagram\b|\bsnapchat\b)/i.test(text)) {
    tags.push('offsite_contact_push');
    score += 10;
  }
  if (body.length > 60 && body === body.toUpperCase()) {
    tags.push('shouting');
    score += 5;
  }
  if (/(free|guaranteed|earn money|job offer|loan)/i.test(text)) {
    tags.push('promotional');
    score += 10;
  }
  return { score, tags };
}

/** Recompute the flag set for every active account. Runs on a timer and on demand. */
export function refreshRiskFlags(): number {
  const now = Date.now();
  const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
  const users = q.all<any>("SELECT id, created_at FROM users WHERE status = 'active' AND role != 'admin'");
  let written = 0;

  const upsert = (userId: string, signal: string, score: number, detail: string) => {
    const existing = q.get<any>('SELECT * FROM risk_flags WHERE user_id = ? AND signal = ?', userId, signal);
    if (existing) {
      if (existing.status !== 'open') return; // a human already reviewed this signal
      q.run('UPDATE risk_flags SET score = ?, detail = ? WHERE id = ?', score, detail, existing.id);
    } else {
      q.run(
        `INSERT INTO risk_flags (id, user_id, signal, score, detail, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'open', ?)`,
        crypto.randomUUID(),
        userId,
        signal,
        score,
        detail,
        nowIso(),
      );
    }
    written++;
  };

  for (const user of users) {
    const reporters = q.get<any>(
      'SELECT COUNT(DISTINCT reporter_id) AS n FROM reports WHERE reported_id = ? AND created_at > ?',
      user.id,
      iso(30 * 86400_000),
    )!.n as number;
    if (reporters >= 3) {
      upsert(user.id, 'reported_by_multiple', Math.min(95, 55 + (reporters - 3) * 10), `${reporters} different people reported this account in 30 days.`);
    }

    // Repeated reporting: many reports filed by this account in a short window,
    // especially against several distinct people. A moderator decides whether it
    // is diligence or abuse of the reporting system; nothing happens automatically.
    const filed = q.get<any>(
      'SELECT COUNT(*) AS n, COUNT(DISTINCT reported_id) AS targets FROM reports WHERE reporter_id = ? AND created_at > ?',
      user.id,
      iso(30 * 86400_000),
    )!;
    const dismissed = q.get<any>(
      "SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at > ? AND case_status = 'resolved_dismissed'",
      user.id,
      iso(30 * 86400_000),
    )!.n as number;
    if ((filed.n as number) >= 5 || (filed.targets as number) >= 4 || dismissed >= 2) {
      const score = Math.min(80, 30 + (filed.n as number) * 4 + dismissed * 10);
      upsert(
        user.id,
        'report_farming',
        score,
        `${filed.n} report(s) against ${filed.targets} distinct account(s) in 30 days; ${dismissed} dismissed. Review before drawing any conclusion.`,
      );
    }

    const blocksAfterContact = q.get<any>(
      `SELECT COUNT(*) AS n FROM blocks b
        WHERE b.blocked_id = ? AND b.created_at > ?
          AND EXISTS (
            SELECT 1 FROM conversations c
             WHERE ((c.user_a = b.blocker_id AND c.user_b = b.blocked_id)
                 OR (c.user_a = b.blocked_id AND c.user_b = b.blocker_id))
          )`,
      user.id,
      iso(72 * 3600_000),
    )!.n as number;
    if (blocksAfterContact >= 3) {
      upsert(user.id, 'blocked_after_contact', Math.min(90, 50 + (blocksAfterContact - 3) * 10), `${blocksAfterContact} people blocked this account within 72h of first contact.`);
    }

    const burst = q.get<any>(
      `SELECT COUNT(*) AS n FROM messages WHERE sender_id = ? AND created_at > ?`,
      user.id,
      iso(3600_000),
    )!.n as number;
    if (burst >= 60) {
      upsert(user.id, 'message_volume', 40, `${burst} messages in the last hour.`);
    }

    const ageHours = (now - new Date(user.created_at).getTime()) / 3600_000;
    if (ageHours < 48) {
      const starts = q.get<any>(
        'SELECT COUNT(*) AS n FROM conversations WHERE requested_by = ? OR (user_a = ? AND created_at > ?) OR (user_b = ? AND created_at > ?)',
        user.id,
        user.id,
        iso(48 * 3600_000),
        user.id,
        iso(48 * 3600_000),
      )!.n as number;
      if (starts >= 8) upsert(user.id, 'new_account_burst', 45, `${starts} conversations opened within 48h of signup.`);
    }
  }
  return written;
}

export function openFlags(limit = 50) {
  return q.all<any>(
    `SELECT f.*, u.full_name, u.role, u.status AS user_status
       FROM risk_flags f JOIN users u ON u.id = f.user_id
      WHERE f.status = 'open'
      ORDER BY f.score DESC, f.created_at DESC
      LIMIT ?`,
    limit,
  );
}
