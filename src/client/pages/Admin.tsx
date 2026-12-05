import React, { useCallback, useEffect, useState } from 'react';
import { PageHeader, useDocumentTitle } from '../components/AppShell';
import { Icon } from '../components/icons';
import {
  Avatar,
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
  relativeTime,
} from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useAuth, useToast } from '../lib/store';

type Tab = 'cases' | 'appeals' | 'verifications' | 'risk' | 'accounts' | 'sos' | 'audit';

interface CaseRow {
  id: string;
  caseRef: string;
  category: string;
  severity: 'normal' | 'urgent' | 'critical';
  status: string;
  priority: number;
  createdAt: string;
  reviewTarget: string | null;
  overdue: boolean;
  assignee: { id: string; fullName: string } | null;
  reporter: { id: string; fullName: string; role: string };
  reported: { id: string; fullName: string; role: string; accountStatus: string };
  respondentNotifiedAt: string | null;
  evidenceCount: number;
  appealOpen: number;
}

const severityTone: Record<string, 'neutral' | 'warn' | 'danger'> = { normal: 'neutral', urgent: 'warn', critical: 'danger' };
const statusTone: Record<string, 'ok' | 'warn' | 'danger' | 'neutral' | 'brand' | 'info'> = {
  open: 'warn',
  triaged: 'info',
  investigating: 'info',
  awaiting_response: 'warn',
  appealed: 'brand',
  resolved_actioned: 'ok',
  resolved_dismissed: 'neutral',
};

