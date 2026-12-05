import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from './icons';
import { Badge, Button, Modal, Toggle } from './ui';
import { api, ApiError } from '../lib/api';
import { useToast } from '../lib/store';

/**
 * Emergency SOS.
 *
 * Design commitments:
 *   • Two-step: a 5-second countdown you can cancel, then dispatch.
 *   • It never says police/ambulance were contacted — it shows the emergency
 *     number to dial and the exact delivery status of every trusted contact.
 *   • Nothing is invented: if GPS is unavailable we send "no location" rather
 *     than a guess, and if no gateway is configured the UI says the message was
 *     not delivered.
 */

interface SosContact {
  id: string;
  name: string;
  channel: 'sms' | 'email' | 'inapp';
  verified: boolean;
  notifySos: boolean;
  canSeeLocation: boolean;
  active: boolean;
}

interface SosDelivery {
  contactId: string;
  contactName: string;
  channel: string;
  destination: string | null;
  status: 'queued' | 'sent' | 'failed' | 'not_configured' | 'skipped';
  error?: string | null;
}

interface SosEvent {
  id: string;
  status: 'active' | 'cancelled' | 'resolved';
  triggeredAt: string;
  shareLocation: boolean;
  position: { lat: number; lng: number } | null;
  accuracyM: number | null;
  locationUpdatedAt: string | null;
}

