import React from 'react';
import { Icon } from './icons';
import type { Badges } from '../lib/api';

/**
 * Verification badges.
 *
 * The labels are deliberately precise: "contact verified" means a code was
 * confirmed, "ID reviewed" means a human looked at an identity declaration, and
 * "WomenConnect" means eligibility was reviewed privately. None of them claim a
 * background check or that a person is safe to travel with.
 */
export function VerificationBadges({
  badges,
  size = 'sm',
  showWomenConnect = true,
}: {
  badges?: Badges | null;
  size?: 'sm' | 'md';
  showWomenConnect?: boolean;
}) {
  if (!badges) return null;
  const pad = size === 'md' ? 'px-2 py-1 text-[11px]' : 'px-1.5 py-0.5 text-[10px]';
  const chip = (tone: 'ok' | 'brand' | 'neutral', icon: string, label: string, title: string) => {
    const styles: Record<string, { bg: string; fg: string; border: string }> = {
      ok: { bg: 'color-mix(in srgb, var(--ok) 14%, transparent)', fg: 'var(--ok)', border: 'color-mix(in srgb, var(--ok) 30%, transparent)' },
      brand: { bg: 'color-mix(in srgb, var(--brand) 16%, transparent)', fg: 'var(--brand-strong)', border: 'color-mix(in srgb, var(--brand) 38%, transparent)' },
      neutral: { bg: 'var(--surface-2)', fg: 'var(--ink-3)', border: 'var(--border)' },
    };
    const s = styles[tone];
    return (
      <span
        key={label}
        title={title}
        className={`inline-flex items-center gap-1 rounded-full border font-semibold ${pad}`}
        style={{ background: s.bg, color: s.fg, borderColor: s.border }}
      >
        <Icon name={icon} size={size === 'md' ? 12 : 10} />
        {label}
      </span>
    );
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {badges.contactVerified && chip('ok', 'mail', 'Contact', 'Email or mobile number confirmed with a one-time code.')}
      {badges.identityVerified && chip('ok', 'shield', 'ID reviewed', 'Identity declaration reviewed by a human moderator. Not a background check.')}
      {showWomenConnect &&
        badges.womenConnectEligible &&
        chip('brand', 'users', 'WomenConnect', 'Eligibility for WomenConnect was reviewed privately. This is not a safety guarantee.')}
    </span>
  );
}
