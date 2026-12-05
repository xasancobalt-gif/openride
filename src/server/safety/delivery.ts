/**
 * Outbound delivery (SMS / email / operator webhook).
 *
 * OpenRide deliberately ships **no** messaging provider in-tree: providers need
 * accounts, secrets, per-message costs and data-processing agreements. Instead
 * there is one documented boundary — `SAFETY_WEBHOOK_URL` — that receives a JSON
 * payload per message. Operators point it at MSG91/Twilio/SES/Postmark/a queue.
 *
 * Every attempt is written to the `deliveries` table with an honest status:
 *
 *   queued          accepted, delivery attempt in progress
 *   sent            the gateway returned 2xx (not a guarantee of human receipt)
 *   failed          gateway error; `error` holds the reason
 *   not_configured  no gateway configured — the message was *not* sent
 *   skipped         recipient asked not to be notified on this channel
 *
 * The UI surfaces these statuses verbatim. Nothing claims that a message was
 * delivered when it was not, and nothing claims emergency services were called.
 */
import crypto from 'node:crypto';
import { env } from '../env.js';
import { nowIso, q } from '../db.js';

export type Channel = 'sms' | 'email' | 'webhook' | 'inapp';
export type DeliveryStatus = 'queued' | 'sent' | 'failed' | 'not_configured' | 'skipped';

export interface DeliveryInput {
  userId?: string | null;
  contactId?: string | null;
  channel: Channel;
  template: string;
  subject?: string | null;
  body: string;
  destination?: string | null;
  sosEventId?: string | null;
  checkinId?: string | null;
  reportId?: string | null;
}

export interface DeliveryResult {
  id: string;
  channel: Channel;
  status: DeliveryStatus;
  error: string | null;
  configured: boolean;
}

/** Keep only the last two characters visible: "+91 98•••••210". */
export function maskDestination(value: string | null | undefined): string | null {
  if (!value) return null;
  const clean = String(value).trim();
  if (clean.includes('@')) {
    const [local, domain] = clean.split('@');
    const head = local.slice(0, 2);
    return `${head}${'•'.repeat(Math.max(2, local.length - 2))}@${domain}`;
  }
  const tail = clean.slice(-3);
  return `${'•'.repeat(Math.max(3, clean.length - 3))}${tail}`;
}

export function gatewayConfigured(): boolean {
  return !!env.SAFETY_WEBHOOK_URL;
}

export function gatewayName(): string {
  return gatewayConfigured() ? env.SAFETY_WEBHOOK_NAME : 'No delivery gateway configured';
}

async function postToGateway(payload: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  if (!gatewayConfigured()) return { ok: false, error: 'not_configured' };
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'OpenRide-Safety/1.0',
  };
  if (env.SAFETY_WEBHOOK_SECRET) {
    headers['X-OpenRide-Signature'] = crypto
      .createHmac('sha256', env.SAFETY_WEBHOOK_SECRET)
      .update(body)
      .digest('hex');
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(env.SAFETY_WEBHOOK_URL, { method: 'POST', headers, body, signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, error: `gateway returned ${res.status}` };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.name === 'AbortError' ? 'gateway timed out' : 'gateway unreachable' };
  }
}

/**
 * Record and attempt a delivery. Never throws: a failed notification must not
 * break the emergency flow that triggered it.
 */
export async function deliver(input: DeliveryInput): Promise<DeliveryResult> {
  const id = crypto.randomUUID();
  const configured = input.channel === 'inapp' || gatewayConfigured();
  const initial: DeliveryStatus = configured ? 'queued' : 'not_configured';
  q.run(
    `INSERT INTO deliveries (id, user_id, contact_id, channel, template, subject, body, destination,
                             status, error, provider, sos_event_id, checkin_id, report_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.userId ?? null,
    input.contactId ?? null,
    input.channel,
    input.template,
    input.subject ?? null,
    input.body,
    maskDestination(input.destination),
    initial,
    configured ? null : 'No delivery gateway is configured for this instance.',
    configured ? (input.channel === 'inapp' ? 'inapp' : env.SAFETY_WEBHOOK_NAME) : null,
    input.sosEventId ?? null,
    input.checkinId ?? null,
    input.reportId ?? null,
    nowIso(),
  );

  if (!configured) return { id, channel: input.channel, status: 'not_configured', error: 'not_configured', configured };

  if (input.channel === 'inapp') {
    q.run("UPDATE deliveries SET status = 'sent', sent_at = ? WHERE id = ?", nowIso(), id);
    return { id, channel: input.channel, status: 'sent', error: null, configured };
  }

  const result = await postToGateway({
    id,
    channel: input.channel,
    template: input.template,
    to: input.destination,
    subject: input.subject ?? null,
    body: input.body,
    createdAt: nowIso(),
    meta: { sosEventId: input.sosEventId ?? null, checkinId: input.checkinId ?? null, reportId: input.reportId ?? null },
  });

  if (result.ok) {
    q.run("UPDATE deliveries SET status = 'sent', sent_at = ? WHERE id = ?", nowIso(), id);
    return { id, channel: input.channel, status: 'sent', error: null, configured };
  }
  q.run("UPDATE deliveries SET status = 'failed', error = ? WHERE id = ?", result.error || 'unknown error', id);
  return { id, channel: input.channel, status: 'failed', error: result.error || 'unknown error', configured };
}

export function deliveryStatusLabel(status: DeliveryStatus): string {
  switch (status) {
    case 'sent':
      return 'Handed to the gateway';
    case 'queued':
      return 'Sending…';
    case 'failed':
      return 'Failed';
    case 'not_configured':
      return 'Not sent — no gateway configured';
    default:
      return 'Skipped';
  }
}