export function SosLauncher() {
  const { push } = useToast();
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'countdown' | 'active'>('idle');
  const [countdown, setCountdown] = useState(5);
  const [shareLocation, setShareLocation] = useState(true);
  const [contacts, setContacts] = useState<SosContact[]>([]);
  const [configured, setConfigured] = useState(true);
  const [gatewayLabel, setGatewayLabel] = useState('');
  const [emergencyNumber, setEmergencyNumber] = useState('112');
  const [event, setEvent] = useState<SosEvent | null>(null);
  const [deliveries, setDeliveries] = useState<SosDelivery[]>([]);
  const [disclaimer, setDisclaimer] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [locationState, setLocationState] = useState<'idle' | 'ok' | 'unavailable'>('idle');
  const timer = useRef<number | null>(null);

  const loadSummary = useCallback(async () => {
    try {
      const data = await api.get<any>('/safety');
      setContacts(data.contacts.filter((c: SosContact) => c.notifySos && c.active));
      setConfigured(data.delivery.configured);
      setGatewayLabel(data.delivery.label);
      setEmergencyNumber(data.emergency.number);
      if (data.activeSos) {
        setEvent(data.activeSos);
        setPhase('active');
        setDeliveries([]);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  // Keep the panel honest: poll while an alert is active (works without SSE).
  useEffect(() => {
    if (!event || event.status !== 'active') return;
    const id = window.setInterval(async () => {
      try {
        const data = await api.get<{ event: SosEvent | null }>('/safety/sos/active');
        if (!data.event) {
          setEvent(null);
          setPhase('idle');
        } else {
          setEvent(data.event);
        }
      } catch {
        /* offline — the panel keeps showing the last known state */
      }
    }, 15000);
    return () => window.clearInterval(id);
  }, [event]);

  const readPosition = () =>
    new Promise<{ lat: number; lng: number; accuracy: number } | null>((resolve) => {
      if (!('geolocation' in navigator)) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6), accuracy: pos.coords.accuracy }),
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 8000 },
      );
    });

  const dispatch = async () => {
    setBusy(true);
    try {
      let position: { lat: number; lng: number; accuracy: number } | null = null;
      if (shareLocation) {
        position = await readPosition();
        setLocationState(position ? 'ok' : 'unavailable');
      }
      const res = await api.post<any>('/safety/sos', {
        lat: position?.lat ?? null,
        lng: position?.lng ?? null,
        accuracyM: position?.accuracy ?? null,
        source: position ? 'gps' : 'none',
        shareLocation: shareLocation && !!position,
        note: undefined,
      });
      setEvent(res.event);
      setDeliveries(res.deliveries ?? []);
      setDisclaimer(res.disclaimer ?? '');
      setPhase('active');
      push({
        title: 'Emergency alert created',
        description:
          res.contactsConfigured === 0
            ? 'You have no trusted contacts yet — call emergency services directly.'
            : res.deliveryConfigured
              ? `Alert sent to ${res.contactsConfigured} contact${res.contactsConfigured === 1 ? '' : 's'} via ${gatewayLabel || 'your gateway'}.`
              : 'Alert recorded, but no delivery gateway is configured — your contacts were NOT reached.',
        tone: res.deliveryConfigured ? 'success' : 'error',
      });
    } catch (err) {
      push({ title: 'Could not raise the alert', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const startCountdown = () => {
    setPhase('countdown');
    setCountdown(5);
    let remaining = 5;
    timer.current = window.setInterval(() => {
      remaining -= 1;
      setCountdown(remaining);
      if (remaining <= 0) {
        if (timer.current) window.clearInterval(timer.current);
        timer.current = null;
        dispatch();
      }
    }, 1000);
  };

  const cancelCountdown = () => {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
    setPhase('idle');
    setCountdown(5);
    // An accidental activation is dismissed completely: no alert was sent and the
    // sheet closes instead of leaving the person on a confirmation screen.
    setOpen(false);
    push({ title: 'Alert cancelled', description: 'Nothing was sent to your contacts.', tone: 'info' });
  };

  const refreshLocation = async () => {
    if (!event) return;
    const position = await readPosition();
    if (!position) {
      setLocationState('unavailable');
      push({ title: 'Location unavailable', description: 'Your device did not return a fix. The alert is unchanged.', tone: 'error' });
      return;
    }
    try {
      await api.post(`/safety/sos/${event.id}/location`, { ...position, accuracyM: position.accuracy, source: 'gps' });
      setLocationState('ok');
      push({ title: 'Location updated', description: 'Your latest position is now part of the alert.', tone: 'success' });
    } catch (err) {
      push({ title: 'Could not update location', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const close = async (endpoint: 'cancel' | 'resolve') => {
    if (!event) return;
    setBusy(true);
    try {
      await api.post(`/safety/sos/${event.id}/${endpoint}`, endpoint === 'resolve' ? { note: 'Marked safe by the account owner.' } : {});
      setEvent(null);
      setDeliveries([]);
      setPhase('idle');
      push({
        title: endpoint === 'cancel' ? 'Alert cancelled' : 'Marked as safe',
        description:
          endpoint === 'cancel'
            ? 'Your contacts receive a withdrawal note (delivery status is shown in Safety).'
            : 'The alert is closed and the stored position has been deleted.',
        tone: 'success',
      });
      loadSummary();
    } catch (err) {
      push({ title: 'Could not update the alert', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => () => {
    if (timer.current) window.clearInterval(timer.current);
  }, []);

  const active = event?.status === 'active';

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-20 right-4 z-[500] flex items-center gap-2 rounded-full px-4 py-3 text-sm font-bold shadow-float transition-transform active:scale-95 lg:bottom-6 lg:right-6"
        style={{ background: 'var(--danger)', color: 'white', boxShadow: '0 12px 30px -10px rgba(255,72,72,0.8)' }}
        aria-label={active ? 'Emergency alert is active — open' : 'Emergency SOS'}
      >
        <Icon name="alert" size={18} />
        {active ? 'Alert active' : 'SOS'}
        {active && <span className="ml-1 h-2 w-2 animate-pulse rounded-full bg-white" />}
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={active ? 'Emergency alert active' : 'Emergency help'}
        description={
          active
            ? 'Your alert is open. Keep this page open if you can.'
            : 'This alerts the trusted contacts you chose, with your latest location if you allow it.'
        }
      >
        {/* ---------------- idle / confirm ---------------- */}
        {!active && phase !== 'countdown' && (
          <div className="space-y-4">
            <div
              className="rounded-xl border p-3 text-xs leading-relaxed"
              style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 8%, transparent)', color: 'var(--ink)' }}
            >
              <strong className="font-semibold">OpenRide does not call the police or an ambulance.</strong>{' '}
              If you are in immediate danger, dial <a className="underline" href={`tel:${emergencyNumber}`}>{emergencyNumber}</a> yourself. This
              button messages your own trusted contacts.
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>
                Will be alerted ({contacts.length})
              </p>
              {contacts.length === 0 ? (
                <div className="rounded-xl border p-3 text-xs" style={{ borderColor: 'var(--border)', color: 'var(--ink-2)' }}>
                  You have no trusted contacts yet.{' '}
                  <Link className="underline" to="/app/safety" onClick={() => setOpen(false)}>
                    Add one now
                  </Link>{' '}
                  — an alert without contacts reaches nobody.
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {contacts.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs" style={{ borderColor: 'var(--border)' }}>
                      <span className="truncate font-medium" style={{ color: 'var(--ink)' }}>{c.name}</span>
                      <span className="flex items-center gap-1.5" style={{ color: 'var(--ink-3)' }}>
                        <Badge tone="neutral">{c.channel.toUpperCase()}</Badge>
                        {!c.verified && <Badge tone="warn">Unverified</Badge>}
                        {c.canSeeLocation && <Icon name="pin" size={11} />}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <Toggle
              checked={shareLocation}
              onChange={setShareLocation}
              label="Include my location"
              description="A single latest position, shared only with contacts allowed to see it. It is deleted when the alert closes."
            />

            {!configured && (
              <p className="rounded-lg border p-2.5 text-[11px] leading-relaxed" style={{ borderColor: 'var(--warn)', color: 'var(--ink-2)' }}>
                No delivery gateway is configured on this instance, so SMS/email alerts cannot leave the server. The alert is still recorded
                and visible to you. Speak to your operator.
              </p>
            )}

            <Button variant="danger" full icon="alert" onClick={startCountdown} disabled={busy}>
              Start emergency alert
            </Button>
          </div>
        )}

        {/* ---------------- countdown ---------------- */}
        {phase === 'countdown' && (
          <div className="space-y-4 text-center">
            <div className="mx-auto grid h-24 w-24 place-items-center rounded-full" style={{ background: 'color-mix(in srgb, var(--danger) 16%, transparent)' }}>
              <span className="text-4xl font-bold" style={{ color: 'var(--danger)' }}>{countdown}</span>
            </div>
            <p className="text-sm font-medium" style={{ color: 'var(--ink)' }}>Alerting in {countdown} second{countdown === 1 ? '' : 's'}…</p>
            <p className="text-xs" style={{ color: 'var(--ink-3)' }}>Tap cancel if this was a mistake.</p>
            <Button variant="ghost" full onClick={cancelCountdown}>
              Cancel — I am safe
            </Button>
          </div>
        )}

        {/* ---------------- active ---------------- */}
        {active && event && (
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-xl border p-3" style={{ borderColor: 'var(--danger)', background: 'color-mix(in srgb, var(--danger) 8%, transparent)' }}>
              <div>
                <p className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>Alert open</p>
                <p className="text-[11px]" style={{ color: 'var(--ink-2)' }}>
                  Since {new Date(event.triggeredAt).toLocaleTimeString()} · {event.shareLocation ? 'location shared' : 'no location shared'}
                </p>
              </div>
              <Badge tone="danger">ACTIVE</Badge>
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>Delivery status</p>
              {deliveries.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--ink-3)' }}>
                  {contacts.length === 0
                    ? 'No contacts were configured.'
                    : 'Statuses are shown for alerts raised in this session. Check Safety → delivery log for the full record.'}
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {deliveries.map((d) => (
                    <li key={d.contactId} className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs" style={{ borderColor: 'var(--border)' }}>
                      <span className="truncate font-medium" style={{ color: 'var(--ink)' }}>{d.contactName}</span>
                      <Badge tone={d.status === 'sent' ? 'ok' : d.status === 'not_configured' ? 'warn' : 'danger'}>
                        {d.status === 'sent' ? 'Sent to gateway' : d.status === 'not_configured' ? 'Not sent — no gateway' : d.status === 'failed' ? 'Failed' : 'Sending'}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {locationState === 'unavailable' && (
              <p className="rounded-lg border p-2.5 text-[11px]" style={{ borderColor: 'var(--warn)', color: 'var(--ink-2)' }}>
                We could not read your GPS, so no location was shared. OpenRide will not guess.
              </p>
            )}

            <div className="grid gap-2">
              <a className="btn btn-dark" href={`tel:${emergencyNumber}`} style={{ textDecoration: 'none' }}>
                <Icon name="external" size={14} /> Call {emergencyNumber}
              </a>
              <Button variant="outline" icon="locate" onClick={refreshLocation}>
                Update my location
              </Button>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="ghost" loading={busy} onClick={() => close('cancel')}>
                  Cancel alert
                </Button>
                <Button variant="primary" loading={busy} onClick={() => close('resolve')}>
                  I am safe
                </Button>
              </div>
            </div>

            {disclaimer && <p className="text-[11px] leading-relaxed" style={{ color: 'var(--ink-3)' }}>{disclaimer}</p>}
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--ink-3)' }}>
              Delivery via {gatewayLabel || 'no gateway configured'}. A gateway accepting a message is not proof that a person read it.
            </p>
          </div>
        )}
      </Modal>
    </>
  );
}
