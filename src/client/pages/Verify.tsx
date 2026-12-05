import React, { useCallback, useEffect, useState } from 'react';
import { PageHeader, useDocumentTitle } from '../components/AppShell';
import { Icon } from '../components/icons';
import { Badge, Button, Card, Field, Input, Modal, Select, Textarea, relativeTime } from '../components/ui';
import { api, ApiError, type Me, type VerificationSummary } from '../lib/api';
import { useAuth, useToast } from '../lib/store';

interface VerificationPayload {
  summary: VerificationSummary;
  records: {
    kind: string;
    status: string;
    method: string | null;
    maskedRef: string | null;
    submittedAt: string | null;
    verifiedAt: string | null;
    expiresAt: string | null;
    reviewNote: string | null;
    provider: string | null;
  }[];
  events: { status: string; at: string; by: string | null; note: string | null }[];
  appeals: { id: string; subjectType: string; status: string; createdAt: string; decisionNote: string | null }[];
  providerLabel: string;
  identityValidMonths: number;
}

const statusTone: Record<string, 'ok' | 'warn' | 'danger' | 'neutral' | 'brand'> = {
  verified: 'ok',
  pending: 'warn',
  rejected: 'danger',
  expired: 'danger',
  revoked: 'danger',
  unverified: 'neutral',
};

