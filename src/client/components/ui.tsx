import React, { useEffect, useId, useRef, useState } from 'react';
import { Icon } from './icons';

/* --------------------------------- Button -------------------------------- */

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'dark' | 'ghost' | 'outline' | 'danger' | 'plain';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: string;
  full?: boolean;
};

export function Button({ variant = 'primary', size = 'md', loading, icon, full, className = '', children, ...rest }: ButtonProps) {
  const sizeCls = size === 'sm' ? 'px-3 py-1.5 text-xs rounded-lg' : size === 'lg' ? 'px-5 py-3 text-[15px] rounded-xl' : '';
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={`btn btn-${variant} ${sizeCls} ${full ? 'w-full' : ''} ${className}`}
    >
      {loading ? <Spinner size={15} /> : icon ? <Icon name={icon} size={size === 'sm' ? 14 : 16} /> : null}
      {children}
    </button>
  );
}

export function Spinner({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={`animate-spin ${className}`} aria-label="Loading">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/* --------------------------------- Fields -------------------------------- */

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
  htmlFor?: string;
}) {
  const autoId = useId();
  const id = htmlFor ?? autoId;
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  // Associate the label with the control for screen readers and label queries.
  const control = React.isValidElement(children)
    ? React.cloneElement(children as React.ReactElement<any>, {
        id: (children as React.ReactElement<any>).props.id ?? id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy,
      })
    : children;
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {control}
      {error ? (
        <p className="err" id={`${id}-error`} role="alert">{error}</p>
      ) : hint ? (
        <p className="hint" id={`${id}-hint`}>{hint}</p>
      ) : null}
    </div>
  );
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(
  function Input({ invalid, className = '', ...rest }, ref) {
    return <input ref={ref} {...rest} className={`input ${invalid ? 'input-error' : ''} ${className}`} />;
  },
);

export function Textarea({ invalid, className = '', ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  return <textarea {...rest} className={`input ${invalid ? 'input-error' : ''} ${className}`} />;
}

export function Select({ invalid, className = '', children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  return (
    <div className="relative">
      <select {...rest} className={`input appearance-none pr-9 ${invalid ? 'input-error' : ''} ${className}`}>
        {children}
      </select>
      <Icon name="chevronDown" size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0">
        <label htmlFor={id} className="cursor-pointer text-sm font-medium" style={{ color: 'var(--ink)' }}>
          {label}
        </label>
        {description && (
          <p className="mt-0.5 text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>
            {description}
          </p>
        )}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-40"
        style={{
          background: checked ? 'var(--brand)' : 'var(--surface-3)',
          borderColor: checked ? 'var(--brand)' : 'var(--border-strong)',
        }}
      >
        <span
          className="absolute top-0.5 h-[18px] w-[18px] rounded-full transition-all"
          style={{
            left: checked ? 22 : 2,
            background: checked ? 'var(--brand-ink)' : 'var(--surface)',
            boxShadow: '0 1px 3px rgba(0,0,0,0.25)',
          }}
        />
      </button>
    </div>
  );
}

export function Slider({
  value,
  min,
  max,
  step = 0.5,
  onChange,
  format,
  label,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  label: string;
}) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between">
        <span className="label mb-0">{label}</span>
        <span className="text-sm font-semibold tabular-nums" style={{ color: 'var(--ink)' }}>
          {format ? format(value) : value}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-6 w-full cursor-pointer appearance-none bg-transparent"
        style={{ accentColor: 'var(--brand)' }}
      />
    </div>
  );
}

/* --------------------------------- Display ------------------------------- */

export function Avatar({ src, name, size = 40, className = '', ring }: { src?: string | null; name: string; size?: number; className?: string; ring?: boolean }) {
  const initials = name
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  const hue = [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  return (
    <span
      className={`relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full ${className}`}
      style={{
        width: size,
        height: size,
        background: src ? 'var(--surface-3)' : `hsl(${hue} 55% 42%)`,
        color: '#fff',
        fontSize: Math.max(10, size * 0.34),
        fontWeight: 600,
        boxShadow: ring ? '0 0 0 2px var(--surface), 0 0 0 3.5px var(--border-strong)' : undefined,
      }}
      aria-hidden={!!src}
    >
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : initials}
    </span>
  );
}

