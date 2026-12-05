import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import MapView, { type MapRider } from '../components/MapView';
import { Icon } from '../components/icons';
import { Avatar, Badge, Button, Card, EmptyState, Modal, Spinner, Textarea, categoryLabel, relativeTime, useDebounced } from '../components/ui';
import { api, ApiError, type DiscoveryResult, type NearbyRider, type Preferences } from '../lib/api';
import { useAuth, useRealtime, useToast } from '../lib/store';
import { saveStoredOrigin, useGeolocation } from '../lib/geo';
import { CategoryIcon, RiderCard } from '../components/people';
import { useDocumentTitle } from '../components/AppShell';

export default function CustomerDashboard() {
  useDocumentTitle('Live map');
  const { me, refresh } = useAuth();
  const { push } = useToast();
  const { on, connected } = useRealtime();
  const navigate = useNavigate();
  const geo = useGeolocation({ autoRequest: true });

  const prefs: Preferences | null = me?.preferences ?? null;
  const [radiusKm, setRadiusKm] = useState(prefs?.maxDistanceKm ?? 5);
  const [category, setCategory] = useState<'all' | 'motorcycle' | 'scooter'>((prefs?.preferredCategory as any) ?? 'all');
  const [onlineOnly, setOnlineOnly] = useState(prefs?.onlineOnly ?? true);
  const [womenConnect, setWomenConnect] = useState(prefs?.womenConnectEnabled ?? false);
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounced(query, 350);

  const [data, setData] = useState<DiscoveryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messageTarget, setMessageTarget] = useState<NearbyRider | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  const point = geo.position;
  const requestSeq = useRef(0);

  useEffect(() => {
    if (me?.preferences) {
      setRadiusKm(me.preferences.maxDistanceKm);
      setCategory(me.preferences.preferredCategory as any);
      setOnlineOnly(me.preferences.onlineOnly);
      setWomenConnect(me.preferences.womenConnectEnabled);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.preferences?.maxDistanceKm, me?.preferences?.preferredCategory, me?.preferences?.onlineOnly, me?.preferences?.womenConnectEnabled]);

  const load = useCallback(async () => {
    if (!point) return;
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({
        lat: String(point.lat),
        lng: String(point.lng),
        radiusKm: String(radiusKm),
        category,
        onlineOnly: String(onlineOnly),
      });
      if (womenConnect) params.set('womenConnect', 'true');
      if (debouncedQuery.trim()) params.set('q', debouncedQuery.trim());
      const res = await api.get<DiscoveryResult>(`/discovery?${params.toString()}`);
      if (seq !== requestSeq.current) return;
      setData(res);
      setError(null);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(err instanceof ApiError ? err.message : 'Could not load nearby riders.');
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [point?.lat, point?.lng, radiusKm, category, onlineOnly, womenConnect, debouncedQuery]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (point) saveStoredOrigin(point);
  }, [point?.lat, point?.lng]);

  /* realtime refresh */
  useEffect(() => {
    let timer: number | undefined;
    const off = on('discovery:dirty', () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => load(), 1200);
    });
    return () => {
      if (timer) window.clearTimeout(timer);
      off();
    };
  }, [on, load]);

  /* safety-net polling */
  useEffect(() => {
    const id = window.setInterval(() => load(), 25_000);
    return () => window.clearInterval(id);
  }, [load]);

  const riders = data?.riders ?? [];
  const selected = useMemo(() => riders.find((r) => r.id === selectedId) ?? null, [riders, selectedId]);

  const markers: MapRider[] = useMemo(
    () =>
      riders
        .filter((r) => r.position)
        .map((r) => ({
          id: r.id,
          name: r.fullName,
          avatarUrl: r.avatarUrl,
          lat: r.position!.lat,
          lng: r.position!.lng,
          approximate: r.approximate,
          demo: r.demo,
          selected: r.id === selectedId,
        })),
    [riders, selectedId],
  );

  const toggleFavourite = async (rider: NearbyRider) => {
    try {
      if (rider.favourite) {
        await api.del(`/favourites/${rider.id}`);
      } else {
        await api.post(`/favourites/${rider.id}`);
      }
      setData((d) =>
        d ? { ...d, riders: d.riders.map((r) => (r.id === rider.id ? { ...r, favourite: !r.favourite } : r)) } : d,
      );
      push({ title: rider.favourite ? 'Removed from favourites' : `${rider.fullName} saved`, tone: 'success' });
    } catch {
      push({ title: 'Could not update favourites', tone: 'error' });
    }
  };

  const sendMessage = async () => {
    if (!messageTarget) return;
    setSending(true);
    try {
      const res = await api.post<{ conversationId: string }>('/conversations', {
        peerId: messageTarget.id,
        message: draft.trim() || undefined,
        origin: point ? { lat: point.lat, lng: point.lng } : undefined,
      });
      setMessageTarget(null);
      setDraft('');
      navigate(`/app/chat/${res.conversationId}`);
    } catch (err) {
      push({
        title: 'Message not sent',
        description: err instanceof ApiError ? err.message : 'Try again in a moment.',
        tone: 'error',
      });
    } finally {
      setSending(false);
    }
  };

  /* ------------- no location yet: explicit, honest fallback ------------ */
  if (!point) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <Card className="p-6 text-center">
          <span className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl" style={{ background: 'var(--brand)', color: 'var(--brand-ink)' }}>
            <Icon name="locate" size={22} />
          </span>
          <h1 className="text-xl font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>Where are you looking from?</h1>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed" style={{ color: 'var(--ink-2)' }}>
            To show riders near you we need a position. It is used for this search only — OpenRide does not store your
            location and never shows it to riders.
          </p>
          <div className="mt-5 space-y-2">
            <Button full variant="primary" icon="locate" loading={geo.status === 'requesting'} onClick={geo.request}>
              {geo.status === 'requesting' ? 'Waiting for GPS…' : 'Allow location access'}
            </Button>
            <Button full variant="ghost" icon="spark" onClick={() => geo.useDemo(1200)}>
              Explore with a demo location
            </Button>
          </div>
          {geo.error && (
            <p className="mt-3 rounded-lg px-3 py-2 text-xs" style={{ background: 'color-mix(in srgb, var(--warn) 10%, transparent)', color: 'var(--ink-2)' }}>
              {geo.error}
            </p>
          )}
        </Card>
      </div>
    );
  }

  const activeFilters = (category !== 'all' ? 1 : 0) + (onlineOnly ? 1 : 0) + (query ? 1 : 0) + (womenConnect ? 1 : 0);

  return (
    <div className="mx-auto max-w-[1400px]">
      {/* toolbar */}
      <div className="mb-3 space-y-2">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1 lg:max-w-xs">
            <Icon name="search" size={15} className="absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, bike or area"
              aria-label="Search riders"
              className="input pl-9"
            />
          </div>
          <Button variant="ghost" size="sm" icon="filter" onClick={() => setShowFilters(true)}>
            Filters{activeFilters ? ` · ${activeFilters}` : ''}
          </Button>
          <Button variant="ghost" size="sm" icon="refresh" onClick={load} loading={loading} aria-label="Refresh nearby riders">
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        </div>
        <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5">
          <button onClick={() => setCategory('all')} className={`chip shrink-0 ${category === 'all' ? 'chip-active' : ''}`}>All riders</button>
          <button onClick={() => setCategory('motorcycle')} className={`chip shrink-0 ${category === 'motorcycle' ? 'chip-active' : ''}`}>
            <Icon name="bike" size={13} /> Motorcycles
          </button>
          <button onClick={() => setCategory('scooter')} className={`chip shrink-0 ${category === 'scooter' ? 'chip-active' : ''}`}>
            <Icon name="scooter" size={13} /> Scooters
          </button>
          <button
            onClick={() => setOnlineOnly((v) => !v)}
            aria-pressed={onlineOnly}
            className="chip shrink-0"
            style={
              onlineOnly
                ? { borderColor: 'var(--brand-strong)', color: 'var(--ink)', background: 'color-mix(in srgb, var(--brand) 14%, var(--surface))' }
                : undefined
            }
          >
            <Icon name={onlineOnly ? 'check' : 'clock'} size={12} /> Online only
          </button>
          <button
            onClick={() => {
              const next = !womenConnect;
              setWomenConnect(next);
              api.patch('/preferences', { womenConnectEnabled: next }).catch(() => undefined);
            }}
            aria-pressed={womenConnect}
            className="chip shrink-0"
            title="Only riders who chose WomenConnect and passed eligibility review"
            style={
              womenConnect
                ? { borderColor: 'var(--brand-strong)', color: 'var(--ink)', background: 'color-mix(in srgb, var(--brand) 14%, var(--surface))' }
                : undefined
            }
          >
            <Icon name="users" size={12} /> WomenConnect
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,380px)_1fr]">
        {/* list panel */}
        <div className="order-2 lg:order-1">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
              {data ? `${data.counts.onMap} rider${data.counts.onMap === 1 ? '' : 's'} on the map` : 'Searching…'}
              <span className="ml-2 text-[11px] font-normal" style={{ color: 'var(--ink-3)' }}>
                within {radiusKm} km
              </span>
            </p>
            <span className="flex items-center gap-1.5 text-[10px]" style={{ color: 'var(--ink-3)' }}>
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: connected ? 'var(--ok)' : 'var(--warn)' }} />
              {connected ? 'live' : 'polling'}
            </span>
          </div>

          {error && (
            <div className="mb-3 rounded-xl border px-3 py-2 text-xs" style={{ borderColor: 'color-mix(in srgb, var(--danger) 35%, transparent)', color: 'var(--danger)' }}>
              {error}
            </div>
          )}

          {loading && !data && (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="skeleton h-[86px] rounded-xl" />
              ))}
            </div>
          )}

          {data && riders.length === 0 && womenConnect && (
            <EmptyState
              icon="users"
              title="No WomenConnect riders available here"
              description="Nobody who chose WomenConnect is online within your radius right now. We will not substitute other riders — widen the radius, or switch WomenConnect off to see everyone."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setRadiusKm(Math.min(25, radiusKm + 5))}>Widen the radius</Button>
                  <Button size="sm" variant="outline" onClick={() => { setWomenConnect(false); api.patch('/preferences', { womenConnectEnabled: false }).catch(() => undefined); }}>
                    Show all riders
                  </Button>
                </div>
              }
            />
          )}

          {data && riders.length === 0 && !womenConnect && (
            <EmptyState
              icon="compass"
              title="No riders in this area right now"
              description="Riders choose when to be visible. Try widening the radius, turning off the online-only filter, or check back in a few minutes."
              action={<Button size="sm" variant="ghost" onClick={() => { setOnlineOnly(false); setRadiusKm(Math.min(25, radiusKm + 5)); }}>Widen the search</Button>}
            />
          )}

          <div className="space-y-2">
            {riders.map((r) => (
              <RiderCard
                key={r.id}
                rider={r}
                selected={r.id === selectedId}
                onSelect={() => setSelectedId(r.id === selectedId ? null : r.id)}
                onMessage={() => setMessageTarget(r)}
                onToggleFavourite={() => toggleFavourite(r)}
              />
            ))}
          </div>

          {data && riders.length > 0 && (
            <p className="mt-3 flex items-center gap-1.5 text-[10px] leading-relaxed" style={{ color: 'var(--ink-3)' }}>
              <Icon name="clock" size={11} /> Updated {relativeTime(data.generatedAt)} · positions vanish automatically
              when a rider pauses or stops sharing.
            </p>
          )}
        </div>

        {/* map */}
        <div className="order-1 lg:order-2">
          <Card className="relative overflow-hidden p-0">
            <MapView
              center={point}
              me={point}
              riders={markers}
              radiusKm={radiusKm}
              zoom={14}
              showLayerToggle
              className="h-[44vh] min-h-[300px] w-full lg:h-[calc(100vh-190px)] lg:min-h-[520px]"
              onSelectRider={(id) => setSelectedId(id ?? null)}
              ariaLabel={`Map of ${markers.length} nearby riders`}
            />

            {/* selected rider preview */}
            {selected && (
              <div className="absolute inset-x-3 bottom-3 z-[500] animate-fadeUp">
                <div className="rounded-2xl border p-3 shadow-float" style={{ borderColor: 'var(--border)', background: 'color-mix(in srgb, var(--surface) 96%, transparent)', backdropFilter: 'blur(10px)' }}>
                  <div className="flex items-start gap-3">
                    <Avatar src={selected.avatarUrl} name={selected.fullName} size={44} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-semibold" style={{ color: 'var(--ink)' }}>{selected.fullName}</p>
                        {selected.demo && <Badge tone="warn">Demo</Badge>}
                        {selected.approximate && <Badge tone="info">Approx. location</Badge>}
                        {selected.favourite && <Badge tone="brand">Saved</Badge>}
                      </div>
                      <p className="mt-0.5 flex items-center gap-1 truncate text-xs" style={{ color: 'var(--ink-2)' }}>
                        <CategoryIcon category={selected.category} size={12} />
                        {selected.bikeMake} {selected.bikeModel ?? ''} · {selected.distanceLabel}
                      </p>
                      {selected.bio && (
                        <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed" style={{ color: 'var(--ink-3)' }}>{selected.bio}</p>
                      )}
                    </div>
                    <button onClick={() => setSelectedId(null)} aria-label="Close preview" className="p-1" style={{ color: 'var(--ink-3)' }}>
                      <Icon name="close" size={15} />
                    </button>
                  </div>
                  <div className="mt-2.5 flex items-center gap-2">
                    <Button size="sm" icon="chat" onClick={() => setMessageTarget(selected)} disabled={!selected.canMessage}>
                      Message
                    </Button>
                    <Link to={`/r/${selected.id}`} className="btn btn-outline btn-sm">View profile</Link>
                    <button
                      onClick={() => toggleFavourite(selected)}
                      className="btn btn-ghost btn-sm"
                      aria-label={selected.favourite ? 'Remove favourite' : 'Save favourite'}
                    >
                      <Icon name="heart" size={13} fill={selected.favourite ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {geo.source === 'demo' && (
              <div className="absolute left-3 top-3 z-[500] flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10px] font-medium" style={{ borderColor: 'var(--border)', background: 'color-mix(in srgb, var(--surface) 92%, transparent)', color: 'var(--ink-2)' }}>
                <Icon name="spark" size={11} /> Demo location — your real GPS is not being used
              </div>
            )}
          </Card>

          <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px]" style={{ color: 'var(--ink-3)' }}>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: 'var(--accent)' }} /> You
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full border-2" style={{ borderColor: 'var(--brand)' }} /> Rider online
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full border-2" style={{ borderColor: 'var(--brand)', background: 'repeating-linear-gradient(45deg, rgba(0,0,0,.25) 0 2px, transparent 2px 4px)' }} /> Approximate position
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full border border-dashed" style={{ borderColor: 'var(--brand-strong)' }} /> Your {radiusKm} km radius
            </span>

          </div>
        </div>
      </div>

      {/* filters modal */}
      <Modal open={showFilters} onClose={() => setShowFilters(false)} title="Search filters" description="These override your saved defaults for this session.">
        <div className="space-y-4">
          <div>
            <div className="mb-1 flex items-baseline justify-between">
              <span className="label mb-0">Search radius</span>
              <span className="text-sm font-semibold tabular-nums" style={{ color: 'var(--ink)' }}>{radiusKm} km</span>
            </div>
            <input
              type="range" min={0.5} max={25} step={0.5} value={radiusKm}
              onChange={(e) => setRadiusKm(Number(e.target.value))}
              aria-label="Search radius in kilometres"
              className="w-full" style={{ accentColor: 'var(--brand)' }}
            />
            <p className="hint">Riders farther than this are hidden even if they are online.</p>
          </div>
          <div>
            <span className="label">Vehicle category</span>
            <div className="flex gap-1.5">
              {(['all', 'motorcycle', 'scooter'] as const).map((c) => (
                <button key={c} onClick={() => setCategory(c)} className={`chip ${category === c ? 'chip-active' : ''}`}>
                  {c === 'all' ? 'All' : categoryLabel(c) + 's'}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center justify-between gap-3 rounded-xl border p-3" style={{ borderColor: 'var(--border)' }}>
            <span>
              <span className="block text-sm font-medium" style={{ color: 'var(--ink)' }}>Only show riders online now</span>
              <span className="block text-xs" style={{ color: 'var(--ink-3)' }}>Offline riders keep their profile but are not discoverable.</span>
            </span>
            <input type="checkbox" checked={onlineOnly} onChange={(e) => setOnlineOnly(e.target.checked)} className="h-5 w-5" style={{ accentColor: 'var(--brand)' }} />
          </label>
          <div className="flex items-center justify-between gap-2 pt-1">
            <Link to="/app/settings" className="text-xs font-medium" style={{ color: 'var(--ink-3)' }}>Save as default →</Link>
            <Button size="sm" onClick={() => setShowFilters(false)}>Done</Button>
          </div>
        </div>
      </Modal>

      {/* message modal */}
      <Modal
        open={!!messageTarget}
        onClose={() => setMessageTarget(null)}
        title={messageTarget ? `Message ${messageTarget.fullName}` : 'Message'}
        description="Introduce yourself and share what you need. What you agree — route, timing, any contribution — is entirely between you."
        footer={
          <>
            <Button variant="ghost" onClick={() => setMessageTarget(null)}>Cancel</Button>
            <Button loading={sending} onClick={sendMessage} icon="send">Send</Button>
          </>
        }
      >
        <Textarea
          rows={4}
          maxLength={1000}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Hi! Are you free around Deccan in the next hour?"
        />
        <p className="hint">Messages are stored so both of you keep the conversation history. Never share OTPs or payment PINs.</p>
      </Modal>

      {loading && data && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-[900] -translate-x-1/2 rounded-full border px-3 py-1.5 text-[11px] shadow-card" style={{ borderColor: 'var(--border)', background: 'var(--surface)', color: 'var(--ink-2)' }}>
          <Spinner size={11} className="mr-1 inline" /> updating
        </div>
      )}
    </div>
  );
}