export default function Admin() {
  useDocumentTitle('Moderation');
  const { push } = useToast();
  const { me } = useAuth();
  const [tab, setTab] = useState<Tab>('cases');
  const [stats, setStats] = useState<any>(null);
  const [cases, setCases] = useState<CaseRow[]>([]);
  const [counts, setCounts] = useState<any>({});
  const [statusFilter, setStatusFilter] = useState('open');
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [appeals, setAppeals] = useState<any[]>([]);
  const [verifications, setVerifications] = useState<any[]>([]);
  const [flags, setFlags] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [sosEvents, setSosEvents] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const [userQuery, setUserQuery] = useState('');
  const [busy, setBusy] = useState(false);

  const [noteBody, setNoteBody] = useState('');
  const [noteVisibility, setNoteVisibility] = useState<'internal' | 'reporter' | 'respondent' | 'all'>('internal');
  const [respondentMessage, setRespondentMessage] = useState('');
  const [resolveOpen, setResolveOpen] = useState(false);
  const [resolveNote, setResolveNote] = useState('');
  const [resolveOutcome, setResolveOutcome] = useState<'actioned' | 'dismissed' | 'no_action'>('actioned');
  const [sanctions, setSanctions] = useState<{ kind: string; days: number }[]>([]);
  const [appealDecision, setAppealDecision] = useState<{ id: string; decision: 'granted' | 'denied'; note: string } | null>(null);
  const [verifyDecision, setVerifyDecision] = useState<{ userId: string; kind: 'identity' | 'womenconnect'; decision: 'verified' | 'rejected'; note: string } | null>(null);

  const loadStats = useCallback(async () => {
    try {
      setStats(await api.get('/admin/stats'));
    } catch {
      /* ignore */
    }
  }, []);

  const loadCases = useCallback(async () => {
    try {
      const res = await api.get<{ cases: CaseRow[]; counts: any }>(`/admin/cases?status=${statusFilter}`);
      setCases(res.cases);
      setCounts(res.counts);
    } catch (err) {
      push({ title: 'Could not load cases', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  }, [statusFilter, push]);

  const loadTab = useCallback(async () => {
    try {
      if (tab === 'cases') await loadCases();
      if (tab === 'appeals') setAppeals((await api.get<{ appeals: any[] }>('/admin/appeals?status=open')).appeals);
      if (tab === 'verifications') setVerifications((await api.get<{ verifications: any[] }>('/admin/verifications?status=pending')).verifications);
      if (tab === 'risk') setFlags((await api.get<{ flags: any[] }>('/admin/risk')).flags);
      if (tab === 'accounts') setUsers((await api.get<{ users: any[] }>(`/admin/users?q=${encodeURIComponent(userQuery)}&limit=100`)).users);
      if (tab === 'sos') setSosEvents((await api.get<{ events: any[] }>('/admin/sos-events')).events);
      if (tab === 'audit') setAudit((await api.get<{ entries: any[] }>('/admin/audit')).entries);
    } catch (err) {
      push({ title: 'Could not load', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  }, [tab, loadCases, userQuery, push]);

  useEffect(() => {
    loadStats();
  }, [loadStats]);
  useEffect(() => {
    loadTab();
  }, [loadTab]);

  const openCase = async (id: string) => {
    setDetailLoading(true);
    setDetail({ id });
    try {
      const res = await api.get<{ case: any }>(`/admin/cases/${id}`);
      setDetail(res);
      setResolveOpen(false);
      setNoteBody('');
      setRespondentMessage('');
    } catch (err) {
      push({ title: 'Could not open the case', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const viewEvidence = async (id: string) => {
    try {
      const res = await api.get<{ body: string; kind: string }>(`/admin/evidence/${id}`);
      push({ title: 'Evidence opened', description: `${res.kind} evidence — this access is logged.`, tone: 'info' });
      setDetail((d: any) => ({ ...d, openedEvidence: { id, body: res.body, kind: res.kind } }));
    } catch (err) {
      push({ title: 'Could not open evidence', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const triage = async (patch: Record<string, unknown>) => {
    if (!detail?.case) return;
    try {
      await api.post(`/admin/cases/${detail.case.id}/triage`, patch);
      await openCase(detail.case.id);
      await loadCases();
      push({ title: 'Case updated', tone: 'success' });
    } catch (err) {
      push({ title: 'Could not update', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const addNote = async () => {
    if (!detail?.case) return;
    try {
      await api.post(`/admin/cases/${detail.case.id}/note`, { body: noteBody, visibility: noteVisibility });
      setNoteBody('');
      await openCase(detail.case.id);
      push({ title: 'Note added', tone: 'success' });
    } catch (err) {
      push({ title: 'Could not add note', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const notifyRespondent = async () => {
    if (!detail?.case) return;
    try {
      const res = await api.post<any>(`/admin/cases/${detail.case.id}/notify-respondent`, { body: respondentMessage });
      setRespondentMessage('');
      await openCase(detail.case.id);
      push({
        title: 'Response requested',
        description: `In-app notice sent. Email: ${res.delivery?.status ?? 'not configured'}.`,
        tone: 'success',
      });
    } catch (err) {
      push({ title: 'Could not notify', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const resolveCase = async () => {
    if (!detail?.case) return;
    setBusy(true);
    try {
      await api.post(`/admin/cases/${detail.case.id}/resolve`, {
        outcome: resolveOutcome,
        note: resolveNote,
        sanctions: sanctions.map((s) => ({ kind: s.kind, days: s.days })),
      });
      setResolveOpen(false);
      setResolveNote('');
      setSanctions([]);
      await openCase(detail.case.id);
      await loadCases();
      await loadStats();
      push({ title: 'Case resolved', description: 'The decision is on the record and both parties can appeal.', tone: 'success' });
    } catch (err) {
      push({ title: 'Could not resolve', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const decideAppeal = async () => {
    if (!appealDecision) return;
    try {
      await api.post(`/admin/appeals/${appealDecision.id}/decide`, { decision: appealDecision.decision, note: appealDecision.note });
      push({ title: `Appeal ${appealDecision.decision}`, tone: 'success' });
      setAppealDecision(null);
      await loadTab();
      await loadStats();
    } catch (err) {
      push({ title: 'Could not decide', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const decideVerification = async () => {
    if (!verifyDecision) return;
    try {
      await api.post(`/admin/verifications/${verifyDecision.userId}/review`, verifyDecision);
      push({ title: 'Verification decision recorded', tone: 'success' });
      setVerifyDecision(null);
      await loadTab();
      await loadStats();
    } catch (err) {
      push({ title: 'Could not record', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const reviewFlag = async (id: string, outcome: 'reviewed' | 'dismissed') => {
    try {
      await api.post(`/admin/risk/${id}/review`, { outcome });
      await loadTab();
    } catch (err) {
      push({ title: 'Could not update', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const suspendUser = async (u: any) => {
    const reason = window.prompt(`Reason for suspending ${u.fullName}?`, 'Reviewed safety case');
    if (!reason) return;
    try {
      await api.post(`/admin/users/${u.id}/suspend`, { reason, days: 7 });
      push({ title: 'Account suspended', description: 'Sessions revoked. The person can appeal.', tone: 'success' });
      await loadTab();
      await loadStats();
    } catch (err) {
      push({ title: 'Could not suspend', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const reactivate = async (u: any) => {
    try {
      await api.post(`/admin/users/${u.id}/reactivate`, {});
      push({ title: 'Account reactivated', tone: 'success' });
      await loadTab();
    } catch (err) {
      push({ title: 'Could not reactivate', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  return (
    <>
      <PageHeader
        title="Moderation"
        description="Cases, appeals, verification and risk signals. No coordinates, no availability control — by design."
      />

      {stats && (
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: 'Open cases', value: stats.moderation.openReports, tone: stats.moderation.openReports ? 'warn' : 'neutral' },
            { label: 'Critical', value: stats.moderation.urgentOpen, tone: stats.moderation.urgentOpen ? 'danger' : 'neutral' },
            { label: 'Overdue', value: stats.moderation.overdue, tone: stats.moderation.overdue ? 'danger' : 'neutral' },
            { label: 'Appeals', value: stats.moderation.openAppeals, tone: stats.moderation.openAppeals ? 'brand' : 'neutral' },
            { label: 'Verifications', value: stats.moderation.pendingVerifications, tone: stats.moderation.pendingVerifications ? 'warn' : 'neutral' },
            { label: 'Active alerts', value: stats.safety.activeSos, tone: stats.safety.activeSos ? 'danger' : 'neutral' },
          ].map((s) => (
            <Card key={s.label} className="p-3">
              <p className="text-[10px] uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>{s.label}</p>
              <p className="mt-0.5 text-xl font-semibold" style={{ color: s.tone === 'danger' ? 'var(--danger)' : 'var(--ink)' }}>{s.value}</p>
            </Card>
          ))}
        </div>
      )}

      <div className="mb-4">
        <Tabs
          tabs={[
            { id: 'cases' as Tab, label: `Cases${counts.open ? ` (${counts.open})` : ''}` },
            { id: 'appeals' as Tab, label: 'Appeals' },
            { id: 'verifications' as Tab, label: 'Verification' },
            { id: 'risk' as Tab, label: 'Signals' },
            { id: 'accounts' as Tab, label: 'Accounts' },
            { id: 'sos' as Tab, label: 'Alerts' },
            { id: 'audit' as Tab, label: 'Audit' },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>

      {/* -------------------------------- cases -------------------------------- */}
      {tab === 'cases' && (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {['open', 'appealed', 'all', 'resolved_actioned', 'resolved_dismissed'].map((s) => (
              <button key={s} onClick={() => setStatusFilter(s)} className={`chip ${statusFilter === s ? 'chip-active' : ''}`}>
                {s.replace(/_/g, ' ')}
              </button>
            ))}
            <span className="ml-auto text-[11px]" style={{ color: 'var(--ink-3)' }}>{cases.length} shown</span>
          </div>
          {cases.length === 0 ? (
            <EmptyState icon="shield" title="Nothing here" description="No cases match this filter." />
          ) : (
            <div className="space-y-2">
              {cases.map((c) => (
                <button key={c.id} onClick={() => openCase(c.id)} className="block w-full rounded-xl border p-3 text-left transition-colors" style={{ borderColor: c.overdue ? 'var(--danger)' : 'var(--border)' }}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold" style={{ color: 'var(--ink)' }}>{c.caseRef}</span>
                    <Badge tone={severityTone[c.severity]}>{c.severity}</Badge>
                    <Badge tone={statusTone[c.status] ?? 'neutral'}>{c.status.replace(/_/g, ' ')}</Badge>
                    {c.overdue && <Badge tone="danger">SLA overdue</Badge>}
                    {c.respondentNotifiedAt && <Badge tone="info">Respondent notified</Badge>}
                    {c.evidenceCount > 0 && <Badge tone="neutral">{c.evidenceCount} evidence</Badge>}
                  </div>
                  <p className="mt-1 text-xs" style={{ color: 'var(--ink-2)' }}>
                    {c.category.replace(/_/g, ' ')} · {c.reporter.fullName} → {c.reported.fullName} · {relativeTime(c.createdAt)}
                    {c.assignee ? ` · assigned to ${c.assignee.fullName}` : ' · unassigned'}
                  </p>
                </button>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* ------------------------------- appeals ------------------------------- */}
      {tab === 'appeals' && (
        <Card className="p-4">
          <h2 className="mb-2 text-sm font-semibold" style={{ color: 'var(--ink)' }}>Open appeals</h2>
          {appeals.length === 0 && <p className="text-xs" style={{ color: 'var(--ink-3)' }}>No open appeals.</p>}
          <div className="space-y-2">
            {appeals.map((a) => (
              <div key={a.id} className="rounded-xl border p-3" style={{ borderColor: 'var(--border)' }}>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="brand">{a.subjectType}</Badge>
                  <span className="text-xs font-semibold" style={{ color: 'var(--ink)' }}>{a.user.fullName}</span>
                  <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>{relativeTime(a.createdAt)}</span>
                </div>
                <p className="mt-1.5 text-xs" style={{ color: 'var(--ink-2)' }}>{a.body}</p>
                {a.subject && (
                  <p className="mt-1 text-[11px]" style={{ color: 'var(--ink-3)' }}>
                    Context: {a.subject.case_ref ?? a.subject.kind ?? a.subject.kind} {a.subject.resolution ? `— ${a.subject.resolution}` : ''}
                    {a.subject.reason ? `— ${a.subject.reason}` : ''}
                    {a.subject.review_note ? `— ${a.subject.review_note}` : ''}
                  </p>
                )}
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setAppealDecision({ id: a.id, decision: 'granted', note: '' })}>Allow</Button>
                  <Button size="sm" variant="ghost" onClick={() => setAppealDecision({ id: a.id, decision: 'denied', note: '' })}>Uphold decision</Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* ----------------------------- verifications --------------------------- */}
      {tab === 'verifications' && (
        <Card className="p-4">
          <h2 className="mb-1 text-sm font-semibold" style={{ color: 'var(--ink)' }}>Pending verification reviews</h2>
          <p className="mb-2 text-[11px]" style={{ color: 'var(--ink-3)' }}>
            Only masked references are stored. Never ask for, or record, a full document number.
          </p>
          {verifications.length === 0 && <p className="text-xs" style={{ color: 'var(--ink-3)' }}>Queue is empty.</p>}
          <div className="space-y-2">
            {verifications.map((v) => (
              <div key={v.id} className="rounded-xl border p-3" style={{ borderColor: 'var(--border)' }}>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={v.kind === 'womenconnect' ? 'brand' : 'info'}>{v.kind === 'womenconnect' ? 'WomenConnect eligibility' : 'Identity'}</Badge>
                  <span className="text-xs font-semibold" style={{ color: 'var(--ink)' }}>{v.user.fullName}</span>
                  <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>{v.maskedRef ?? '—'} · {relativeTime(v.submittedAt)}</span>
                </div>
                {v.note && <p className="mt-1 text-[11px]" style={{ color: 'var(--ink-2)' }}>Declaration: {v.note}</p>}
                <div className="mt-2 flex gap-2">
                  <Button size="sm" onClick={() => setVerifyDecision({ userId: v.userId, kind: v.kind, decision: 'verified', note: '' })}>Approve</Button>
                  <Button size="sm" variant="ghost" onClick={() => setVerifyDecision({ userId: v.userId, kind: v.kind, decision: 'rejected', note: '' })}>Decline</Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* -------------------------------- risk -------------------------------- */}
      {tab === 'risk' && (
        <Card className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>Signals for human review</h2>
              <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>Patterns only. No account is acted on automatically.</p>
            </div>
            <Button size="sm" variant="outline" onClick={async () => { await api.post('/admin/risk/refresh', {}); await loadTab(); push({ title: 'Signals recalculated', tone: 'success' }); }}>
              Recalculate
            </Button>
          </div>
          {flags.length === 0 && <p className="mt-3 text-xs" style={{ color: 'var(--ink-3)' }}>No open signals.</p>}
          <div className="mt-3 space-y-2">
            {flags.map((f) => (
              <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3" style={{ borderColor: 'var(--border)' }}>
                <div className="min-w-0">
                  <p className="text-xs font-semibold" style={{ color: 'var(--ink)' }}>{f.user.fullName} <span className="font-normal" style={{ color: 'var(--ink-3)' }}>· {f.user.role}</span></p>
                  <p className="text-[11px]" style={{ color: 'var(--ink-2)' }}>{f.signal.replace(/_/g, ' ')} — {f.detail}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge tone={f.score >= 70 ? 'danger' : 'warn'}>{f.score}</Badge>
                  <Button size="sm" variant="ghost" onClick={() => reviewFlag(f.id, 'reviewed')}>Reviewed</Button>
                  <Button size="sm" variant="ghost" onClick={() => reviewFlag(f.id, 'dismissed')}>Dismiss</Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* ------------------------------ accounts ------------------------------ */}
      {tab === 'accounts' && (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Input value={userQuery} onChange={(e) => setUserQuery(e.target.value)} placeholder="Search name, email or phone" className="max-w-xs" />
            <Button size="sm" variant="outline" onClick={loadTab}>Search</Button>
            <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>{users.length} accounts · coordinates are never included</span>
          </div>
          <div className="space-y-2">
            {users.map((u) => (
              <div key={u.id} className="flex flex-wrap items-center gap-3 rounded-xl border p-2.5" style={{ borderColor: 'var(--border)' }}>
                <Avatar src={u.avatarUrl} name={u.fullName} size={32} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold" style={{ color: 'var(--ink)' }}>
                    {u.fullName} <span className="font-normal capitalize" style={{ color: 'var(--ink-3)' }}>· {u.role}</span>
                    {u.status === 'suspended' && <Badge tone="danger" className="ml-1">Suspended</Badge>}
                  </p>
                  <p className="truncate text-[11px]" style={{ color: 'var(--ink-3)' }}>
                    {u.verification.level >= 3 ? 'Level 3 · ' : u.verification.level >= 2 ? 'Level 2 · ' : 'Level 1 · '}
                    {u.locationShared ? 'sharing location' : u.presenceStatus} · {u.openReports} open case(s) · {u.activeSanctions} sanction(s)
                  </p>
                </div>
                <div className="flex gap-1.5">
                  {u.status === 'suspended' ? (
                    <Button size="sm" variant="outline" onClick={() => reactivate(u)}>Reactivate</Button>
                  ) : (
                    u.role !== 'admin' && <Button size="sm" variant="ghost" onClick={() => suspendUser(u)}>Suspend</Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* --------------------------------- sos -------------------------------- */}
      {tab === 'sos' && (
        <Card className="p-4">
          <h2 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>Emergency alerts</h2>
          <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
            Moderators see that an alert exists and how it was delivered — never the position. Alerting trusted contacts is not the same as
            dispatching help.
          </p>
          {sosEvents.length === 0 && <p className="mt-3 text-xs" style={{ color: 'var(--ink-3)' }}>No alerts recorded.</p>}
          <div className="mt-3 space-y-2">
            {sosEvents.map((e) => (
              <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3" style={{ borderColor: e.status === 'active' ? 'var(--danger)' : 'var(--border)' }}>
                <div>
                  <p className="text-xs font-semibold" style={{ color: 'var(--ink)' }}>
                    {e.user.fullName} <span className="font-normal capitalize" style={{ color: 'var(--ink-3)' }}>· {e.user.role}</span>
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
                    {relativeTime(e.triggeredAt)} · {e.locationShared ? 'location shared with contacts' : 'no location'} · {e.delivered}/{e.deliveries} delivered
                  </p>
                </div>
                <Badge tone={e.status === 'active' ? 'danger' : e.status === 'cancelled' ? 'warn' : 'neutral'}>{e.status}</Badge>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* -------------------------------- audit ------------------------------- */}
      {tab === 'audit' && (
        <Card className="p-4">
          <h2 className="mb-2 text-sm font-semibold" style={{ color: 'var(--ink)' }}>Audit log</h2>
          <div className="space-y-1.5">
            {audit.map((a) => (
              <div key={a.id} className="flex flex-wrap items-baseline gap-2 border-b pb-1.5 text-[11px]" style={{ borderColor: 'var(--border)' }}>
                <span className="font-mono" style={{ color: 'var(--ink-3)' }}>{relativeTime(a.createdAt)}</span>
                <span className="font-semibold" style={{ color: 'var(--ink)' }}>{a.action}</span>
                <span style={{ color: 'var(--ink-2)' }}>{a.adminName ?? 'system'} → {a.targetName ?? '—'}</span>
                {a.note && <span style={{ color: 'var(--ink-3)' }}>“{a.note}”</span>}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* ------------------------------ case detail ---------------------------- */}
      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        width={780}
        title={detail?.case ? `Case ${detail.case.caseRef}` : 'Loading case…'}
        description={detail?.case ? `${detail.case.category.replace(/_/g, ' ')} · ${detail.case.severity} · ${detail.case.status.replace(/_/g, ' ')}` : undefined}
      >
        {detailLoading && <p className="text-xs" style={{ color: 'var(--ink-3)' }}>Loading…</p>}
        {detail?.case && (
          <div className="space-y-3 text-xs" style={{ color: 'var(--ink-2)' }}>
            <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--border)' }}>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>Complaint</p>
              <p>{detail.case.details || '—'}</p>
              {detail.case.incidentAt && <p className="mt-1" style={{ color: 'var(--ink-3)' }}>Incident time: {new Date(detail.case.incidentAt).toLocaleString()}</p>}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--border)' }}>
                <p className="text-[11px] font-semibold" style={{ color: 'var(--ink)' }}>Reporter pattern</p>
                <p>{detail.case.reporter.pattern.reports30d} report(s), {detail.case.reporter.pattern.dismissed30d} dismissed, {detail.case.reporter.pattern.distinctTargets30d} distinct target(s) in 30 days.</p>
              </div>
              <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--border)' }}>
                <p className="text-[11px] font-semibold" style={{ color: 'var(--ink)' }}>Reported account</p>
                <p>{detail.case.reported.pattern.reports30d} report(s) from {detail.case.reported.pattern.distinctReporters30d} distinct people; level {detail.case.reported.verification.level} verification.</p>
                <p className="mt-1" style={{ color: 'var(--ink-3)' }}>{detail.case.reported.activeSanctions.map((s: any) => s.kind.replace(/_/g, ' ')).join(', ') || 'No active sanctions'}</p>
              </div>
            </div>

            {detail.case.respondentResponse && (
              <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--info, var(--border))' }}>
                <p className="text-[11px] font-semibold" style={{ color: 'var(--ink)' }}>Respondent’s account</p>
                <p>{detail.case.respondentResponse}</p>
              </div>
            )}

            {detail.evidence?.length > 0 && (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>Evidence</p>
                {detail.evidence.map((e: any) => (
                  <div key={e.id} className="flex items-center justify-between gap-2">
                    <span>{e.kind} · {e.bytes} bytes · {relativeTime(e.createdAt)}</span>
                    <Button size="sm" variant="ghost" onClick={() => viewEvidence(e.id)}>Open (logged)</Button>
                  </div>
                ))}
                {detail.openedEvidence && (
                  <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border p-2 text-[11px]" style={{ borderColor: 'var(--border)' }}>
                    {detail.openedEvidence.body}
                  </pre>
                )}
              </div>
            )}

            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>Timeline</p>
              <ol className="space-y-1.5">
                {detail.timeline.map((e: any, i: number) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: 'var(--brand-strong)' }} />
                    <span>
                      <span className="font-medium" style={{ color: 'var(--ink)' }}>{e.kind.replace(/_/g, ' ')}</span> · {relativeTime(e.at)} · {e.by}
                      {e.visibility !== 'internal' && <Badge tone="neutral" className="ml-1">visible to {e.visibility}</Badge>}
                      {e.body && <span className="block" style={{ color: 'var(--ink-2)' }}>{e.body}</span>}
                    </span>
                  </li>
                ))}
              </ol>
            </div>

            {detail.case.status !== 'resolved_actioned' && detail.case.status !== 'resolved_dismissed' && (
              <>
                <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--border)' }}>
                  <p className="mb-1.5 text-[11px] font-semibold" style={{ color: 'var(--ink)' }}>Triage</p>
                  <div className="flex flex-wrap gap-1.5">
                    {['normal', 'urgent', 'critical'].map((s) => (
                      <button key={s} className={`chip ${detail.case.severity === s ? 'chip-active' : ''}`} onClick={() => triage({ severity: s })}>{s}</button>
                    ))}
                    <button className="chip" onClick={() => triage({ assigneeId: me?.user.id })}>Assign to me</button>
                  </div>
                </div>

                {!detail.case.respondentNotifiedAt && (
                  <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--border)' }}>
                    <p className="mb-1.5 text-[11px] font-semibold" style={{ color: 'var(--ink)' }}>Ask the reported person for their side</p>
                    <Textarea rows={3} value={respondentMessage} onChange={(e) => setRespondentMessage(e.target.value)} placeholder="Factual description of the concern, without revealing the complainant's identity." />
                    <Button size="sm" className="mt-1.5" onClick={notifyRespondent} disabled={respondentMessage.trim().length < 10}>Send request</Button>
                  </div>
                )}

                <div className="rounded-lg border p-2.5" style={{ borderColor: 'var(--border)' }}>
                  <p className="mb-1.5 text-[11px] font-semibold" style={{ color: 'var(--ink)' }}>Case note</p>
                  <Textarea rows={2} value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="Internal note or a message to a party." />
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <Select value={noteVisibility} onChange={(e) => setNoteVisibility(e.target.value as any)} className="max-w-[180px]">
                      <option value="internal">Internal only</option>
                      <option value="reporter">Visible to reporter</option>
                      <option value="respondent">Visible to respondent</option>
                      <option value="all">Visible to both</option>
                    </Select>
                    <Button size="sm" variant="outline" onClick={addNote} disabled={noteBody.trim().length < 2}>Add note</Button>
                  </div>
                </div>

                <Button variant="primary" onClick={() => {
                  setResolveOpen(true);
                  setResolveNote('');
                  setResolveOutcome('actioned');
                  setSanctions([]);
                }}>
                  Resolve case
                </Button>
              </>
            )}

            {detail.sanctions?.length > 0 && (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>Sanctions</p>
                {detail.sanctions.map((s: any) => (
                  <div key={s.id} className="flex items-center justify-between gap-2">
                    <span>{s.kind.replace(/_/g, ' ')} · {s.endsAt ? `until ${new Date(s.endsAt).toLocaleDateString()}` : 'no end'} · {s.issuedBy}</span>
                    {!s.revokedAt && <Button size="sm" variant="ghost" onClick={async () => { await api.post(`/admin/sanctions/${s.id}/revoke`, {}); await openCase(detail.case.id); }}>Revoke</Button>}
                  </div>
                ))}
              </div>
            )}

            {detail.appeals?.length > 0 && (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>Appeals</p>
                {detail.appeals.map((a: any) => (
                  <p key={a.id}>{a.status} · {a.body}</p>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* ----------------------------- resolve modal --------------------------- */}
      <Modal
        open={resolveOpen}
        onClose={() => setResolveOpen(false)}
        title="Resolve case"
        description="A written decision is required. It is shown to both parties and can be appealed."
        footer={
          <>
            <Button variant="ghost" onClick={() => setResolveOpen(false)}>Cancel</Button>
            <Button loading={busy} onClick={resolveCase} disabled={resolveNote.trim().length < 5}>Record decision</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Outcome">
            <Select value={resolveOutcome} onChange={(e) => setResolveOutcome(e.target.value as any)}>
              <option value="actioned">Action taken</option>
              <option value="no_action">No action — reviewed</option>
              <option value="dismissed">Dismissed (no grounds)</option>
            </Select>
          </Field>
          <Field label="Reasoning (visible to both parties)" hint="State what was verified, what was not, and why this outcome.">
            <Textarea rows={4} value={resolveNote} onChange={(e) => setResolveNote(e.target.value)} maxLength={2000} />
          </Field>
          <Field label="Proportionate sanctions (optional)">
            <div className="space-y-1.5">
              {[
                ['warning', 'Written warning'],
                ['message_restriction', 'Messaging paused'],
                ['discovery_restriction', 'Hidden from discovery'],
                ['womenconnect_suspension', 'WomenConnect eligibility suspended'],
                ['suspension', 'Account suspension'],
              ].map(([kind, label]) => {
                const active = sanctions.find((s) => s.kind === kind);
                return (
                  <label key={kind} className="flex items-center justify-between gap-2 text-xs" style={{ color: 'var(--ink-2)' }}>
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={!!active}
                        onChange={(e) =>
                          setSanctions(
                            e.target.checked
                              ? [...sanctions, { kind, days: kind === 'warning' ? 0 : 7 }]
                              : sanctions.filter((s) => s.kind !== kind),
                          )
                        }
                      />
                      {label}
                    </span>
                    {active && kind !== 'warning' && (
                      <Input
                        type="number"
                        min={1}
                        max={365}
                        value={active.days}
                        onChange={(e) => setSanctions(sanctions.map((s) => (s.kind === kind ? { ...s, days: Number(e.target.value) } : s)))}
                        className="w-20"
                      />
                    )}
                  </label>
                );
              })}
            </div>
            <p className="mt-1 text-[11px]" style={{ color: 'var(--ink-3)' }}>
              Suspension revokes sessions and clears the shared position. It never changes a rider’s own availability setting.
            </p>
          </Field>
        </div>
      </Modal>

      {/* ------------------------- appeal / verification ----------------------- */}
      <Modal
        open={!!appealDecision}
        onClose={() => setAppealDecision(null)}
        title={appealDecision?.decision === 'granted' ? 'Allow the appeal' : 'Uphold the decision'}
        description="Appeal decisions need written reasoning; the person is notified and it is logged."
        footer={
          <>
            <Button variant="ghost" onClick={() => setAppealDecision(null)}>Cancel</Button>
            <Button onClick={decideAppeal} disabled={(appealDecision?.note ?? '').trim().length < 5}>Record decision</Button>
          </>
        }
      >
        <Textarea rows={4} value={appealDecision?.note ?? ''} onChange={(e) => setAppealDecision(appealDecision ? { ...appealDecision, note: e.target.value } : null)} placeholder="Why this outcome?" />
      </Modal>

      <Modal
        open={!!verifyDecision}
        onClose={() => setVerifyDecision(null)}
        title={verifyDecision?.decision === 'verified' ? 'Approve verification' : 'Decline verification'}
        description="The person is notified and can appeal. Never record document numbers here."
        footer={
          <>
            <Button variant="ghost" onClick={() => setVerifyDecision(null)}>Cancel</Button>
            <Button onClick={decideVerification} disabled={(verifyDecision?.note ?? '').trim().length < 5}>Record</Button>
          </>
        }
      >
        <Textarea rows={3} value={verifyDecision?.note ?? ''} onChange={(e) => setVerifyDecision(verifyDecision ? { ...verifyDecision, note: e.target.value } : null)} placeholder="Reviewer note (visible to the account owner)" />
      </Modal>
    </>
  );
}
