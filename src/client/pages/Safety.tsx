import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHeader, useDocumentTitle } from '../components/AppShell';
import { Icon } from '../components/icons';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Select,
  Tabs,
  Textarea,
  Toggle,
  relativeTime,
} from '../components/ui';
import { api, ApiError, type Me } from '../lib/api';
import { useAuth, useToast } from '../lib/store';
import { VerificationBadges } from '../components/VerificationBadges';

type Tab = 'overview' | 'contacts' | 'checkins' | 'location' | 'cases';

interface Contact {
  id: string;
  name: string;
  relationship: string | null;
  channel: 'sms' | 'email' | 'inapp';
  phoneMasked: string | null;
  emailMasked: string | null;
  verified: boolean;
  notifySos: boolean;
  notifyCheckin: boolean;
  canSeeLocation: boolean;
  active: boolean;
}

interface SafetySummary {
  emergency: { number: string; integrations: Record<string, boolean> };
  delivery: { configured: boolean; label: string };
  contacts: Contact[];
  activeSos: { id: string; triggeredAt: string } | null;
  recentSos: { id: string; status: string; triggeredAt: string }[];
  checkin: { id: string; label: string | null; intervalMinutes: number; dueAt: string; contactIds: string[] } | null;
  locationShare: { id: string; until: string } | null;
  sanctions: { kind: string; reason: string; endsAt: string | null }[];
  openCases: number;
  preferences: { sosShareLocation: boolean; sosShareMinutes: number; notifSafety: boolean };
}

interface MyCase {
  id: string;
  caseRef: string;
  category: string;
  status: string;
  severity: string;
  createdAt: string;
  reviewTarget: string | null;
  about: { id: string; fullName: string; role: string };
  canAppeal: boolean;
  resolution: string | null;
}

interface CaseDetail {
  id: string;
  caseRef: string;
  status: string;
  category: string;
  severity: string;
  role: 'reporter' | 'respondent';
  createdAt: string;
  about: { fullName: string };
  details: string | null;
  myResponse: string | null;
  canRespond: boolean;
  canAppeal: boolean;
  resolution: string | null;
  timeline: { kind: string; body: string; at: string }[];
  appeal: { id: string; status: string; decisionNote: string | null } | null;
}

const statusTone: Record<string, 'ok' | 'warn' | 'danger' | 'neutral' | 'brand' | 'info'> = {
  open: 'warn',
  triaged: 'warn',
  investigating: 'info',
  awaiting_response: 'info',
  appealed: 'brand',
  resolved_actioned: 'ok',
  resolved_dismissed: 'neutral',
};

const statusLabel: Record<string, string> = {
  open: 'Received',
  triaged: 'In review',
  investigating: 'Investigating',
  awaiting_response: 'Waiting for the other person',
  appealed: 'Under appeal',
  resolved_actioned: 'Resolved — action taken',
  resolved_dismissed: 'Resolved — no action',
};

