import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader, useDocumentTitle } from '../components/AppShell';
import MapView from '../components/MapView';
import { Icon } from '../components/icons';
import { Avatar, Badge, Button, Card, Modal, SectionTitle, Toggle, relativeTime } from '../components/ui';
import { VerificationBadges } from '../components/VerificationBadges';
import { api, ApiError, type ConversationSummary, type Me, type Presence } from '../lib/api';
import { useAuth, useRealtime, useToast } from '../lib/store';
import { useGeolocation, metersLabel } from '../lib/geo';
import { CategoryIcon } from '../components/people';

const VISIBILITY_COPY: Record<string, string> = {
  precise: 'Your exact position is shown to signed-in customers (rounded to ~10 m).',
  approximate: 'Your marker is rounded to ~400 m. Customers see an approximate distance.',
  hidden: 'You appear in search results without any map marker or coordinates.',
};

const CONTACT_COPY: Record<string, string> = {
  everyone: 'Anyone signed in can start a conversation with you.',
  nearby_only: 'Only customers within your operating radius can start a conversation.',
  favourites: 'Only customers you have saved as a connection can start a conversation.',
  nobody: 'Nobody new can start a conversation. Existing chats continue.',
};

export default function RiderDashboard() {
  useDocumentTitle('Rider dashboard');
  const { me, refresh } = useAuth();
  const { push } = useToast();
  const { on } = useRealtime();
  const navigate = useNavigate();
  const geo = useGeolocation({ watch: true });

  const [presence, setPresence] = useState<Presence>(me?.presence ?? { status: 'offline' });
  const [busy, setBusy] = useState(false);
  const [showLocationHelp, setShowLocationHelp] = useState(false);
  const [pendingOnline, setPendingOnline] = useState(false);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const heartbeat = useRef<number | null>(null);

  const rider = me?.riderProfile;
  const prefs = me?.preferences;
  const online = presence.status === 'online';

  useEffect(() => {
    if (me?.presence) setPresence(me.presence);
  }, [me?.presence?.status, me?.presence?.updatedAt]);

  const loadConversations = useCallback(async () => {
    try {
      const res = await api.get<{ conversations: ConversationSummary[] }>('/conversations');
      setConversations(res.conversations);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    loadConversations();
    const off = on('message:new', () => loadConversations());
    return off;
  }, [loadConversations, on]);

  const sendPresence = useCallback(
    async (status: 'online' | 'paused' | 'offline', source?: 'gps' | 'demo') => {
      const useSource = source ?? geo.source ?? 'gps';
      const pos = geo.position;
      if (status === 'online' && !pos) {
        // No fix yet: ask for one, then continue automatically once it arrives.
        setPendingOnline(true);
        setShowLocationHelp(true);
        return;
      }
      setBusy(true);
      try {
        const res = await api.post<{ presence: Presence }>('/presence', {
          status,
          lat: status === 'online' ? pos?.lat : undefined,
          lng: status === 'online' ? pos?.lng : undefined,
          accuracyM: status === 'online' ? pos?.accuracy : undefined,
          source: useSource,
        });
        setPresence(res.presence);
        if (status === 'online') {
          push({
            title: 'You are online',
            description:
              useSource === 'demo'
                ? 'Visible with a demo position — clearly labelled as demo for customers.'
                : 'Nearby customers can now discover you.',
            tone: 'success',
          });
        } else if (status === 'paused') {
          push({ title: 'Paused', description: 'You are hidden from discovery and your coordinates were cleared.', tone: 'info' });
        } else {
          push({ title: 'Offline', description: 'Location sharing stopped and your coordinates were wiped.', tone: 'info' });
        }
        refresh();
      } catch (err) {
        push({
          title: 'Could not update availability',
          description: err instanceof ApiError ? err.message : 'Try again in a moment.',
          tone: 'error',
        });
      } finally {
        setBusy(false);
      }
    },
    [geo.position, geo.source, push, refresh],
  );

  /* once a position arrives while we were trying to go online, continue */
  useEffect(() => {
    if (!pendingOnline || !geo.position) return;
    setPendingOnline(false);
    setShowLocationHelp(false);
    void sendPresence('online');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingOnline, geo.position?.lat, geo.position?.lng]);

  /* heartbeat while online */
  useEffect(() => {
    if (!online) return;
    const tick = () => {
      if (!geo.position) return;
      api
        .post<{ presence: Presence }>('/presence', {
          status: 'online',
          lat: geo.position.lat,
          lng: geo.position.lng,
          accuracyM: geo.position.accuracy,
          source: geo.source ?? 'gps',
        })
        .then((res) => setPresence(res.presence))
        .catch(() => undefined);
    };
    heartbeat.current = window.setInterval(tick, 30_000);
    return () => {
      if (heartbeat.current) window.clearInterval(heartbeat.current);
    };
  }, [online, geo.position?.lat, geo.position?.lng, geo.source]);

  if (!me || me.user.role !== 'rider') return null;

  const myPoint = presence.lat && presence.lng ? { lat: presence.lat, lng: presence.lng } : geo.position;

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title={`Good to see you, ${me.user.fullName.split(' ')[0]}`}
        description="You decide when you are discoverable. Nothing here is a booking — customers can only find you and start a conversation."
        action={
          <Button variant="outline" size="sm" icon="user" onClick={() => navigate('/app/settings')}>
            Edit profile
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        {/* availability */}
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4" style={{ borderColor: 'var(--border)' }}>
              <div className="flex items-center gap-3">
                <span
                  className="grid h-10 w-10 place-items-center rounded-xl"
                  style={{
                    background: online ? 'var(--brand)' : presence.status === 'paused' ? 'color-mix(in srgb, var(--warn) 20%, transparent)' : 'var(--surface-3)',
                    color: online ? 'var(--brand-ink)' : 'var(--ink)',
                  }}
                >
                  <Icon name={online ? 'activity' : presence.status === 'paused' ? 'pause' : 'power'} size={18} />
                </span>
                <div>
                  <p className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
                    {online ? 'Online — discoverable' : presence.status === 'paused' ? 'Paused — hidden' : 'Offline'}
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
                    {online
                      ? `Updated ${relativeTime(presence.updatedAt)} · heartbeat every 30 s`
                      : presence.status === 'paused'
                        ? 'Your coordinates are cleared while paused.'
                        : 'Location sharing is fully stopped.'}
                  </p>
                </div>
              </div>
              {online && presence.source === 'demo' && <Badge tone="warn">Demo position</Badge>}
              {online && presence.lat && <Badge tone="ok">{metersLabel(presence.accuracyM)}</Badge>}
            </div>

            <div className="grid grid-cols-3 gap-2 p-3">
              <Button variant={online ? 'primary' : 'ghost'} loading={busy && !online} onClick={() => sendPresence('online')} icon="activity">
                {online ? 'Online' : 'Go online'}
              </Button>
              <Button variant={presence.status === 'paused' ? 'dark' : 'ghost'} loading={busy} onClick={() => sendPresence('paused')} icon="pause">
                Pause
              </Button>
              <Button variant={presence.status === 'offline' ? 'dark' : 'ghost'} loading={busy} onClick={() => sendPresence('offline')} icon="power">
                Offline
              </Button>
            </div>
          </Card>

          {prefs && (
            <div className="grid grid-cols-2 gap-3">
              <div className="card p-3.5">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}>
                  <Icon name="eyeOff" size={12} /> Location visibility
                </p>
                <p className="mt-1 text-[13px] font-semibold capitalize" style={{ color: 'var(--ink)' }}>
                  {prefs.locationVisibility}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed" style={{ color: 'var(--ink-3)' }}>
                  {VISIBILITY_COPY[prefs.locationVisibility]}
                </p>
              </div>
              <div className="card p-3.5">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--ink-3)' }}>
                  <Icon name="chat" size={12} /> Who can contact you
                </p>
                <p className="mt-1 text-[13px] font-semibold capitalize" style={{ color: 'var(--ink)' }}>
                  {prefs.whoCanContact.replace('_', ' ')}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed" style={{ color: 'var(--ink-3)' }}>
                  {CONTACT_COPY[prefs.whoCanContact]}
                </p>
              </div>
            </div>
          )}

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: 'var(--border)' }}>
              <p className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>
                <Icon name="map" size={14} /> Where customers would see you
              </p>
              <span className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
                {online ? `${prefs?.operatingRadiusKm ?? 5} km area` : 'not sharing'}
              </span>
            </div>
            <MapView
              center={myPoint ?? { lat: 18.5204, lng: 73.8567 }}
              me={myPoint ?? null}
              zoom={13}
              radiusKm={online ? prefs?.operatingRadiusKm ?? 5 : undefined}
              className="h-[240px] w-full sm:h-[280px]"
              ariaLabel="Your sharing position"
            />
          </Card>
        </div>

        {/* right column */}
        <div className="space-y-4">
          <Card className="p-4">
            <div className="flex items-start gap-3">
              <Avatar src={me.user.avatarUrl} name={me.user.fullName} size={48} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold" style={{ color: 'var(--ink)' }}>{me.user.fullName}</p>
                <p className="mt-0.5 flex items-center gap-1.5 text-[12px]" style={{ color: 'var(--ink-2)' }}>
                  {rider && <CategoryIcon category={rider.vehicleCategory} size={13} />}
                  {rider ? `${rider.bikeMake} ${rider.bikeModel}` : 'No vehicle yet'}
                </p>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--ink-3)' }}>
                  {rider?.operatingArea || me.user.city || 'Location not set'}
                </p>
              </div>
              <Link to="/app/settings" className="btn btn-ghost btn-sm">Edit</Link>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {rider && <Badge tone="neutral">{rider.vehicleCategory.replace(/_/g, ' ')}</Badge>}
              {rider?.helmetAvailable && <Badge tone="brand">Spare helmet</Badge>}
              {rider?.yearsExperience ? <Badge tone="neutral">{rider.yearsExperience} yrs</Badge> : null}
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: 'var(--border)' }}>
              <p className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>
                <Icon name="chat" size={14} /> Conversations
              </p>
              <Link to="/app/chat" className="text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>Open inbox →</Link>
            </div>
            {conversations.length === 0 ? (
              <p className="px-4 py-6 text-center text-[12px]" style={{ color: 'var(--ink-3)' }}>
                No conversations yet. When a customer messages you it will appear here.
              </p>
            ) : (
              <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {conversations.slice(0, 4).map((c) => (
                  <li key={c.id}>
                    <Link to={`/app/chat/${c.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:opacity-80">
                      <Avatar src={c.peer.avatarUrl} name={c.peer.fullName} size={34} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-[13px] font-medium" style={{ color: 'var(--ink)' }}>{c.peer.fullName}</p>
                          {c.unreadCount > 0 && <Badge tone="brand">{c.unreadCount}</Badge>}
                        </div>
                        <p className="truncate text-[11px]" style={{ color: 'var(--ink-3)' }}>
                          {c.lastMessage ? `${c.lastMessage.mine ? 'You: ' : ''}${c.lastMessage.body}` : 'New conversation'}
                        </p>
                      </div>
                      <span className="shrink-0 text-[10px]" style={{ color: 'var(--ink-3)' }}>{relativeTime(c.lastMessage?.createdAt)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="p-4">
            <div className="flex items-center justify-between">
              <p className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>
                <Icon name="shield" size={14} /> Safety &amp; verification
              </p>
              <Link to="/app/safety" className="text-[11px] font-medium" style={{ color: 'var(--ink-3)' }}>Safety centre →</Link>
            </div>
            <div className="mt-2 space-y-2">
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--ink-2)' }}>
                <span>Level {me.verification?.level ?? 1} verification</span>
                <Link to="/app/verify" className="font-medium underline" style={{ color: 'var(--ink-2)' }}>
                  {me.verification?.identity.verified ? 'ID reviewed' : 'Complete it'}
                </Link>
              </div>
              <VerificationBadges
                badges={{
                  contactVerified: me.verification?.email.verified || me.verification?.phone.verified || false,
                  identityVerified: me.verification?.identity.verified || false,
                  womenConnectEligible: me.verification?.womenConnect.eligible || false,
                  level: me.verification?.level ?? 1,
                }}
              />
              <div className="divider" />
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[12px] font-medium" style={{ color: 'var(--ink)' }}>Appear in WomenConnect</p>
                  <p className="text-[10px] leading-relaxed" style={{ color: 'var(--ink-3)' }}>
                    {me.verification?.womenConnect.eligible
                      ? 'Optional. Your availability is still yours to control.'
                      : 'Needs private eligibility review first.'}
                  </p>
                </div>
                <Toggle
                  checked={!!me.preferences?.womenConnectVisible}
                  onChange={async (v) => {
                    try {
                      await api.patch('/preferences', { womenConnectVisible: v });
                      await refresh();
                      push({ title: v ? 'Visible in WomenConnect' : 'Hidden from WomenConnect', tone: 'success' });
                    } catch (err) {
                      push({ title: 'Could not change', description: err instanceof ApiError ? err.message : 'Try again.', tone: 'error' });
                    }
                  }}
                  label=""
                />
              </div>
              <div className="divider" />
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--ink-2)' }}>
                <span>Trusted contacts</span>
                <Link to="/app/safety?tab=contacts" className="font-medium underline" style={{ color: 'var(--ink-2)' }}>
                  {me.safety?.contacts ?? 0} configured
                </Link>
              </div>
            </div>
          </Card>

          <Card className="p-4">
            <p className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>
              <Icon name="shield" size={14} /> Your responsibilities
            </p>
            <ul className="mt-2 space-y-1.5 text-[11px] leading-relaxed" style={{ color: 'var(--ink-3)' }}>
              <li>• Two-wheelers only. Carrying more than one pillion is unsafe and may be illegal.</li>
              <li>• Helmet, licence and insurance must always be in order.</li>
              <li>• Any arrangement about money is strictly between you and the other person.</li>
              <li>• OpenRide never assigns you a trip and you may refuse any conversation.</li>
            </ul>
            <Link to="/legal/safety" className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium" style={{ color: 'var(--ink-2)' }}>
              Read the safety model <Icon name="chevronRight" size={11} />
            </Link>
          </Card>
        </div>
      </div>

      <Modal
        open={showLocationHelp}
        onClose={() => setShowLocationHelp(false)}
        title="Where should we place you?"
        description="OpenRide only ever shows a position your device reports, or a demo position that is explicitly labelled. Choose one to go online."
      >
        <div className="space-y-2">
          <Button full variant="primary" icon="locate" onClick={() => { geo.request(); setShowLocationHelp(false); }}>
            Use my device location
          </Button>
          <Button
            full
            variant="ghost"
            icon="spark"
            onClick={() => {
              geo.useDemo();
              setShowLocationHelp(false);
              push({ title: 'Demo location set', description: 'Your marker will be labelled “Demo” for customers.', tone: 'info' });
            }}
          >
            Use a demo location
          </Button>
          {geo.error && <p className="text-xs" style={{ color: 'var(--danger)' }}>{geo.error}</p>}
          <p className="pt-1 text-[11px] leading-relaxed" style={{ color: 'var(--ink-3)' }}>
            You can change your visibility at any time under Preferences → Location.
          </p>
        </div>
      </Modal>

      {geo.status === 'denied' && online === false && (
        <div className="mt-4 rounded-xl border px-4 py-3 text-xs" style={{ borderColor: 'color-mix(in srgb, var(--warn) 40%, transparent)', background: 'color-mix(in srgb, var(--warn) 8%, transparent)', color: 'var(--ink-2)' }}>
          <strong style={{ color: 'var(--ink)' }}>Location permission blocked.</strong> {geo.error} You can still explore with a demo position.
        </div>
      )}
    </div>
  );
}
