import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader, useDocumentTitle } from '../components/AppShell';
import { Icon } from '../components/icons';
import { Button, EmptyState, relativeTime } from '../components/ui';
import { api, type AppNotification } from '../lib/api';
import { useNotifications, useRealtime } from '../lib/store';

const ICONS: Record<string, string> = {
  message: 'chat',
  nearby: 'compass',
  report: 'shield',
  system: 'spark',
};

export default function Notifications() {
  useDocumentTitle('Notifications');
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const { setUnread, refresh } = useNotifications();
  const { on } = useRealtime();
  const navigate = useNavigate();

  const load = async () => {
    try {
      const res = await api.get<{ notifications: AppNotification[]; unreadCount: number }>('/notifications');
      setItems(res.notifications);
      setUnread(res.unreadCount);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const off = on('notification', () => load());
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);

  const markAll = async () => {
    await api.post('/notifications/read-all');
    setItems((prev) => prev.map((n) => ({ ...n, readAt: new Date().toISOString() })));
    setUnread(0);
    refresh();
  };

  const open = async (n: AppNotification) => {
    if (!n.readAt) {
      await api.post(`/notifications/${n.id}/read`);
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)));
      refresh();
    }
    if (n.data?.conversationId) navigate(`/app/chat/${n.data.conversationId}`);
  };

  const unread = items.filter((n) => !n.readAt).length;

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Notifications"
        description="Messages and platform notices. Turn categories on or off in Settings → Notifications."
        action={
          <Button variant="ghost" size="sm" icon="check" onClick={markAll} disabled={!unread}>
            Mark all read
          </Button>
        }
      />

      {loading ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => <div key={i} className="skeleton h-16 rounded-xl" />)}
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon="bell" title="Nothing here yet" description="New messages and platform notices will appear here." />
      ) : (
        <ul className="space-y-2">
          {items.map((n) => (
            <li key={n.id}>
              <button
                onClick={() => open(n)}
                className="flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition-colors hover:opacity-90"
                style={{
                  borderColor: n.readAt ? 'var(--border)' : 'var(--brand-strong)',
                  background: n.readAt ? 'var(--surface)' : 'color-mix(in srgb, var(--brand) 7%, var(--surface))',
                }}
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg" style={{ background: 'var(--surface-2)', color: 'var(--ink-2)' }}>
                  <Icon name={ICONS[n.type] ?? 'bell'} size={16} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>{n.title}</span>
                    {!n.readAt && <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: 'var(--brand)' }} />}
                  </span>
                  {n.body && (
                    <span className="mt-0.5 block line-clamp-2 text-xs leading-relaxed" style={{ color: 'var(--ink-2)' }}>{n.body}</span>
                  )}
                  <span className="mt-1 block text-[10px]" style={{ color: 'var(--ink-3)' }}>{relativeTime(n.createdAt)}</span>
                </span>
                {n.data?.conversationId && <Icon name="chevronRight" size={14} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