export function Badge({ children, tone = 'neutral', className = '' }: { children: React.ReactNode; tone?: 'neutral' | 'ok' | 'warn' | 'danger' | 'brand' | 'info'; className?: string }) {
  const tones: Record<string, { bg: string; fg: string }> = {
    neutral: { bg: 'var(--surface-3)', fg: 'var(--ink-2)' },
    ok: { bg: 'color-mix(in srgb, var(--ok) 16%, transparent)', fg: 'var(--ok)' },
    warn: { bg: 'color-mix(in srgb, var(--warn) 18%, transparent)', fg: 'var(--warn)' },
    danger: { bg: 'color-mix(in srgb, var(--danger) 14%, transparent)', fg: 'var(--danger)' },
    brand: { bg: 'color-mix(in srgb, var(--brand) 24%, transparent)', fg: 'color-mix(in srgb, var(--brand) 60%, var(--ink))' },
    info: { bg: 'color-mix(in srgb, var(--accent) 14%, transparent)', fg: 'var(--accent)' },
  };
  const t = tones[tone];
  return (
    <span className={`badge ${className}`} style={{ background: t.bg, color: t.fg }}>
      {children}
    </span>
  );
}

export function StatusDot({ status }: { status: 'online' | 'paused' | 'offline' }) {
  const color = status === 'online' ? 'var(--ok)' : status === 'paused' ? 'var(--warn)' : 'var(--ink-3)';
  return (
    <span className="relative inline-flex h-2 w-2">
      {status === 'online' && <span className="absolute inset-0 animate-ping rounded-full" style={{ background: color, opacity: 0.5 }} />}
      <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: color }} />
    </span>
  );
}

export function Card({ children, className = '', as: As = 'div', ...rest }: any) {
  return (
    <As {...rest} className={`card ${className}`}>
      {children}
    </As>
  );
}

export function SectionTitle({ eyebrow, title, description, action }: { eyebrow?: string; title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <div>
        {eyebrow && (
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--ink-3)' }}>
            {eyebrow}
          </p>
        )}
        <h2 className="text-lg font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>
          {title}
        </h2>
        {description && (
          <p className="mt-1 text-sm" style={{ color: 'var(--ink-2)' }}>
            {description}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ icon = 'compass', title, description, action }: { icon?: string; title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-12 text-center" style={{ borderColor: 'var(--border-strong)' }}>
      <span className="mb-3 grid h-11 w-11 place-items-center rounded-full" style={{ background: 'var(--surface-2)', color: 'var(--ink-2)' }}>
        <Icon name={icon} size={20} />
      </span>
      <p className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
        {title}
      </p>
      {description && (
        <p className="mt-1 max-w-sm text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ---------------------------------- Modal -------------------------------- */

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 460,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    ref.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[1100] flex items-end justify-center p-0 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0" style={{ background: 'rgba(6,8,10,0.55)', backdropFilter: 'blur(3px)' }} onClick={onClose} />
      <div
        ref={ref}
        tabIndex={-1}
        className="relative flex max-h-[92vh] w-full animate-fadeUp flex-col rounded-t-2xl border p-5 shadow-pop sm:max-h-[88vh] sm:rounded-2xl"
        style={{ maxWidth: width, background: 'var(--surface)', borderColor: 'var(--border)', outline: 'none' }}
      >
        <div className="mb-1 flex shrink-0 items-start justify-between gap-4">
          <h3 className="text-base font-semibold" style={{ color: 'var(--ink)' }}>
            {title}
          </h3>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-1" style={{ color: 'var(--ink-3)' }}>
            <Icon name="close" size={18} />
          </button>
        </div>
        {description && (
          <p className="mb-3 text-sm leading-relaxed" style={{ color: 'var(--ink-2)' }}>
            {description}
          </p>
        )}
        <div className="mt-2 min-h-0 flex-1 overflow-y-auto pr-0.5">{children}</div>
        {footer && (
          <div className="mt-4 flex shrink-0 justify-end gap-2 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-1 overflow-x-auto rounded-xl p-1" style={{ background: 'var(--surface-2)' }} role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className="whitespace-nowrap rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors"
          style={{
            background: value === t.id ? 'var(--surface)' : 'transparent',
            color: value === t.id ? 'var(--ink)' : 'var(--ink-3)',
            boxShadow: value === t.id ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
          }}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  if (Number.isNaN(then)) return '';
  if (diff < 45_000) return 'just now';
  if (diff < 90_000) return '1 min ago';
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)} h ago`;
  if (diff < 604_800_000) return `${Math.round(diff / 86_400_000)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

export function categoryLabel(category: string): string {
  switch (category) {
    case 'motorcycle':
      return 'Motorcycle';
    case 'scooter':
      return 'Scooter';
    case 'moped':
      return 'Moped';
    case 'electric_scooter':
      return 'Electric scooter';
    case 'electric_motorcycle':
      return 'Electric motorcycle';
    default:
      return category;
  }
}
