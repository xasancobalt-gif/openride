import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon, Logo } from '../components/icons';
import { Badge, Button } from '../components/ui';
import { useAuth, useTheme } from '../lib/store';

/* ------------------------------------------------------------------ */
/* Decorative map art (real OSM geometry, clearly labelled as artwork) */
/* ------------------------------------------------------------------ */

type Art = { roads: { c: number; pts: [number, number][] }[] } | null;

function useMapArt() {
  const [art, setArt] = useState<Art>(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/basemap.json')
      .then((r) => r.json())
      .then((data: any) => {
        if (cancelled) return;
        const scale = data.scale as number;
        const roads: { c: number; pts: [number, number][] }[] = [];
        for (const w of data.roads) {
          if (w.c > 4) continue;
          let x = 0;
          let y = 0;
          const pts: [number, number][] = [];
          for (let i = 0; i < w.q.length; i += 2) {
            x += w.q[i];
            y += w.q[i + 1];
            pts.push([y / scale, x / scale]);
          }
          roads.push({ c: w.c, pts });
        }
        setArt({ roads });
      })
      .catch(() => setArt({ roads: [] }));
    return () => {
      cancelled = true;
    };
  }, []);
  return art;
}

function MapArt() {
  const art = useMapArt();
  const width = 620;
  const height = 460;
  const center = { lat: 18.5204, lng: 73.8567 };
  const spanLng = 0.045;

  const project = (lat: number, lng: number): [number, number] => {
    const s = Math.sin((center.lat * Math.PI) / 180);
    const worldX = (lng + 180) / 360;
    const worldY = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    const cz = Math.floor(((center.lng + 180) / 360) * width * (360 / spanLng) * 0.5);
    void cz;
    const px = ((lng - center.lng) / spanLng) * width + width / 2;
    const metersPerDegLat = 111320;
    const metersPerDegLng = metersPerDegLat * Math.cos((center.lat * Math.PI) / 180);
    const scale = width / (spanLng * metersPerDegLng);
    const py = height / 2 - (lat - center.lat) * metersPerDegLat * scale;
    void worldX;
    void worldY;
    return [px, py];
  };

  const colors = ['var(--map-motorway)', 'var(--map-motorway)', 'var(--map-major)', 'var(--map-major)', 'var(--map-minor)'];
  const widths = [2.4, 2.2, 1.8, 1.4, 1.1];

  return (
    <div className="relative overflow-hidden rounded-3xl border shadow-pop" style={{ borderColor: 'var(--border)', background: 'var(--map-land)' }}>
      <svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" role="img" aria-label="Illustration of a street network with nearby riders">
        <defs>
          <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M40 0H0V40" fill="none" stroke="var(--border)" strokeWidth="0.5" opacity="0.5" />
          </pattern>
        </defs>
        <rect width={width} height={height} fill="var(--map-land)" />
        <rect width={width} height={height} fill="url(#grid)" />
        {art?.roads.map((road, i) => (
          <polyline
            key={i}
            points={road.pts.map(([lat, lng]) => project(lat, lng).join(',')).join(' ')}
            fill="none"
            style={{ stroke: colors[Math.min(road.c, colors.length - 1)] }}
            strokeWidth={widths[Math.min(road.c, widths.length - 1)]}
            strokeLinecap="round"
          />
        ))}
        {[
          { x: 34, y: 30, n: 'A' },
          { x: 60, y: 46, n: 'S' },
          { x: 46, y: 66, n: 'R' },
        ].map((m, i) => (
          <g key={m.n} transform={`translate(${(m.x / 100) * width}, ${(m.y / 100) * height})`}>
            <circle r="20" fill="var(--brand)" opacity="0.18">
              <animate attributeName="r" values="12;26;12" dur="3.4s" begin={`${i * 0.5}s`} repeatCount="indefinite" />
              <animate attributeName="opacity" values="0.35;0;0.35" dur="3.4s" begin={`${i * 0.5}s`} repeatCount="indefinite" />
            </circle>
            <circle r="13" fill="var(--surface)" stroke="var(--brand)" strokeWidth="2.5" />
            <text textAnchor="middle" y="4.5" fontSize="11" fontWeight="700" fill="var(--ink)">
              {m.n}
            </text>
          </g>
        ))}
        <g transform={`translate(${width * 0.5}, ${height * 0.52})`}>
          <circle r="7" fill="var(--accent)" stroke="var(--surface)" strokeWidth="3" />
          <circle r="17" fill="none" stroke="var(--accent)" strokeWidth="1.5" opacity="0.35" strokeDasharray="3 4" />
        </g>
      </svg>

      <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold backdrop-blur" style={{ borderColor: 'var(--border)', background: 'color-mix(in srgb, var(--surface) 86%, transparent)', color: 'var(--ink-2)' }}>
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--ok)' }} /> Illustration · not live data
      </div>

      <div className="absolute bottom-3 left-3 right-3 flex items-center gap-3 rounded-2xl border p-3 shadow-float backdrop-blur" style={{ borderColor: 'var(--border)', background: 'color-mix(in srgb, var(--surface) 92%, transparent)' }}>
        <span className="grid h-10 w-10 place-items-center rounded-full text-sm font-bold" style={{ background: 'var(--brand)', color: 'var(--brand-ink)' }}>
          A
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>
            Arjun · Bajaj Pulsar 150
          </p>
          <p className="text-[11px]" style={{ color: 'var(--ink-3)' }}>
            700 m away · online now · spare helmet
          </p>
        </div>
        <span className="btn btn-primary btn-sm pointer-events-none">Message</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

export default function Landing() {
  const { me } = useAuth();
  const { resolved, toggle } = useTheme();
  const dashboard = useMemo(() => {
    if (!me) return '/login';
    if (me.user.role === 'rider') return '/app/rider';
    if (me.user.role === 'customer') return '/app/customer';
    return '/admin';
  }, [me]);

  return (
    <div className="min-h-full" style={{ background: 'var(--bg)' }}>
      {/* nav */}
      <header className="sticky top-0 z-50 border-b backdrop-blur-xl" style={{ borderColor: 'var(--border)', background: 'color-mix(in srgb, var(--bg) 82%, transparent)' }}>
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <Link to="/" aria-label="OpenRide home">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-6 text-sm md:flex" aria-label="Site">
            <a href="#how" className="transition-opacity hover:opacity-70" style={{ color: 'var(--ink-2)' }}>How it works</a>
            <a href="#modes" className="transition-opacity hover:opacity-70" style={{ color: 'var(--ink-2)' }}>Riders & customers</a>
            <a href="#safety" className="transition-opacity hover:opacity-70" style={{ color: 'var(--ink-2)' }}>Safety</a>
            <a href="#opensource" className="transition-opacity hover:opacity-70" style={{ color: 'var(--ink-2)' }}>Open source</a>
          </nav>
          <div className="flex items-center gap-2">
            <button onClick={toggle} aria-label="Toggle colour theme" className="grid h-9 w-9 place-items-center rounded-lg border" style={{ borderColor: 'var(--border)', color: 'var(--ink-2)' }}>
              <Icon name={resolved === 'dark' ? 'sun' : 'moon'} size={16} />
            </button>
            {me ? (
              <Link to={dashboard} className="btn btn-primary btn-sm">Open app</Link>
            ) : (
              <>
                <Link to="/login" className="btn btn-ghost btn-sm hidden sm:inline-flex">Sign in</Link>
                <Link to="/join" className="btn btn-primary btn-sm">Get started</Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* hero */}
      <section className="mx-auto max-w-6xl px-4 pb-16 pt-12 sm:px-6 sm:pt-16">
        <div className="grid items-center gap-10 lg:grid-cols-[1.05fr_1fr] lg:gap-14">
          <div>
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-semibold" style={{ borderColor: 'var(--border)', background: 'var(--surface)', color: 'var(--ink-2)' }}>
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--brand)' }} />
              Open source · two-wheelers only · no commission
            </div>
            <h1 className="text-[38px] font-semibold leading-[1.05] tracking-[-0.03em] sm:text-[56px]" style={{ color: 'var(--ink)' }}>
              Find a rider nearby.
              <br />
              <span style={{ color: 'var(--ink-3)' }}>Decide the rest together.</span>
            </h1>
            <p className="mt-5 max-w-xl text-[15px] leading-relaxed sm:text-base" style={{ color: 'var(--ink-2)' }}>
              OpenRide is a community map of two-wheeler riders who choose to be visible. See who is online around you,
              open their profile, start a conversation — and agree everything directly, between yourselves.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link to="/signup/customer" className="btn btn-primary px-5 py-3 text-[15px]">
                <Icon name="map" size={17} /> Find riders nearby
              </Link>
              <Link to="/signup/rider" className="btn btn-outline px-5 py-3 text-[15px]">
                <Icon name="bike" size={17} /> Ride with OpenRide
              </Link>
            </div>

            <p className="mt-4 text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>
              Free to use. No booking flow, no fare engine, no wallet, no commission — ever.
            </p>

            <dl className="mt-9 grid grid-cols-3 gap-4 border-t pt-6" style={{ borderColor: 'var(--border)' }}>
              {[
                { k: 'Commission', v: '0%' },
                { k: 'Fares set by platform', v: 'None' },
                { k: 'Bookings required', v: 'None' },
              ].map((s) => (
                <div key={s.k}>
                  <dt className="text-[10px] font-semibold uppercase tracking-[0.12em]" style={{ color: 'var(--ink-3)' }}>{s.k}</dt>
                  <dd className="mt-1 text-xl font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>{s.v}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="relative">
            <MapArt />
          </div>
        </div>
      </section>

      {/* modes */}
      <section id="modes" className="border-y" style={{ borderColor: 'var(--border)', background: 'var(--bg-elevated)' }}>
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="mb-10 max-w-2xl">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--ink-3)' }}>Two journeys, one platform</p>
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl" style={{ color: 'var(--ink)' }}>
              Separate accounts. Separate dashboards. Full control.
            </h2>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            {[
              {
                role: 'For riders',
                title: 'Go online when you want to',
                icon: 'bike',
                points: [
                  'Register your motorcycle, scooter or e-scooter',
                  'Choose precisely when you are discoverable',
                  'Share your location, pause it, or go offline instantly',
                  'Decide who is allowed to message you',
                  'Keep your exact position private with approximate mode',
                ],
                cta: 'Create a rider account',
                href: '/signup/rider',
                accent: true,
              },
              {
                role: 'For customers',
                title: 'See who is actually around',
                icon: 'compass',
                points: [
                  'A live map of riders who opted in',
                  'Filter by motorcycle or scooter, set your radius',
                  'Open profiles, check distance, start a chat',
                  'Save favourite riders for next time',
                  'Your own location is never stored or shared',
                ],
                cta: 'Find riders near you',
                href: '/signup/customer',
                accent: false,
              },
            ].map((card) => (
              <div key={card.role} className="card p-6">
                <div className="mb-4 flex items-center gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-xl" style={{ background: card.accent ? 'var(--brand)' : 'var(--surface-3)', color: card.accent ? 'var(--brand-ink)' : 'var(--ink)' }}>
                    <Icon name={card.icon} size={19} />
                  </span>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em]" style={{ color: 'var(--ink-3)' }}>{card.role}</p>
                    <h3 className="text-lg font-semibold tracking-tight" style={{ color: 'var(--ink)' }}>{card.title}</h3>
                  </div>
                </div>
                <ul className="mb-6 space-y-2.5">
                  {card.points.map((p) => (
                    <li key={p} className="flex gap-2.5 text-sm" style={{ color: 'var(--ink-2)' }}>
                      <Icon name="check" size={15} className="mt-0.5 shrink-0" />
                      {p}
                    </li>
                  ))}
                </ul>
                <Link to={card.href} className={`btn ${card.accent ? 'btn-primary' : 'btn-dark'} w-full`}>
                  {card.cta}
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* how it works */}
      <section id="how" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <div className="mb-10 max-w-2xl">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--ink-3)' }}>How it works</p>
          <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl" style={{ color: 'var(--ink)' }}>Four steps. No ride-hailing machinery.</h2>
        </div>
        <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { n: '01', t: 'Register your role', d: 'Riders add their two-wheeler and area. Customers just need an account and a location.' },
            { n: '02', t: 'Riders go online', d: 'Availability is a switch the rider owns. Offline means the location is wiped, not just hidden.' },
            { n: '03', t: 'Discover nearby riders', d: 'The map shows opted-in riders, distances and profiles — active riders look different from paused ones.' },
            { n: '04', t: 'Talk it through', d: 'Chat directly. What you agree — route, timing, any contribution — is between the two of you.' },
          ].map((s) => (
            <li key={s.n} className="card-flat p-5">
              <span className="font-mono text-xs" style={{ color: 'var(--ink-3)' }}>{s.n}</span>
              <h3 className="mt-3 text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>{s.t}</h3>
              <p className="mt-1.5 text-[13px] leading-relaxed" style={{ color: 'var(--ink-2)' }}>{s.d}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* what it is not */}
      <section className="border-y" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="grid gap-10 lg:grid-cols-[1fr_1.1fr]">
            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--ink-3)' }}>By design</p>
              <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl" style={{ color: 'var(--ink)' }}>What OpenRide deliberately is not</h2>
              <p className="mt-4 text-sm leading-relaxed" style={{ color: 'var(--ink-2)' }}>
                OpenRide is not a transport aggregator, a taxi company or a booking platform. It does not arrange,
                dispatch, price or settle rides. It provides discovery and communication tools, and steps back.
              </p>
              <p className="mt-3 text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>
                Local transport rules still apply to how people choose to use the platform. Please read the{' '}
                <Link to="/legal/terms" className="link">terms</Link> and{' '}
                <Link to="/legal/safety" className="link">safety guidance</Link>.
              </p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {[
                ['No commission', 'Nothing is deducted from anything.'],
                ['No payment gateway', 'No wallet, no UPI integration, no escrow.'],
                ['No fare calculator', 'No suggested pricing, no surge, no estimates.'],
                ['No bookings', 'Nothing to accept, decline, cancel or confirm.'],
                ['No dispatch', 'The platform never assigns a rider to a customer.'],
                ['No four-wheelers', 'Motorcycles, scooters, mopeds and e-scooters only.'],
              ].map(([t, d]) => (
                <li key={t} className="rounded-xl border p-4" style={{ borderColor: 'var(--border)' }}>
                  <div className="mb-1 flex items-center gap-2">
                    <span className="grid h-5 w-5 place-items-center rounded-full" style={{ background: 'color-mix(in srgb, var(--danger) 14%, transparent)', color: 'var(--danger)' }}>
                      <Icon name="close" size={11} strokeWidth={2.6} />
                    </span>
                    <p className="text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>{t}</p>
                  </div>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>{d}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* safety */}
      <section id="safety" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <div className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr]">
          <div>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--ink-3)' }}>Safety & privacy</p>
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl" style={{ color: 'var(--ink)' }}>Location is a switch, not a subscription.</h2>
            <p className="mt-4 text-sm leading-relaxed" style={{ color: 'var(--ink-2)' }}>
              Precise coordinates are never public, never sold and never kept as history. A rider's position expires
              automatically if their device stops reporting, and goes offline the moment they do.
            </p>
            <Link to="/legal/safety" className="btn btn-outline mt-5">
              <Icon name="shield" size={16} /> Read the safety model
            </Link>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { icon: 'lock', t: 'Consent first', d: 'Discovery only ever shows riders who switched themselves on.' },
              { icon: 'clock', t: 'Expiring presence', d: 'Stale locations disappear from the map within a minute.' },
              { icon: 'eyeOff', t: 'Approximate mode', d: 'Round your position to ~400 m while still being findable.' },
              { icon: 'ban', t: 'Blocking & reporting', d: 'Block instantly; reports go to a human moderation queue.' },
              { icon: 'user', t: 'Customers stay private', d: 'Customer coordinates are used for search and then discarded.' },
              { icon: 'trash', t: 'Delete anytime', d: 'Account deletion scrubs your profile and stops all sharing.' },
            ].map((f) => (
              <div key={f.t} className="card-flat p-4">
                <span className="grid h-8 w-8 place-items-center rounded-lg" style={{ background: 'var(--surface-3)', color: 'var(--ink)' }}>
                  <Icon name={f.icon} size={15} />
                </span>
                <p className="mt-3 text-[13px] font-semibold" style={{ color: 'var(--ink)' }}>{f.t}</p>
                <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>{f.d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* open source */}
      <section id="opensource" className="border-t" style={{ borderColor: 'var(--border)', background: 'var(--bg-elevated)' }}>
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="grid items-center gap-10 lg:grid-cols-2">
            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--ink-3)' }}>Open source</p>
              <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl" style={{ color: 'var(--ink)' }}>Run it yourself, in your own city.</h2>
              <p className="mt-4 text-sm leading-relaxed" style={{ color: 'var(--ink-2)' }}>
                The full stack — React front end, Node API, database migrations, moderation tools — is public under the
                AGPL-3.0. No vendor lock-in, no paid map keys required: the map ships with a bundled OpenStreetMap extract
                and can switch to live OSM tiles whenever you want.
              </p>
              <div className="mt-6 flex flex-wrap gap-2">
                <Badge tone="brand">AGPL-3.0</Badge>
                <Badge tone="neutral">React + TypeScript</Badge>
                <Badge tone="neutral">Node + Express</Badge>
                <Badge tone="neutral">SQLite / PostgreSQL</Badge>
                <Badge tone="neutral">Leaflet + OSM</Badge>
              </div>
              <div className="mt-6 flex flex-wrap gap-3">
                <a className="btn btn-dark" href="https://github.com/xasancobalt-gif/openride" target="_blank" rel="noreferrer">
                  <Icon name="github" size={16} /> View the repository
                </a>
                <Link to="/legal/terms" className="btn btn-outline">Licence & terms</Link>
              </div>
            </div>
            <div className="overflow-hidden rounded-2xl border" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
              <div className="flex items-center gap-1.5 border-b px-4 py-2.5" style={{ borderColor: 'var(--border)' }}>
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: '#ff5f57' }} />
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: '#febc2e' }} />
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: '#28c840' }} />
                <span className="ml-2 font-mono text-[11px]" style={{ color: 'var(--ink-3)' }}>self-host</span>
              </div>
              <pre className="overflow-x-auto p-4 font-mono text-[12px] leading-relaxed" style={{ color: 'var(--ink-2)' }}>
{`git clone https://github.com/xasancobalt-gif/openride
cd openride
cp .env.example .env
npm install
npm run migrate && npm run seed
npm run build && npm start

# → http://localhost:8787`}
              </pre>
            </div>
          </div>
        </div>
      </section>

      {/* footer */}
      <footer className="border-t" style={{ borderColor: 'var(--border)' }}>
        <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
            <div className="max-w-sm">
              <Logo />
              <p className="mt-3 text-xs leading-relaxed" style={{ color: 'var(--ink-3)' }}>
                An open, community-run way for two-wheeler riders and people nearby to find each other. Discovery and
                communication only — every arrangement is made directly between users.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-8 text-xs sm:grid-cols-3">
              <div>
                <p className="mb-2 font-semibold" style={{ color: 'var(--ink)' }}>Product</p>
                {['/join|Get started', '/login|Sign in', '/legal/safety|Safety'].map((s) => {
                  const [href, label] = s.split('|');
                  return <Link key={href} to={href} className="mb-1.5 block" style={{ color: 'var(--ink-3)' }}>{label}</Link>;
                })}
              </div>
              <div>
                <p className="mb-2 font-semibold" style={{ color: 'var(--ink)' }}>Legal</p>
                {['/legal/terms|Terms', '/legal/privacy|Privacy', '/legal/safety|Safety model'].map((s) => {
                  const [href, label] = s.split('|');
                  return <Link key={href} to={href} className="mb-1.5 block" style={{ color: 'var(--ink-3)' }}>{label}</Link>;
                })}
              </div>
              <div>
                <p className="mb-2 font-semibold" style={{ color: 'var(--ink)' }}>Community</p>
                <a href="https://github.com/xasancobalt-gif/openride" className="mb-1.5 block" style={{ color: 'var(--ink-3)' }} target="_blank" rel="noreferrer">GitHub</a>
                <a href="https://github.com/xasancobalt-gif/openride/blob/main/CONTRIBUTING.md" className="mb-1.5 block" style={{ color: 'var(--ink-3)' }} target="_blank" rel="noreferrer">Contributing</a>
                <a href="https://github.com/xasancobalt-gif/openride/blob/main/SECURITY.md" className="mb-1.5 block" style={{ color: 'var(--ink-3)' }} target="_blank" rel="noreferrer">Security</a>
              </div>
            </div>
          </div>
          <div className="mt-8 border-t pt-6 text-[11px] leading-relaxed" style={{ borderColor: 'var(--border)', color: 'var(--ink-3)' }}>
            <p>
              OpenRide is not a transport service provider and does not arrange, price, dispatch or confirm trips. Users
              are solely responsible for their own decisions, including whether to travel together and on what terms.
              Nothing here is legal advice; operators should obtain their own advice on applicable Indian and State
              regulations, including the Motor Vehicles Act, 1988 and Maharashtra Motor Vehicles Rules, 1989.
            </p>
            <p className="mt-2">© {new Date().getFullYear()} OpenRide contributors · AGPL-3.0-or-later · Basemap data © OpenStreetMap contributors (ODbL).</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
