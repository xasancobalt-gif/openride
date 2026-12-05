import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader, useDocumentTitle } from '../components/AppShell';
import { Icon } from '../components/icons';
import { Avatar, Badge, Button, Card, EmptyState, categoryLabel } from '../components/ui';
import { api, type BlockedUser } from '../lib/api';
import { useAuth, useToast } from '../lib/store';

interface SavedConnection {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  city: string | null;
  bikeMake?: string;
  bikeModel?: string;
  category?: string;
  role?: string;
  online: boolean;
  savedAt: string;
}

export default function Favourites() {
  useDocumentTitle('Connections');
  const { me } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const [items, setItems] = useState<SavedConnection[]>([]);
  const [blocks, setBlocks] = useState<BlockedUser[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const [fav, blocked] = await Promise.all([
        api.get<{ favourites: SavedConnection[] }>('/favourites').catch(() => ({ favourites: [] })),
        api.get<{ blocks: BlockedUser[] }>('/blocks'),
      ]);
      setItems(fav.favourites);
      setBlocks(blocked.blocks);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const remove = async (id: string, name: string) => {
    await api.del(`/favourites/${id}`);
    setItems((prev) => prev.filter((i) => i.id !== id));
    push({ title: `${name} removed`, tone: 'info' });
  };

  const unblock = async (id: string, name: string) => {
    await api.del(`/blocks/${id}`);
    setBlocks((prev) => prev.filter((b) => b.id !== id));
    push({ title: `${name} unblocked`, tone: 'success' });
  };

  const isCustomer = me?.user.role === 'customer';

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title={isCustomer ? 'Favourite riders' : 'Saved connections'}
        description={
          isCustomer
            ? 'Riders you have saved. Saved riders stay visible in your list even when their profile details are limited.'
            : 'Customers you have saved for quick access. Riders who only accept messages from saved customers can be reached this way.'
        }
        action={<Button variant="outline" size="sm" icon="map" onClick={() => navigate(isCustomer ? '/app/customer' : '/app/rider')}>{isCustomer ? 'Back to map' : 'Dashboard'}</Button>}
      />

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {[0, 1].map((i) => <div key={i} className="skeleton h-24 rounded-2xl" />)}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon="heart"
          title={isCustomer ? 'No favourites saved yet' : 'Nothing saved yet'}
          description={
            isCustomer
              ? 'Tap the heart on a rider card or profile to keep them close for next time.'
              : 'Open a conversation and save the customer from their profile to find them again quickly.'
          }
          action={isCustomer ? <Link to="/app/customer" className="btn btn-primary btn-sm">Find riders</Link> : undefined}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {items.map((item) => (
            <Card key={item.id} className="p-4">
              <div className="flex items-start gap-3">
                <Avatar src={item.avatarUrl} name={item.fullName} size={44} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-sm font-semibold" style={{ color: 'var(--ink)' }}>{item.fullName}</p>
                    {item.online ? <Badge tone="ok">Online</Badge> : <Badge tone="neutral">Offline</Badge>}
                  </div>
                  <p className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--ink-3)' }}>
                    {item.bikeMake ? `${item.bikeMake} ${item.bikeModel ?? ''} · ${categoryLabel(item.category || '')}` : item.city || 'Customer'}
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <Link to={`/${item.bikeMake ? 'r' : 'u'}/${item.id}`} className="btn btn-outline btn-sm">Profile</Link>
                    <button onClick={() => remove(item.id, item.fullName)} className="btn btn-ghost btn-sm" aria-label={`Remove ${item.fullName} from favourites`}>
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <section className="mt-8">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--ink)' }}>
          <Icon name="ban" size={15} /> Blocked users
        </h2>
        <p className="mb-3 text-xs" style={{ color: 'var(--ink-3)' }}>
          Blocked people disappear from your map, inbox and requests. They are never told.
        </p>
        {blocks.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-6 text-center text-xs" style={{ borderColor: 'var(--border-strong)', color: 'var(--ink-3)' }}>
            You haven't blocked anyone.
          </p>
        ) : (
          <ul className="space-y-2">
            {blocks.map((b) => (
              <li key={b.id} className="flex items-center gap-3 rounded-xl border p-3" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
                <Avatar src={b.avatarUrl} name={b.fullName} size={32} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium" style={{ color: 'var(--ink)' }}>{b.fullName}</p>
                  <p className="text-[11px] capitalize" style={{ color: 'var(--ink-3)' }}>{b.role}</p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => unblock(b.id, b.fullName)}>Unblock</Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
