import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from './icons';
import { Avatar, Badge, Button, Modal, categoryLabel } from './ui';
import { api, ApiError, type NearbyRider } from '../lib/api';
import { useToast } from '../lib/store';
import { ReportDialog } from './ReportDialog';
import { VerificationBadges } from './VerificationBadges';

export function CategoryIcon({ category, size = 14 }: { category: string; size?: number }) {
  return <Icon name={category.includes('scooter') || category === 'moped' ? 'scooter' : 'bike'} size={size} />;
}

export function RiderCard({
  rider,
  onSelect,
  onMessage,
  onToggleFavourite,
  selected,
  compact,
}: {
  rider: NearbyRider;
  onSelect?: () => void;
  onMessage?: () => void;
  onToggleFavourite?: () => void;
  selected?: boolean;
  compact?: boolean;
}) {
  return (
    <article
      onClick={onSelect}
      className={`group cursor-pointer rounded-xl border p-3 transition-all ${selected ? 'shadow-card' : ''}`}
      style={{
        background: 'var(--surface)',
        borderColor: selected ? 'var(--brand-strong)' : 'var(--border)',
        boxShadow: selected ? '0 0 0 1px var(--brand-strong)' : undefined,
      }}
    >
      <div className="flex items-start gap-3">
        <div className="relative">
          <Avatar src={rider.avatarUrl} name={rider.fullName} size={compact ? 38 : 44} />
          <span
            className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2"
            style={{ background: rider.online ? 'var(--ok)' : 'var(--ink-3)', borderColor: 'var(--surface)' }}
            aria-label={rider.online ? 'Online' : 'Offline'}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-sm font-semibold" style={{ color: 'var(--ink)' }}>
              {rider.fullName}
            </h3>
            {rider.demo && <Badge tone="warn">Demo</Badge>}
            {!rider.online && <Badge tone="neutral">Offline</Badge>}
          </div>
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs" style={{ color: 'var(--ink-2)' }}>
            <CategoryIcon category={rider.category} size={13} />
            {rider.bikeMake}
            {rider.bikeModel ? ` ${rider.bikeModel}` : ''}
            <span style={{ color: 'var(--ink-3)' }}>· {categoryLabel(rider.category)}</span>
          </p>
          {rider.badges && (rider.badges.identityVerified || rider.badges.womenConnectEligible) && (
            <div className="mt-1.5">
              <VerificationBadges badges={rider.badges} />
            </div>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]" style={{ color: 'var(--ink-3)' }}>
            {rider.distanceLabel && (
              <span className="inline-flex items-center gap-1 font-medium" style={{ color: 'var(--ink-2)' }}>
                <Icon name="pin" size={11} /> {rider.distanceLabel}
                {rider.approximate && ' approx.'}
              </span>
            )}
            {rider.locationHidden && <span>· position hidden</span>}
            {rider.operatingArea && <span>· {rider.operatingArea}</span>}
            {rider.helmetAvailable && <span>· spare helmet</span>}
          </div>
        </div>
        {onToggleFavourite && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavourite();
            }}
            aria-label={rider.favourite ? 'Remove from favourites' : 'Save to favourites'}
            aria-pressed={rider.favourite}
            className="rounded-lg p-1.5"
            style={{ color: rider.favourite ? 'var(--danger)' : 'var(--ink-3)' }}
          >
            <Icon name="heart" size={16} fill={rider.favourite ? 'currentColor' : 'none'} />
          </button>
        )}
      </div>
      {!compact && (
        <div className="mt-3 flex items-center gap-2">
          <Button size="sm" variant="primary" icon="chat" onClick={(e) => { e.stopPropagation(); onMessage?.(); }} disabled={!rider.online && !rider.canMessage}>
            Message
          </Button>
          <Link
            to={`/r/${rider.id}`}
            onClick={(e) => e.stopPropagation()}
            className="btn btn-outline btn-sm"
          >
            Profile
          </Link>
          {!rider.canMessage && (
            <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
              not accepting messages
            </span>
          )}
        </div>
      )}
    </article>
  );
}

/* ------------------------------------------------------------------ */
/* Block & report                                                      */
/* ------------------------------------------------------------------ */

export function SafetyMenu({
  userId,
  name,
  compactText,
  onBlocked,
  onReported,
}: {
  userId: string;
  name: string;
  compactText?: boolean;
  onBlocked?: () => void;
  onReported?: () => void;
}) {
  const { push } = useToast();
  const [open, setOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const block = async () => {
    setBusy(true);
    try {
      await api.post('/blocks', { userId });
      push({ title: `${name} blocked`, description: 'They can no longer see or message you.', tone: 'success' });
      setBlockOpen(false);
      onBlocked?.();
    } catch (err) {
      push({ title: 'Could not block', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="btn btn-ghost btn-sm"
        aria-label="Safety options"
        title="Safety options"
      >
        <Icon name="shield" size={14} />
        {!compactText && 'Safety'}
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title="Safety options" description={`Block or report ${name}. Reports are reviewed by moderators.`}>
        <div className="flex flex-col gap-2">
          <button
            className="flex items-center gap-3 rounded-xl border p-3 text-left"
            style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}
            onClick={() => { setOpen(false); setBlockOpen(true); }}
          >
            <Icon name="ban" size={18} />
            <span>
              <span className="block text-sm font-semibold">Block {name}</span>
              <span className="block text-xs" style={{ color: 'var(--ink-3)' }}>
                Hides them from your map, inbox and requests.
              </span>
            </span>
          </button>
          <button
            className="flex items-center gap-3 rounded-xl border p-3 text-left"
            style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}
            onClick={() => { setOpen(false); setReportOpen(true); }}
          >
            <Icon name="flag" size={18} />
            <span>
              <span className="block text-sm font-semibold">Report {name}</span>
              <span className="block text-xs" style={{ color: 'var(--ink-3)' }}>
                Harassment, spam, fake profiles or a safety concern.
              </span>
            </span>
          </button>
        </div>
      </Modal>

      <Modal
        open={blockOpen}
        onClose={() => setBlockOpen(false)}
        title={`Block ${name}?`}
        description="Blocking is instant and mutual in effect: neither of you will see the other on the map or in messages."
        footer={
          <>
            <Button variant="ghost" onClick={() => setBlockOpen(false)}>Cancel</Button>
            <Button variant="danger" loading={busy} onClick={block}>Block</Button>
          </>
        }
      />

      <ReportDialog
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        userId={userId}
        name={name}
        onDone={() => {
          setReportOpen(false);
          onReported?.();
        }}
      />
    </>
  );
}