export default function Safety() {
  useDocumentTitle('Safety centre');
  const { me, refresh } = useAuth();
  const { push } = useToast();
  const [params, setParams] = useSearchParams();
  const initial = (params.get('tab') as Tab) || 'overview';
  const [tab, setTab] = useState<Tab>(initial);
  const [summary, setSummary] = useState<SafetySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [deliveries, setDeliveries] = useState<any[]>([]);
  const [myCases, setMyCases] = useState<MyCase[]>([]);
  const [againstMe, setAgainstMe] = useState<{ cases: any[]; sanctions: any[] }>({ cases: [], sanctions: [] });
  const [openCase, setOpenCase] = useState<CaseDetail | null>(null);
  const [busy, setBusy] = useState(false);

  const [contactModal, setContactModal] = useState(false);
  const [contactForm, setContactForm] = useState({ name: '', relationship: '', phone: '', email: '', channel: 'sms', canSeeLocation: true });
  const [verifyState, setVerifyState] = useState<{ id: string; code: string; demo?: string } | null>(null);

  const [checkinModal, setCheckinModal] = useState(false);
  const [checkinForm, setCheckinForm] = useState({ label: '', intervalMinutes: 30, graceMinutes: 10, shareLocation: false, contactIds: [] as string[] });

  const [respondFor, setRespondFor] = useState<string | null>(null);
  const [respondBody, setRespondBody] = useState('');
  const [appealFor, setAppealFor] = useState<{ id: string; kind: 'sos' | 'report' | 'sanction' } | null>(null);
  const [appealBody, setAppealBody] = useState('');

  const load = useCallback(async () => {
    try {
      const [s, d, mine, against] = await Promise.all([
        api.get<SafetySummary>('/safety'),
        api.get<{ deliveries: any[] }>('/safety/deliveries'),
        api.get<{ reports: MyCase[] }>('/reports/mine'),
        api.get<{ cases: any[]; sanctions: any[] }>('/reports/against-me'),
      ]);
      setSummary(s);
      setDeliveries(d.deliveries);
      setMyCases(mine.reports);
      setAgainstMe(against);
    } catch (err) {
      push({ title: 'Could not load safety data', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    } finally {
      setLoading(false);
    }
  }, [push]);

  useEffect(() => {
    load();
  }, [load]);

  const setTabAndUrl = (next: Tab) => {
    setTab(next);
    params.set('tab', next);
    setParams(params, { replace: true });
  };

  const addContact = async () => {
    setBusy(true);
    try {
      await api.post('/safety/contacts', {
        name: contactForm.name,
        relationship: contactForm.relationship || undefined,
        phone: contactForm.channel !== 'email' ? contactForm.phone || undefined : undefined,
        email: contactForm.email || undefined,
        channel: contactForm.channel,
        canSeeLocation: contactForm.canSeeLocation,
      });
      push({ title: 'Trusted contact added', description: 'Verify them so you know the number or address is theirs.', tone: 'success' });
      setContactModal(false);
      setContactForm({ name: '', relationship: '', phone: '', email: '', channel: 'sms', canSeeLocation: true });
      load();
    } catch (err) {
      push({ title: 'Could not add contact', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const verifyContact = async (id: string) => {
    try {
      const res = await api.post<any>(`/safety/contacts/${id}/verify`, {});
      setVerifyState({ id, code: '', demo: res.demoCode });
      push({
        title: res.delivery.status === 'sent' ? 'Code sent' : 'Code created but not sent',
        description:
          res.delivery.status === 'sent'
            ? 'Ask your contact for the six digits.'
            : 'This instance has no delivery gateway configured, so the code could not be sent.',
        tone: res.delivery.status === 'sent' ? 'success' : 'error',
      });
    } catch (err) {
      push({ title: 'Could not start verification', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const confirmContact = async () => {
    if (!verifyState) return;
    try {
      await api.post(`/safety/contacts/${verifyState.id}/confirm`, { code: verifyState.code });
      push({ title: 'Contact verified', tone: 'success' });
      setVerifyState(null);
      load();
    } catch (err) {
      push({ title: 'Verification failed', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const toggleContact = async (c: Contact, patch: Record<string, unknown>) => {
    try {
      await api.patch(`/safety/contacts/${c.id}`, patch);
      load();
    } catch (err) {
      push({ title: 'Could not update', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const removeContact = async (c: Contact) => {
    try {
      await api.del(`/safety/contacts/${c.id}`);
      push({ title: `${c.name} removed`, tone: 'success' });
      load();
    } catch (err) {
      push({ title: 'Could not remove', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const startCheckin = async () => {
    setBusy(true);
    try {
      await api.post('/safety/checkins', checkinForm);
      push({ title: 'Check-in started', description: `We will remind you in ${checkinForm.intervalMinutes} minutes.`, tone: 'success' });
      setCheckinModal(false);
      load();
    } catch (err) {
      push({ title: 'Could not start check-in', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const heartbeatCheckin = async () => {
    if (!summary?.checkin) return;
    try {
      await api.post(`/safety/checkins/${summary.checkin.id}/heartbeat`, {});
      push({ title: 'Checked in', description: 'Timer restarted. Your contacts were not notified.', tone: 'success' });
      load();
    } catch (err) {
      push({ title: 'Could not check in', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const completeCheckin = async () => {
    if (!summary?.checkin) return;
    try {
      await api.post(`/safety/checkins/${summary.checkin.id}/complete`, {});
      push({ title: 'Check-in ended', description: 'You arrived safely. No further reminders.', tone: 'success' });
      load();
    } catch (err) {
      push({ title: 'Could not end the check-in', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const stopCheckin = async () => {
    if (!summary?.checkin) return;
    try {
      await api.post(`/safety/checkins/${summary.checkin.id}/cancel`, {});
      push({ title: 'Check-in stopped', tone: 'success' });
      load();
    } catch (err) {
      push({ title: 'Could not stop', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const shareLocation = async (minutes: number) => {
    const contacts = summary?.contacts.filter((c) => c.active && c.canSeeLocation) ?? [];
    if (!contacts.length) {
      push({ title: 'No eligible contacts', description: 'Allow a contact to see your location first.', tone: 'error' });
      return;
    }
    if (!('geolocation' in navigator)) {
      push({ title: 'No GPS in this browser', description: 'Location sharing needs device location.', tone: 'error' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          await api.post('/safety/share', {
            lat: +pos.coords.latitude.toFixed(6),
            lng: +pos.coords.longitude.toFixed(6),
            accuracyM: pos.coords.accuracy,
            minutes,
            contactIds: contacts.map((c) => c.id),
          });
          push({ title: `Location shared for ${minutes} minutes`, description: 'It is deleted automatically when the timer ends.', tone: 'success' });
          load();
        } catch (err) {
          push({ title: 'Could not share', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
        }
      },
      () => push({ title: 'Location unavailable', description: 'OpenRide will not guess your position.', tone: 'error' }),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const stopShare = async () => {
    if (!summary?.locationShare) return;
    await api.post(`/safety/share/${summary.locationShare.id}/stop`, {});
    push({ title: 'Sharing stopped', tone: 'success' });
    load();
  };

  const openCaseDetail = async (id: string) => {
    try {
      const res = await api.get<CaseDetail>(`/reports/${id}`);
      setOpenCase(res);
    } catch (err) {
      push({ title: 'Could not open case', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const sendResponse = async () => {
    if (!respondFor) return;
    try {
      await api.post(`/reports/${respondFor}/respond`, { body: respondBody });
      push({ title: 'Response sent', description: 'A moderator will weigh both accounts.', tone: 'success' });
      setRespondFor(null);
      setRespondBody('');
      load();
    } catch (err) {
      push({ title: 'Could not send', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const sendAppeal = async () => {
    if (!appealFor) return;
    try {
      if (appealFor.kind === 'report') await api.post(`/reports/${appealFor.id}/appeal`, { body: appealBody });
      else if (appealFor.kind === 'sanction') await api.post(`/sanctions/${appealFor.id}/appeal`, { body: appealBody });
      push({ title: 'Appeal filed', description: 'A moderator will review the decision.', tone: 'success' });
      setAppealFor(null);
      setAppealBody('');
      load();
    } catch (err) {
      push({ title: 'Could not file appeal', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const contacts = summary?.contacts ?? [];
  const activeContacts = contacts.filter((c) => c.active);
  const badges = (me as Me | null)?.verification;

  const checkinDue = useMemo(() => {
    if (!summary?.checkin) return null;
    const ms = new Date(summary.checkin.dueAt).getTime() - Date.now();
    if (ms <= 0) return 'overdue';
    const mins = Math.round(ms / 60000);
    return `${mins} min`;
  }, [summary?.checkin]);

  return (
    <>
      <PageHeader
        title="Safety centre"
        description="Emergency contacts, check-ins, location sharing and every case you are part of — in one place."
        action={
          <Link to="/app/verify" className="btn btn-outline btn-sm">
            <Icon name="shield" size={13} /> Verification
          </Link>
        }
      />

      <div className="mb-4">
        <Tabs
          tabs={[
            { id: 'overview' as Tab, label: 'Overview' },
            { id: 'contacts' as Tab, label: `Contacts (${activeContacts.length})` },
            { id: 'checkins' as Tab, label: 'Check-ins' },
            { id: 'location' as Tab, label: 'Location sharing' },
            { id: 'cases' as Tab, label: 'Cases' },
          ]}
          value={tab}
          onChange={setTabAndUrl}
        />
      </div>

      {loading && <p className="text-sm" style={{ color: 'var(--ink-3)' }}>Loading…</p>}

      {/* ------------------------------ overview ------------------------------ */}
      {!loading && tab === 'overview' && summary && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="p-5 lg:col-span-2">
            <div className="flex items-start gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl" style={{ background: 'color-mix(in srgb, var(--danger) 14%, transparent)', color: 'var(--danger)' }}>
                <Icon name="alert" size={20} />
              </span>
              <div className="min-w-0">
                <h2 className="text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>Emergency</h2>
                <p className="mt-0.5 text-xs leading-relaxed" style={{ color: 'var(--ink-2)' }}>
                  The SOS button is on every screen. It alerts your trusted contacts — it does not call the police or an ambulance.
                  In immediate danger, dial <a className="underline" href={`tel:${summary.emergency.number}`}>{summary.emergency.number}</a>.
                </p>
                {summary.activeSos ? (
                  <p className="mt-2 rounded-lg border px-2.5 py-2 text-xs" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
                    An alert is open since {relativeTime(summary.activeSos.triggeredAt)}. Use the SOS button to update or close it.
                  </p>
                ) : (
                  <p className="mt-2 text-[11px]" style={{ color: 'var(--ink-3)' }}>
                    {summary.delivery.configured
                      ? `Delivery via ${summary.delivery.label}.`
                      : 'No delivery gateway is configured on this instance — alerts are recorded but contacts are not reached by SMS/email.'}
                  </p>
                )}
              </div>
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              <button onClick={() => setTabAndUrl('contacts')} className="rounded-xl border p-3 text-left transition-colors" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}>
                <p className="text-xs font-semibold" style={{ color: 'var(--ink)' }}>Trusted contacts</p>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--ink-3)' }}>{activeContacts.length} configured · {activeContacts.filter((c) => c.verified).length} verified</p>
              </button>
              <button onClick={() => setTabAndUrl('checkins')} className="rounded-xl border p-3 text-left transition-colors" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}>
                <p className="text-xs font-semibold" style={{ color: 'var(--ink)' }}>Check-in</p>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--ink-3)' }}>{summary.checkin ? `Due in ${checkinDue}` : 'Not running'}</p>
              </button>
              <button onClick={() => setTabAndUrl('cases')} className="rounded-xl border p-3 text-left transition-colors" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}>
                <p className="text-xs font-semibold" style={{ color: 'var(--ink)' }}>Cases</p>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--ink-3)' }}>{summary.openCases} open · {summary.sanctions.length} restriction(s)</p>
              </button>
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>Your verification</h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-3)' }}>Badges describe what was checked. They are not a safety guarantee.</p>
            <div className="mt-3 space-y-2 text-xs" style={{ color: 'var(--ink-2)' }}>
              <Row label="Level" value={`${badges?.level ?? 1}`} />
              <Row label="Email" value={badges?.email.verified ? 'Verified' : 'Not verified'} ok={badges?.email.verified} />
              <Row label="Mobile" value={badges?.phone.verified ? 'Verified' : 'Not verified'} ok={badges?.phone.verified} />
              <Row label="Identity" value={badges?.identity.verified ? 'Reviewed' : (badges?.identity.status ?? 'Not started')} ok={badges?.identity.verified} />
              {me?.user.role === 'rider' && (
                <Row label="WomenConnect" value={badges?.womenConnect.eligible ? 'Eligible' : (badges?.womenConnect.status ?? 'Not started')} ok={badges?.womenConnect.eligible} />
              )}
            </div>
            <div className="mt-3">
              <VerificationBadges badges={badges ? { contactVerified: badges.email.verified || badges.phone.verified, identityVerified: badges.identity.verified, womenConnectEligible: badges.womenConnect.eligible, level: badges.level } : null} />
            </div>
            <Link to="/app/verify" className="btn btn-outline btn-sm mt-3 w-full">Manage verification</Link>
          </Card>

          <Card className="p-5 lg:col-span-3">
            <h2 className="text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>Notification delivery log</h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-3)' }}>
              What OpenRide actually attempted. A gateway accepting a message is not proof that a person read it.
            </p>
            <div className="mt-3 overflow-x-auto">
              {deliveries.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--ink-3)' }}>Nothing sent yet.</p>
              ) : (
                <table className="w-full min-w-[520px] text-left text-xs">
                  <thead>
                    <tr style={{ color: 'var(--ink-3)' }}>
                      <th className="pb-2 font-medium">When</th>
                      <th className="pb-2 font-medium">Type</th>
                      <th className="pb-2 font-medium">Channel</th>
                      <th className="pb-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deliveries.map((d) => (
                      <tr key={d.id} style={{ color: 'var(--ink-2)' }}>
                        <td className="py-1.5">{relativeTime(d.createdAt)}</td>
                        <td className="py-1.5">{d.template.replace(/_/g, ' ')}</td>
                        <td className="py-1.5 uppercase">{d.channel}</td>
                        <td className="py-1.5">
                          <Badge tone={d.status === 'sent' ? 'ok' : d.status === 'not_configured' ? 'warn' : 'danger'}>
                            {d.status === 'sent' ? 'Handed to gateway' : d.status === 'not_configured' ? 'Not sent — no gateway' : d.status}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* ------------------------------ contacts ------------------------------ */}
      {!loading && tab === 'contacts' && (
        <div className="space-y-4">
          <Card className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>Trusted contacts</h2>
                <p className="mt-0.5 max-w-xl text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>
                  Only you can see this list — moderators cannot. Contacts receive your emergency alerts and, if you allow it, your location.
                </p>
              </div>
              <Button size="sm" icon="plus" onClick={() => setContactModal(true)}>Add contact</Button>
            </div>

            <div className="mt-4 space-y-2">
              {activeContacts.length === 0 && (
                <EmptyState icon="users" title="No trusted contacts yet" description="An emergency alert with no contacts reaches nobody. Add one person you trust." action={<Button size="sm" onClick={() => setContactModal(true)}>Add your first contact</Button>} />
              )}
              {activeContacts.map((c) => (
                <div key={c.id} className="rounded-xl border p-3" style={{ borderColor: 'var(--border)' }}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--ink)' }}>
                        {c.name}
                        {c.verified ? <Badge tone="ok">Verified</Badge> : <Badge tone="warn">Unverified</Badge>}
                        <Badge tone="neutral">{c.channel.toUpperCase()}</Badge>
                      </p>
                      <p className="mt-0.5 text-[11px]" style={{ color: 'var(--ink-3)' }}>
                        {c.relationship ? `${c.relationship} · ` : ''}
                        {c.phoneMasked || c.emailMasked || 'in-app only'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {!c.verified && <Button size="sm" variant="outline" onClick={() => verifyContact(c.id)}>Verify</Button>}
                      <button onClick={() => removeContact(c)} className="btn btn-danger btn-sm" aria-label={`Remove ${c.name}`}>
                        <Icon name="trash" size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 grid gap-2 sm:grid-cols-3">
                    <Toggle checked={c.notifySos} onChange={(v) => toggleContact(c, { notifySos: v })} label="Emergency alerts" />
                    <Toggle checked={c.notifyCheckin} onChange={(v) => toggleContact(c, { notifyCheckin: v })} label="Missed check-ins" />
                    <Toggle checked={c.canSeeLocation} onChange={(v) => toggleContact(c, { canSeeLocation: v })} label="May see my location" />
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] leading-relaxed" style={{ color: 'var(--ink-3)' }}>
              Verification confirms that the number or address belongs to the person you named. Unverified contacts still receive alerts, but
              you cannot be sure who is on the other end.
            </p>
          </Card>
        </div>
      )}

      {/* ------------------------------ check-ins ------------------------------ */}
      {!loading && tab === 'checkins' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <h2 className="text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>Safety check-in</h2>
            <p className="mt-0.5 text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>
              A timer you confirm periodically. If you miss a window, your contacts are told a check-in was <em>missed</em> — never that
              something happened. Background timers are unreliable on mobile: keep this tab open.
            </p>
            {summary?.checkin ? (
              <div className="mt-4 rounded-xl border p-3" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>{summary.checkin.label || 'Check-in running'}</p>
                    <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>Every {summary.checkin.intervalMinutes} min · next due in {checkinDue}</p>
                  </div>
                  <Badge tone={checkinDue === 'overdue' ? 'danger' : 'ok'}>{checkinDue === 'overdue' ? 'Overdue' : 'Active'}</Badge>
                </div>
                <div className="mt-3 flex gap-2">
                  <Button size="sm" variant="primary" icon="check" onClick={heartbeatCheckin}>I am fine</Button>
                  <Button size="sm" variant="ghost" onClick={completeCheckin}>I arrived — end</Button>
                  <Button size="sm" variant="ghost" onClick={stopCheckin}>Stop</Button>
                </div>
              </div>
            ) : (
              <Button className="mt-4" icon="clock" onClick={() => setCheckinModal(true)}>Start a check-in</Button>
            )}
          </Card>
          <Card className="p-5">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>What a missed check-in does</h3>
            <ul className="mt-2 space-y-2 text-xs leading-relaxed" style={{ color: 'var(--ink-2)' }}>
              <li className="flex gap-2"><Icon name="check" size={13} /> Contacts allowed to receive check-in messages get one factual note with the time it was due.</li>
              <li className="flex gap-2"><Icon name="check" size={13} /> No SOS is raised, no account action is taken, no location is added.</li>
              <li className="flex gap-2"><Icon name="check" size={13} /> You see it in your own notifications and can restart the timer.</li>
              <li className="flex gap-2"><Icon name="alert" size={13} /> Phones may pause timers when the tab is closed — the check-in resumes when you return.</li>
            </ul>
          </Card>
        </div>
      )}

      {/* --------------------------- location sharing -------------------------- */}
      {!loading && tab === 'location' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <h2 className="text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>Share my location</h2>
            <p className="mt-0.5 text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>
              Sends one link with your latest position to the contacts you allow. It expires automatically and the coordinates are deleted
              when it does. This is not a live trail.
            </p>
            {summary?.locationShare ? (
              <div className="mt-4 rounded-xl border p-3" style={{ borderColor: 'var(--brand)', background: 'color-mix(in srgb, var(--brand) 8%, transparent)' }}>
                <p className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>Sharing until {new Date(summary.locationShare.until).toLocaleTimeString()}</p>
                <Button size="sm" variant="ghost" className="mt-2" onClick={stopShare}>Stop now</Button>
              </div>
            ) : (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="sm" icon="locate" onClick={() => shareLocation(30)}>Share for 30 min</Button>
                <Button size="sm" variant="ghost" onClick={() => shareLocation(120)}>Share for 2 hours</Button>
              </div>
            )}
            {activeContacts.filter((c) => c.canSeeLocation).length === 0 && (
              <p className="mt-3 text-[11px]" style={{ color: 'var(--warn)' }}>
                No contact is currently allowed to see your location. Allow one on the Contacts tab first.
              </p>
            )}
          </Card>
          <Card className="p-5">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>Location rules that always apply</h3>
            <ul className="mt-2 space-y-2 text-xs leading-relaxed" style={{ color: 'var(--ink-2)' }}>
              <li className="flex gap-2"><Icon name="lock" size={13} /> Your map position is only shown while you are online, and only to signed-in customers.</li>
              <li className="flex gap-2"><Icon name="lock" size={13} /> Going offline or pausing deletes the stored coordinates immediately.</li>
              <li className="flex gap-2"><Icon name="lock" size={13} /> Moderators see whether you share a location — never where.</li>
              <li className="flex gap-2"><Icon name="lock" size={13} /> Approximate mode rounds your marker, and distances are computed from the rounded point.</li>
            </ul>
            <Link to="/app/settings" className="btn btn-outline btn-sm mt-3">Map privacy settings</Link>
          </Card>
        </div>
      )}

      {/* -------------------------------- cases ------------------------------- */}
      {!loading && tab === 'cases' && (
        <div className="space-y-4">
          {summary && summary.sanctions.length > 0 && (
            <Card className="p-5" >
              <h2 className="text-[15px] font-semibold" style={{ color: 'var(--danger)' }}>Restrictions on your account</h2>
              <div className="mt-2 space-y-2">
                {againstMe.sanctions.map((s) => (
                  <div key={s.id} className="rounded-xl border p-3" style={{ borderColor: 'var(--border)' }}>
                    <p className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>{s.kind.replace(/_/g, ' ')}</p>
                    <p className="mt-0.5 text-[11px]" style={{ color: 'var(--ink-3)' }}>
                      {s.reason} · {s.endsAt ? `until ${new Date(s.endsAt).toLocaleDateString()}` : 'no end date'}
                    </p>
                    {s.appeal ? (
                      <Badge tone="brand" className="mt-1">Appeal {s.appeal.status}</Badge>
                    ) : (
                      <Button size="sm" variant="outline" className="mt-2" onClick={() => setAppealFor({ id: s.id, kind: 'sanction' })}>Appeal this</Button>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card className="p-5">
            <h2 className="text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>Cases I reported</h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-3)' }}>Filing a report never suspends anyone by itself. Every decision can be appealed.</p>
            <div className="mt-3 space-y-2">
              {myCases.length === 0 && <p className="text-xs" style={{ color: 'var(--ink-3)' }}>No cases filed.</p>}
              {myCases.map((c) => (
                <button key={c.id} onClick={() => openCaseDetail(c.id)} className="block w-full rounded-xl border p-3 text-left" style={{ borderColor: 'var(--border)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-mono text-xs font-semibold" style={{ color: 'var(--ink)' }}>{c.caseRef}</p>
                    <Badge tone={statusTone[c.status] ?? 'neutral'}>{statusLabel[c.status] ?? c.status}</Badge>
                  </div>
                  <p className="mt-1 text-xs" style={{ color: 'var(--ink-2)' }}>
                    About {c.about.fullName} · {c.category.replace(/_/g, ' ')} · {relativeTime(c.createdAt)}
                  </p>
                </button>
              ))}
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>Cases about me</h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-3)' }}>
              You only appear here when a moderator has reviewed a report and wants your side.
            </p>
            <div className="mt-3 space-y-2">
              {againstMe.cases.length === 0 && <p className="text-xs" style={{ color: 'var(--ink-3)' }}>Nothing to respond to.</p>}
              {againstMe.cases.map((c) => (
                <div key={c.id} className="rounded-xl border p-3" style={{ borderColor: 'var(--border)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-mono text-xs font-semibold" style={{ color: 'var(--ink)' }}>{c.caseRef}</p>
                    <Badge tone={statusTone[c.status] ?? 'neutral'}>{statusLabel[c.status] ?? c.status}</Badge>
                  </div>
                  <p className="mt-1 text-xs" style={{ color: 'var(--ink-2)' }}>{c.category.replace(/_/g, ' ')} · {relativeTime(c.createdAt)}</p>
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => openCaseDetail(c.id)}>Read case</Button>
                    {!c.myResponse && <Button size="sm" onClick={() => setRespondFor(c.id)}>Respond</Button>}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* -------------------------------- modals ------------------------------- */}
      <Modal
        open={contactModal}
        onClose={() => setContactModal(false)}
        title="Add a trusted contact"
        description="Someone who should hear from OpenRide if you raise an alert."
        footer={
          <>
            <Button variant="ghost" onClick={() => setContactModal(false)}>Cancel</Button>
            <Button loading={busy} onClick={addContact} disabled={!contactForm.name.trim()}>Add contact</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Name" htmlFor="c-name"><Input id="c-name" value={contactForm.name} onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })} maxLength={60} /></Field>
          <Field label="Relationship (optional)" htmlFor="c-rel"><Input id="c-rel" value={contactForm.relationship} onChange={(e) => setContactForm({ ...contactForm, relationship: e.target.value })} maxLength={40} placeholder="Sister, friend, neighbour…" /></Field>
          <Field label="How should we reach them?" htmlFor="c-channel">
            <Select id="c-channel" value={contactForm.channel} onChange={(e) => setContactForm({ ...contactForm, channel: e.target.value })}>
              <option value="sms">SMS</option>
              <option value="email">Email</option>
              <option value="inapp">In-app only</option>
            </Select>
          </Field>
          {contactForm.channel !== 'email' && (
            <Field label="Mobile number" htmlFor="c-phone"><Input id="c-phone" value={contactForm.phone} onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })} placeholder="+91 98…" /></Field>
          )}
          <Field label="Email (optional)" htmlFor="c-email"><Input id="c-email" type="email" value={contactForm.email} onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })} /></Field>
          <Toggle checked={contactForm.canSeeLocation} onChange={(v) => setContactForm({ ...contactForm, canSeeLocation: v })} label="May see my location" description="Only for alerts or shares you start." />
          <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>Up to five contacts. They are never visible to other users or to moderators.</p>
        </div>
      </Modal>

      <Modal
        open={!!verifyState}
        onClose={() => setVerifyState(null)}
        title="Verify this contact"
        description="Enter the six-digit code they received. This confirms the number or address belongs to them."
        footer={
          <>
            <Button variant="ghost" onClick={() => setVerifyState(null)}>Cancel</Button>
            <Button onClick={confirmContact} disabled={(verifyState?.code ?? '').length < 4}>Confirm</Button>
          </>
        }
      >
        <Field label="Code" htmlFor="c-code">
          <Input id="c-code" value={verifyState?.code ?? ''} onChange={(e) => setVerifyState(verifyState ? { ...verifyState, code: e.target.value } : null)} inputMode="numeric" maxLength={8} />
        </Field>
        {verifyState?.demo && (
          <p className="mt-2 rounded-lg border p-2 text-[11px]" style={{ borderColor: 'var(--warn)', color: 'var(--ink-2)' }}>
            Demo instance (no gateway): the code would have been{' '}
            <strong data-testid="contact-demo-code">{verifyState.demo}</strong>.
          </p>
        )}
      </Modal>

      <Modal
        open={checkinModal}
        onClose={() => setCheckinModal(false)}
        title="Start a safety check-in"
        description="You confirm periodically. Missed windows notify the contacts you choose — nothing more."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCheckinModal(false)}>Cancel</Button>
            <Button loading={busy} onClick={startCheckin}>Start</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Label (optional)" htmlFor="ci-label"><Input id="ci-label" value={checkinForm.label} onChange={(e) => setCheckinForm({ ...checkinForm, label: e.target.value })} placeholder="Walk home from the station" /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Remind me every (minutes)" htmlFor="ci-interval">
              <Select id="ci-interval" value={String(checkinForm.intervalMinutes)} onChange={(e) => setCheckinForm({ ...checkinForm, intervalMinutes: Number(e.target.value) })}>
                {[10, 15, 20, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}
              </Select>
            </Field>
            <Field label="Grace period" htmlFor="ci-grace">
              <Select id="ci-grace" value={String(checkinForm.graceMinutes)} onChange={(e) => setCheckinForm({ ...checkinForm, graceMinutes: Number(e.target.value) })}>
                {[0, 5, 10, 15, 30].map((m) => <option key={m} value={m}>{m} minutes</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Who is told if you miss it?">
            <div className="space-y-1.5">
              {activeContacts.filter((c) => c.notifyCheckin).length === 0 && (
                <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>No contact has check-in notifications enabled.</p>
              )}
              {activeContacts.filter((c) => c.notifyCheckin).map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-xs" style={{ color: 'var(--ink-2)' }}>
                  <input
                    type="checkbox"
                    checked={checkinForm.contactIds.includes(c.id)}
                    onChange={(e) =>
                      setCheckinForm({
                        ...checkinForm,
                        contactIds: e.target.checked ? [...checkinForm.contactIds, c.id] : checkinForm.contactIds.filter((x) => x !== c.id),
                      })
                    }
                  />
                  {c.name}
                </label>
              ))}
            </div>
          </Field>
        </div>
      </Modal>

      <Modal
        open={!!openCase}
        onClose={() => setOpenCase(null)}
        title={openCase ? `Case ${openCase.caseRef}` : 'Case'}
        description={openCase ? `${openCase.category.replace(/_/g, ' ')} · you are the ${openCase.role}` : undefined}
      >
        {openCase && (
          <div className="space-y-3 text-sm" style={{ color: 'var(--ink-2)' }}>
            <div className="flex items-center gap-2">
              <Badge tone={statusTone[openCase.status] ?? 'neutral'}>{statusLabel[openCase.status] ?? openCase.status}</Badge>
              <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>Filed {relativeTime(openCase.createdAt)}</span>
            </div>
            {openCase.details && (
              <div className="rounded-lg border p-2.5 text-xs" style={{ borderColor: 'var(--border)' }}>
                <p className="mb-1 font-semibold" style={{ color: 'var(--ink)' }}>What you reported</p>
                {openCase.details}
              </div>
            )}
            {openCase.myResponse && (
              <div className="rounded-lg border p-2.5 text-xs" style={{ borderColor: 'var(--border)' }}>
                <p className="mb-1 font-semibold" style={{ color: 'var(--ink)' }}>Your response</p>
                {openCase.myResponse}
              </div>
            )}
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>Timeline</p>
              <ol className="space-y-2">
                {openCase.timeline.map((e, i) => (
                  <li key={i} className="flex gap-2 text-xs">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: 'var(--brand-strong)' }} />
                    <span>
                      <span className="font-medium" style={{ color: 'var(--ink)' }}>{e.kind.replace(/_/g, ' ')}</span> · {relativeTime(e.at)}
                      {e.body && <span className="mt-0.5 block" style={{ color: 'var(--ink-2)' }}>{e.body}</span>}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
            {openCase.resolution && (
              <div className="rounded-lg border p-2.5 text-xs" style={{ borderColor: 'var(--border)' }}>
                <p className="mb-1 font-semibold" style={{ color: 'var(--ink)' }}>Decision</p>
                {openCase.resolution}
              </div>
            )}
            {openCase.appeal && (
              <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>Appeal status: {openCase.appeal.status}{openCase.appeal.decisionNote ? ` — ${openCase.appeal.decisionNote}` : ''}</p>
            )}
            <div className="flex gap-2">
              {openCase.canRespond && <Button size="sm" onClick={() => { setRespondFor(openCase.id); setOpenCase(null); }}>Respond</Button>}
              {openCase.canAppeal && <Button size="sm" variant="outline" onClick={() => { setAppealFor({ id: openCase.id, kind: 'report' }); setOpenCase(null); }}>Appeal decision</Button>}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!respondFor}
        onClose={() => setRespondFor(null)}
        title="Your side of the case"
        description="A moderator reads this alongside the report. Be factual; abuse here is also reviewable."
        footer={
          <>
            <Button variant="ghost" onClick={() => setRespondFor(null)}>Cancel</Button>
            <Button onClick={sendResponse} disabled={respondBody.trim().length < 20}>Send response</Button>
          </>
        }
      >
        <Textarea rows={5} maxLength={2000} value={respondBody} onChange={(e) => setRespondBody(e.target.value)} placeholder="What happened from your side?" />
      </Modal>

      <Modal
        open={!!appealFor}
        onClose={() => setAppealFor(null)}
        title="Appeal"
        description="A different moderator reviews appeals. Include anything the first review may have missed."
        footer={
          <>
            <Button variant="ghost" onClick={() => setAppealFor(null)}>Cancel</Button>
            <Button onClick={sendAppeal} disabled={appealBody.trim().length < 20}>Submit appeal</Button>
          </>
        }
      >
        <Textarea rows={5} maxLength={1500} value={appealBody} onChange={(e) => setAppealBody(e.target.value)} placeholder="Why should this decision be reviewed?" />
      </Modal>
    </>
  );
}

function Row({ label, value, ok }: { label: string; value: string; ok?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b py-1.5 last:border-0" style={{ borderColor: 'var(--border)' }}>
      <span style={{ color: 'var(--ink-3)' }}>{label}</span>
      <span className="flex items-center gap-1.5 font-medium capitalize" style={{ color: ok ? 'var(--ok)' : 'var(--ink)' }}>
        {ok && <Icon name="check" size={12} />}
        {value.replace(/_/g, ' ')}
      </span>
    </div>
  );
}
