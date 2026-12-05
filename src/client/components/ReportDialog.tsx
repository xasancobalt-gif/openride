import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from './icons';
import { Badge, Button, Field, Input, Modal, Select, Textarea } from './ui';
import { api, ApiError } from '../lib/api';
import { useToast } from '../lib/store';

export const REPORT_CATEGORIES = [
  { value: 'harassment', label: 'Harassment or abuse', urgent: false },
  { value: 'threats', label: 'Threats or intimidation', urgent: true },
  { value: 'safety_risk', label: 'Immediate safety concern', urgent: true },
  { value: 'location_misuse', label: 'Misuse of my location', urgent: true },
  { value: 'impersonation', label: 'Impersonation or fake profile', urgent: false },
  { value: 'scam_fraud', label: 'Scam or fraud', urgent: false },
  { value: 'discrimination', label: 'Discrimination', urgent: false },
  { value: 'inappropriate_content', label: 'Inappropriate content', urgent: false },
  { value: 'spam', label: 'Spam or advertising', urgent: false },
  { value: 'false_reporting', label: 'False or malicious reporting', urgent: false },
  { value: 'other', label: 'Something else', urgent: false },
] as const;

/**
 * Report flow.
 *
 * The confirmation screen is deliberately honest: a report does not suspend
 * anyone, it goes to a human queue with a case reference, and both sides have an
 * appeal path. Evidence is optional and encrypted-at-rest by the operator's disk
 * (see docs/PRIVACY.md); we store text and small images only.
 */
export function ReportDialog({
  open,
  onClose,
  userId,
  name,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  userId: string;
  name: string;
  onDone?: () => void;
}) {
  const { push } = useToast();
  const [category, setCategory] = useState<string>('harassment');
  const [details, setDetails] = useState('');
  const [incidentAt, setIncidentAt] = useState('');
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ caseRef: string; severity: string; reviewTarget: string } | null>(null);

  const reset = () => {
    setCategory('harassment');
    setDetails('');
    setIncidentAt('');
    setEvidence('');
    setResult(null);
  };

  const submit = async () => {
    setBusy(true);
    try {
      const payload: any = {
        userId,
        category,
        details: details.trim() || undefined,
        incidentAt: incidentAt ? new Date(incidentAt).toISOString() : undefined,
      };
      if (evidence.trim()) payload.evidence = [{ kind: 'text', body: evidence.trim() }];
      const res = await api.post<{ caseRef: string; severity: string; reviewTarget: string }>('/reports', payload);
      setResult(res);
      onDone?.();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'duplicate_report') {
        push({ title: 'Already open', description: err.message, tone: 'info' });
        setResult({ caseRef: (err as any).caseRef ?? '—', severity: 'normal', reviewTarget: '' });
      } else {
        push({ title: 'Could not file the report', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        onClose();
        reset();
      }}
      title={result ? 'Report received' : `Report ${name}`}
      description={result ? undefined : 'Reports go to human moderators. Filing one does not suspend anyone by itself.'}
      footer={
        result ? (
          <Button variant="primary" onClick={() => { onClose(); reset(); }}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => { onClose(); reset(); }}>
              Cancel
            </Button>
            <Button loading={busy} onClick={submit} disabled={!details.trim() && category !== 'spam'}>
              File report
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3 text-sm" style={{ color: 'var(--ink-2)' }}>
          <div className="rounded-xl border p-3" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}>
            <p className="text-[11px] uppercase tracking-wide" style={{ color: 'var(--ink-3)' }}>Case reference</p>
            <p className="font-mono text-lg font-semibold" style={{ color: 'var(--ink)' }}>{result.caseRef}</p>
            <p className="mt-1 text-xs">
              Priority: <strong>{result.severity}</strong>
              {result.reviewTarget ? ` · first review target ${new Date(result.reviewTarget).toLocaleString()}` : ''}
            </p>
          </div>
          <ul className="space-y-1.5 text-xs leading-relaxed">
            <li className="flex gap-2"><Icon name="check" size={13} /> A moderator reviews this — not an automated system.</li>
            <li className="flex gap-2"><Icon name="check" size={13} /> Nobody was suspended because you reported them.</li>
            <li className="flex gap-2"><Icon name="check" size={13} /> The other person is told only if a moderator asks for their side.</li>
            <li className="flex gap-2"><Icon name="check" size={13} /> You can follow the case and appeal a decision.</li>
          </ul>
          <Link to="/app/safety?tab=cases" className="btn btn-outline btn-sm" onClick={() => { onClose(); reset(); }}>
            Track this case
          </Link>
          <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
            In immediate danger? Call your local emergency number now — OpenRide does not contact emergency services.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div>
            <label className="label" htmlFor="report-category">What happened?</label>
            <Select id="report-category" value={category} onChange={(e) => setCategory(e.target.value)}>
              {REPORT_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
            {(REPORT_CATEGORIES.find((c) => c.value === category) as any)?.urgent && (
              <p className="mt-1.5 flex items-start gap-1.5 text-[11px]" style={{ color: 'var(--danger)' }}>
                <Icon name="alert" size={12} /> Urgent categories are triaged first. For immediate danger, call emergency services.
              </p>
            )}
          </div>
          <Field label="What happened? (the more specific, the easier to review)" htmlFor="report-details">
            <Textarea
              id="report-details"
              rows={4}
              maxLength={4000}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Include what was said or done, and when."
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="When did it happen? (optional)" htmlFor="report-when">
              <Input id="report-when" type="datetime-local" value={incidentAt} onChange={(e) => setIncidentAt(e.target.value)} />
            </Field>
            <Field label="Category check" htmlFor="report-cat-view">
              <div id="report-cat-view" className="flex h-[42px] items-center">
                <Badge tone="neutral">{REPORT_CATEGORIES.find((c) => c.value === category)?.label}</Badge>
              </div>
            </Field>
          </div>
          <Field
            label="Evidence (optional)"
            hint="Paste a description or transcript. Do not include identity documents or other people's private data."
            htmlFor="report-evidence"
          >
            <Textarea
              id="report-evidence"
              rows={3}
              maxLength={2000}
              value={evidence}
              onChange={(e) => setEvidence(e.target.value)}
              placeholder="e.g. “Messages at 21:14 and 21:16 — quoted in the description.”"
            />
          </Field>
          <p className="text-[11px] leading-relaxed" style={{ color: 'var(--ink-3)' }}>
            You will get a case reference. Missing evidence is not a reason to dismiss a report; moderators record what they could verify.
          </p>
        </div>
      )}
    </Modal>
  );
}
