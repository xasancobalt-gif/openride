import React, { useEffect } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Icon, Logo } from './icons';
import { Avatar, Badge, StatusDot } from './ui';
import { useAuth, useNotifications, useRealtime, useTheme } from '../lib/store';
import { api } from '../lib/api';
import { SosLauncher } from './SosLauncher';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
}

function navFor(role: string): NavItem[] {
  if (role === 'rider') {
    return [
      { to: '/app/rider', label: 'Dashboard', icon: 'activity', end: true },
      { to: '/app/chat', label: 'Messages', icon: 'chat' },
      { to: '/app/favourites', label: 'Connections', icon: 'star' },
      { to: '/app/safety', label: 'Safety', icon: 'shield' },
      { to: '/app/notifications', label: 'Alerts', icon: 'bell' },
      { to: '/app/settings', label: 'Settings', icon: 'settings' },
    ];
  }
  if (role === 'customer') {
    return [
      { to: '/app/customer', label: 'Live map', icon: 'map', end: true },
      { to: '/app/chat', label: 'Messages', icon: 'chat' },
      { to: '/app/favourites', label: 'Favourites', icon: 'heart' },
      { to: '/app/safety', label: 'Safety', icon: 'shield' },
      { to: '/app/notifications', label: 'Alerts', icon: 'bell' },
      { to: '/app/settings', label: 'Settings', icon: 'settings' },
    ];
  }
  return [{ to: '/admin', label: 'Moderation', icon: 'shield', end: true }];
}