export default function Verify() {
  useDocumentTitle('Verification');
  const { me, refresh } = useAuth();
  const { push } = useToast();
  const [data, setData] = useState<VerificationPayload | null>(null);
  const [codeState, setCodeState] = useState<{ kind: 'email' | 'phone'; demo?: string; code: string; masked?: string } | null>(null);
  const [identityOpen, setIdentityOpen] = useState(false);
  const [identityForm, setIdentityForm] = useState({ documentType: 'driving_licence', last4: '' });
  const [eligibilityOpen, setEligibilityOpen] = useState(false);
  const [attestation, setAttestation] = useState('');
  const [appealOpen, setAppealOpen] = useState<{ kind: 'identity' | 'womenconnect' } | null>(null);
  const [appealBody, setAppealBody] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get<VerificationPayload>('/verification');
      setData(res);
    } catch (err) {
      push({ title: 'Could not load verification', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  }, [push]);

  useEffect(() => {
    load();
  }, [load]);

  const startCode = async (kind: 'email' | 'phone') => {
    try {
      const res = await api.post<any>('/verification/contact/start', { kind });
      setCodeState({ kind, code: '', demo: res.demoCode, masked: res.maskedDestination });
      push({
        title: res.delivery.status === 'sent' ? 'Code on its way' : 'Code created, not delivered',
        description:
          res.delivery.status === 'sent'
            ? `Sent to ${res.maskedDestination}.`
            : 'No delivery gateway is configured on this instance, so the code was not sent.',
        tone: res.delivery.status === 'sent' ? 'success' : 'error',
      });
    } catch (err) {
      push({ title: 'Could not send a code', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const confirmCode = async () => {
    if (!codeState) return;
    try {
      await api.post('/verification/contact/confirm', { kind: codeState.kind, code: codeState.code });
      push({ title: 'Contact verified', description: 'Level 1 complete.', tone: 'success' });
      setCodeState(null);
      await load();
      await refresh();
    } catch (err) {
      push({ title: 'Code rejected', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const submitIdentity = async () => {
    setBusy(true);
    try {
      const res = await api.post<any>('/verification/identity', identityForm);
      push({ title: res.status === 'verified' ? 'Identity verified' : 'Submitted for review', description: res.message, tone: 'success' });
      setIdentityOpen(false);
      setIdentityForm({ documentType: 'driving_licence', last4: '' });
      await load();
      await refresh();
    } catch (err) {
      push({ title: 'Could not submit', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const submitEligibility = async () => {
    setBusy(true);
    try {
      const res = await api.post<any>('/verification/womenconnect', { attestation });
      push({ title: 'Submitted for private review', description: res.message, tone: 'success' });
      setEligibilityOpen(false);
      setAttestation('');
      await load();
    } catch (err) {
      push({ title: 'Could not submit', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const sendAppeal = async () => {
    if (!appealOpen) return;
    try {
      await api.post('/verification/appeal', { kind: appealOpen.kind, body: appealBody });
      push({ title: 'Appeal filed', description: 'A moderator will review the decision.', tone: 'success' });
      setAppealOpen(null);
      setAppealBody('');
      await load();
    } catch (err) {
      push({ title: 'Could not file appeal', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    }
  };

  const s = data?.summary ?? (me as Me | null)?.verification;
  const isRider = me?.user.role === 'rider';

  return (
    <>
      <PageHeader
        title="Verification"
        description="What has actually been checked on this account — nothing more, nothing less."
      />

      <div className="mb-4 rounded-xl border p-3 text-xs leading-relaxed" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)', color: 'var(--ink-2)' }}>
        <strong style={{ color: 'var(--ink)' }}>Badges are not a safety guarantee.</strong> OpenRide does not run criminal-record checks,
        background screening or vehicle inspections. “ID reviewed” means a moderator confirmed an identity declaration; “WomenConnect”
        means eligibility for that discovery category was reviewed privately. Neither says anything about how someone will behave.
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* level 1 */}
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>Level 1 · Contact</h2>
            <Badge tone={s?.email.verified || s?.phone.verified ? 'ok' : 'neutral'}>
              {s?.email.verified || s?.phone.verified ? 'Complete' : 'Not yet'}
            </Badge>
          </div>
          <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>
            Confirms you control an email address or mobile number. Email: {s?.email.status ?? 'unverified'} · Mobile: {s?.phone.status ?? 'unverified'}.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {!s?.email.verified && <Button size="sm" variant="outline" icon="mail" onClick={() => startCode('email')}>Verify email</Button>}
            {me?.user.phone && !s?.phone.verified && <Button size="sm" variant="outline" icon="user" onClick={() => startCode('phone')}>Verify mobile</Button>}
            {!me?.user.phone && <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>Add a mobile number in Settings to verify it.</span>}
          </div>
        </Card>

        {/* level 2 */}
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>Level 2 · Identity</h2>
            <Badge tone={statusTone[s?.identity.status ?? 'unverified']}>{s?.identity.status ?? 'unverified'}</Badge>
          </div>
          <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>
            Reviewed by {data?.providerLabel ?? 'a human moderator'}. We store a masked reference only — never a photo or the full number.
            {s?.identity.expiresAt ? ` Valid until ${new Date(s.identity.expiresAt).toLocaleDateString()}.` : ''}
          </p>
          {s?.identity.maskedRef && (
            <p className="mt-2 text-[11px]" style={{ color: 'var(--ink-3)' }}>On file: {s.identity.maskedRef}</p>
          )}
          {s?.identity.reviewNote && s.identity.status === 'rejected' && (
            <p className="mt-2 text-[11px]" style={{ color: 'var(--danger)' }}>Reviewer note: {s.identity.reviewNote}</p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {(!s?.identity.verified && s?.identity.status !== 'pending') && (
              <Button size="sm" variant="outline" icon="shield" onClick={() => setIdentityOpen(true)}>Apply</Button>
            )}
            {s?.identity.status === 'pending' && <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>In review — usually within two working days.</span>}
            {(s?.identity.status === 'rejected' || s?.identity.status === 'expired') && (
              <Button size="sm" variant="ghost" onClick={() => setAppealOpen({ kind: 'identity' })}>Appeal</Button>
            )}
          </div>
        </Card>

        {/* level 3 */}
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>Level 3 · WomenConnect</h2>
            <Badge tone={statusTone[s?.womenConnect.status ?? 'unverified']}>{s?.womenConnect.status ?? 'unverified'}</Badge>
          </div>
          <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>
            Optional. Private, human-reviewed eligibility for the WomenConnect category. It never appears on your public profile as anything
            other than a badge, and it is never inferred from your name or photo.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {isRider && s?.womenConnect.status !== 'verified' && s?.womenConnect.status !== 'pending' && (
              <Button size="sm" variant="outline" icon="users" onClick={() => setEligibilityOpen(true)} disabled={!s?.identity.verified}>
                Request eligibility
              </Button>
            )}
            {isRider && !s?.identity.verified && (
              <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>Identity review (Level 2) is required first.</span>
            )}
            {s?.womenConnect.status === 'pending' && <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>In review.</span>}
            {(s?.womenConnect.status === 'rejected' || s?.womenConnect.status === 'revoked') && (
              <Button size="sm" variant="ghost" onClick={() => setAppealOpen({ kind: 'womenconnect' })}>Appeal</Button>
            )}
          </div>
          {isRider && s?.womenConnect.eligible && (
            <p className="mt-2 text-[11px]" style={{ color: 'var(--ok)' }}>Eligible. Turn visibility on in Settings → WomenConnect.</p>
          )}
        </Card>
      </div>

      <Card className="mt-4 p-5">
        <h2 className="text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>History</h2>
        <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-3)' }}>Every verification decision, including who made it and why.</p>
        <ol className="mt-3 space-y-2">
          {(data?.events ?? []).length === 0 && <p className="text-xs" style={{ color: 'var(--ink-3)' }}>Nothing yet.</p>}
          {(data?.events ?? []).map((e, i) => (
            <li key={i} className="flex items-start gap-2 text-xs" style={{ color: 'var(--ink-2)' }}>
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: 'var(--brand-strong)' }} />
              <span>
                <span className="font-medium capitalize" style={{ color: 'var(--ink)' }}>{e.status.replace(/_/g, ' ')}</span>
                {e.by ? ` · by ${e.by}` : ''} · {relativeTime(e.at)}
                {e.note && <span className="block" style={{ color: 'var(--ink-3)' }}>{e.note}</span>}
              </span>
            </li>
          ))}
        </ol>
        {(data?.appeals ?? []).length > 0 && (
          <>
            <h3 className="mt-4 text-sm font-semibold" style={{ color: 'var(--ink)' }}>Appeals</h3>
            <ul className="mt-1 space-y-1 text-xs" style={{ color: 'var(--ink-2)' }}>
              {data!.appeals.map((a) => (
                <li key={a.id} className="flex items-center gap-2">
                  <Badge tone={a.status === 'granted' ? 'ok' : a.status === 'denied' ? 'danger' : 'warn'}>{a.status}</Badge>
                  {a.subjectType.replace(/_/g, ' ')} · {relativeTime(a.createdAt)}
                  {a.decisionNote && <span style={{ color: 'var(--ink-3)' }}>— {a.decisionNote}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {/* modals */}
      <Modal
        open={!!codeState}
        onClose={() => setCodeState(null)}
        title={`Verify your ${codeState?.kind ?? 'contact'}`}
        description={codeState?.masked ? `Enter the six-digit code sent to ${codeState.masked}.` : 'Enter the six-digit code.'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCodeState(null)}>Cancel</Button>
            <Button onClick={confirmCode} disabled={(codeState?.code ?? '').length < 4}>Confirm</Button>
          </>
        }
      >
        <Field label="Code" htmlFor="v-code">
          <Input id="v-code" inputMode="numeric" maxLength={8} value={codeState?.code ?? ''} onChange={(e) => setCodeState(codeState ? { ...codeState, code: e.target.value } : null)} />
        </Field>
        {codeState?.demo && (
          <p className="mt-2 rounded-lg border p-2 text-[11px]" style={{ borderColor: 'var(--warn)', color: 'var(--ink-2)' }}>
            Demo instance without a delivery gateway — the code would have been{' '}
            <strong data-testid="demo-code">{codeState.demo}</strong>.
          </p>
        )}
      </Modal>

      <Modal
        open={identityOpen}
        onClose={() => setIdentityOpen(false)}
        title="Identity verification"
        description="Send a masked reference, not a document. A moderator reviews it; nothing sensitive is stored."
        footer={
          <>
            <Button variant="ghost" onClick={() => setIdentityOpen(false)}>Cancel</Button>
            <Button loading={busy} onClick={submitIdentity} disabled={identityForm.last4.length !== 4}>Submit for review</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Document type" htmlFor="v-doctype">
            <Select id="v-doctype" value={identityForm.documentType} onChange={(e) => setIdentityForm({ ...identityForm, documentType: e.target.value })}>
              <option value="driving_licence">Driving licence</option>
              <option value="aadhaar">Aadhaar (masked)</option>
              <option value="passport">Passport</option>
              <option value="voter_id">Voter ID</option>
              <option value="other">Other government photo ID</option>
            </Select>
          </Field>
          <Field label="Last four characters" htmlFor="v-last4" hint="Never enter the full number, and never upload a photo here.">
            <Input id="v-last4" maxLength={4} value={identityForm.last4} onChange={(e) => setIdentityForm({ ...identityForm, last4: e.target.value.toUpperCase() })} />
          </Field>
          <p className="text-[11px] leading-relaxed" style={{ color: 'var(--ink-3)' }}>
            OpenRide stores “{identityForm.documentType.replace(/_/g, ' ')} ••••{identityForm.last4 || 'XXXX'}” and your reviewer’s note. If your
            operator configured an identity provider, the check goes there instead and only its reference is stored.
          </p>
        </div>
      </Modal>

      <Modal
        open={eligibilityOpen}
        onClose={() => setEligibilityOpen(false)}
        title="WomenConnect eligibility"
        description="A private declaration reviewed by a person. It is never shown publicly and never inferred automatically."
        footer={
          <>
            <Button variant="ghost" onClick={() => setEligibilityOpen(false)}>Cancel</Button>
            <Button loading={busy} onClick={submitEligibility} disabled={attestation.trim().length < 20}>Submit for review</Button>
          </>
        }
      >
        <Field
          label="How should moderators confirm eligibility?"
          hint="For example: which document already on file supports this, or how you would like to be contacted privately. Do not paste identity numbers."
          htmlFor="v-attest"
        >
          <Textarea id="v-attest" rows={5} maxLength={500} value={attestation} onChange={(e) => setAttestation(e.target.value)} />
        </Field>
      </Modal>

      <Modal
        open={!!appealOpen}
        onClose={() => setAppealOpen(null)}
        title="Appeal a verification decision"
        description="A different moderator reviews appeals. Explain what may have been missed."
        footer={
          <>
            <Button variant="ghost" onClick={() => setAppealOpen(null)}>Cancel</Button>
            <Button onClick={sendAppeal} disabled={appealBody.trim().length < 20}>Submit appeal</Button>
          </>
        }
      >
        <Textarea rows={5} maxLength={1000} value={appealBody} onChange={(e) => setAppealBody(e.target.value)} placeholder="What should the reviewer know?" />
      </Modal>
    </>
  );
}