export function AppShell({ children, fullBleed = false }: { children: React.ReactNode; fullBleed?: boolean }) {
  const { me, logout } = useAuth();
  const { mode, toggle } = useTheme();
  const { unread, refresh, setUnread } = useNotifications();
  const { on, connected } = useRealtime();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const off = on('notification', () => {
      setUnread(unread + 1);
      refresh();
    });
    return off;
  }, [on, unread, refresh, setUnread]);

  if (!me) return null;
  const items = navFor(me.user.role);
  const presence = me.presence?.status ?? 'offline';

  const doLogout = async () => {
    await logout();
    navigate('/');
  };

  return (
    <div className="flex min-h-full flex-col lg:flex-row" style={{ background: 'var(--bg)' }}>
      {/* ---------------- desktop sidebar ---------------- */}
      <aside
        className="sticky top-0 hidden h-screen w-[252px] shrink-0 flex-col border-r px-4 py-5 lg:flex"
        style={{ borderColor: 'var(--border)', background: 'var(--bg-elevated)' }}
      >
        <Link to="/" className="mb-6 px-2" aria-label="OpenRide home">
          <Logo />
        </Link>

        <nav className="flex flex-col gap-1" aria-label="Main">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                  isActive ? 'shadow-card' : 'hover:opacity-90'
                }`
              }
              style={({ isActive }: { isActive: boolean }) => ({
                background: isActive ? 'var(--surface)' : 'transparent',
                color: isActive ? 'var(--ink)' : 'var(--ink-2)',
                border: `1px solid ${isActive ? 'var(--border)' : 'transparent'}`,
              })}
            >
              <Icon name={item.icon} size={17} />
              <span className="flex-1">{item.label}</span>
              {item.label === 'Alerts' && unread > 0 && (
                <span className="rounded-full px-1.5 py-0.5 text-[10px] font-bold" style={{ background: 'var(--brand)', color: 'var(--brand-ink)' }}>
                  {unread}
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="mt-6 rounded-xl border p-3" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}>
            <StatusDot status={presence} />{' '}
            {me.user.role === 'rider' ? `You are ${presence}` : me.user.role === 'admin' ? 'Moderator session' : 'Signed in'}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>
            {me.user.role === 'rider'
              ? 'Only you control when your location is shared.'
              : me.user.role === 'admin'
                ? 'Moderation has no access to coordinates or availability.'
                : 'Your location is used for search only — it is never stored.'}
          </p>
          <div className="mt-2 flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--ink-3)' }}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: connected ? 'var(--ok)' : 'var(--warn)' }} />
            {connected ? 'Realtime connected' : 'Reconnecting…'}
          </div>
        </div>

        <div className="mt-auto pt-4">
          <div className="mb-2 flex items-center gap-2">
            <button
              onClick={toggle}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs font-medium"
              style={{ borderColor: 'var(--border)', color: 'var(--ink-2)', background: 'var(--surface)' }}
            >
              <Icon name={mode === 'dark' ? 'sun' : 'moon'} size={13} /> {mode === 'dark' ? 'Light' : 'Dark'}
            </button>
            <Link
              to={me.user.role === 'admin' ? '/admin' : '/legal/safety'}
              aria-label="Safety guidance"
              className="flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium"
              style={{ borderColor: 'var(--border)', color: 'var(--ink-2)', background: 'var(--surface)' }}
            >
              <Icon name="shield" size={13} />
            </Link>
          </div>
          <div className="flex items-center gap-2.5 rounded-xl border p-2" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
            <Avatar src={me.user.avatarUrl} name={me.user.fullName} size={34} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>
                {me.user.fullName}
              </p>
              <p className="truncate text-[11px] capitalize" style={{ color: 'var(--ink-3)' }}>
                {me.user.role}
              </p>
            </div>
            <button onClick={doLogout} aria-label="Sign out" className="rounded-lg p-1.5" style={{ color: 'var(--ink-3)' }}>
              <Icon name="logout" size={15} />
            </button>
          </div>
        </div>
      </aside>

      {/* ---------------- mobile header ---------------- */}
      <header
        className="sticky top-0 z-[400] flex items-center justify-between gap-2 border-b px-4 py-3 lg:hidden"
        style={{ borderColor: 'var(--border)', background: 'color-mix(in srgb, var(--bg) 88%, transparent)', backdropFilter: 'blur(12px)' }}
      >
        <Link to={me.user.role === 'admin' ? '/admin' : me.user.role === 'rider' ? '/app/rider' : '/app/customer'} aria-label="OpenRide">
          <Logo size={24} />
        </Link>
        <div className="flex items-center gap-1.5">
          <button onClick={toggle} aria-label="Toggle theme" className="grid h-8 w-8 place-items-center rounded-lg" style={{ color: 'var(--ink-2)' }}>
            <Icon name={mode === 'dark' ? 'sun' : 'moon'} size={16} />
          </button>
          <Link to="/app/notifications" aria-label="Notifications" className="relative grid h-8 w-8 place-items-center rounded-lg" style={{ color: 'var(--ink-2)' }}>
            <Icon name="bell" size={17} />
            {unread > 0 && (
              <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[9px] font-bold" style={{ background: 'var(--brand)', color: 'var(--brand-ink)' }}>
                {unread}
              </span>
            )}
          </Link>
          <Link to="/app/settings" aria-label="Your profile">
            <Avatar src={me.user.avatarUrl} name={me.user.fullName} size={28} />
          </Link>
        </div>
      </header>

      {/* ---------------- content ---------------- */}
      <main className={`min-w-0 flex-1 ${fullBleed ? '' : 'px-4 pb-24 pt-4 sm:px-6 lg:px-8 lg:pb-10 lg:pt-6'}`}>{children}</main>

      {me.user.role !== 'admin' && <SosLauncher />}

      {/* ---------------- mobile bottom nav ---------------- */}
      <nav
        className="pb-safe fixed inset-x-0 bottom-0 z-[400] border-t lg:hidden"
        style={{ borderColor: 'var(--border)', background: 'color-mix(in srgb, var(--bg-elevated) 94%, transparent)', backdropFilter: 'blur(14px)' }}
        aria-label="Primary"
      >
        <div className="mx-auto flex max-w-md items-stretch justify-between px-2">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className="relative flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium"
              style={({ isActive }: { isActive: boolean }) => ({ color: isActive ? 'var(--ink)' : 'var(--ink-3)' })}
            >
              {({ isActive }: { isActive: boolean }) => (
                <>
                  <span
                    className="grid h-8 w-12 place-items-center rounded-lg transition-colors"
                    style={{ background: isActive ? 'var(--brand)' : 'transparent', color: isActive ? 'var(--brand-ink)' : 'var(--ink-3)' }}
                  >
                    <Icon name={item.icon} size={17} />
                  </span>
                  {item.label === 'Alerts' && unread > 0 && (
                    <span className="absolute right-4 top-1.5 h-1.5 w-1.5 rounded-full" style={{ background: 'var(--danger)' }} />
                  )}
                  {item.label}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}

/** Small helper banner shown wherever demo data is on screen. */
export function DemoBadge({ className = '' }: { className?: string }) {
  return (
    <Badge tone="warn" className={className}>
      <Icon name="spark" size={10} /> Demo
    </Badge>
  );
}

export function PageHeader({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight sm:text-2xl" style={{ color: 'var(--ink)' }}>
          {title}
        </h1>
        {description && (
          <p className="mt-1 max-w-2xl text-sm" style={{ color: 'var(--ink-2)' }}>
            {description}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · OpenRide`;
  }, [title]);
}
