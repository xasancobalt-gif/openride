<div align="center">

# OpenRide

**An open-source, real-time two-wheeler connection platform.**

Riders choose when to be visible. Customers see who is nearby. Both talk directly.
No bookings, no fares, no commission, no wallet — ever.

[Quick start](#quick-start) · [Features](#what-is-in-the-box) · [Safety](docs/SAFETY.md) · [Architecture](#architecture) · [Security](#security-model) · [API](docs/API.md) · [Deploy](docs/DEPLOYMENT.md) · [Screens](#screens)

</div>

---

## What OpenRide is

OpenRide is a self-hostable web application that connects **two-wheeler riders** with **people nearby who are looking for a rider**.

It is a *discovery and communication tool*, deliberately nothing more:

| OpenRide does | OpenRide does **not** |
| --- | --- |
| Let riders publish an opt-in availability status | Book, dispatch, assign, accept, confirm or cancel trips |
| Show opted-in riders on a live map with distance | Calculate, suggest or control any fare or charge |
| Let either side open a profile and start a chat | Take commission, run a wallet or process payments |
| Give both roles independent privacy controls | Track anyone when they are offline |
| Offer optional WomenConnect discovery with private, human-reviewed eligibility | Infer anyone's gender from a name, photo or model |
| Provide SOS, trusted contacts, check-ins and appeals | Claim that police or an ambulance were contacted |
| Give moderators a case queue with an audit trail | Let moderators see coordinates or force availability |

Only motorcycles, scooters, mopeds and electric two-wheelers can register. Cars, taxis and
four-wheelers are rejected at validation level.

> **Legal position, stated plainly:** OpenRide does not claim to be an exemption from any transport
> law. Whether and how someone may carry a pillion rider for consideration is a question of law
> (Motor Vehicles Act 1988, Maharashtra Motor Vehicles Rules 1989, and any applicable aggregator
> rules) and of the user's own compliance. Read [docs/LEGAL.md](docs/LEGAL.md) and the in-app
> safety page. Nothing here is legal advice.

---

## Screens

| Customer live map | Rider dashboard |
| --- | --- |
| ![Customer map](docs/screenshots/05-customer-map.png) | ![Rider dashboard](docs/screenshots/04-rider-dashboard-online.png) |

| Landing | Direct messaging |
| --- | --- |
| ![Landing](docs/screenshots/01-landing-dark.png) | ![Chat](docs/screenshots/09-chat-rider.png) |

| Moderation | Mobile map |
| --- | --- |
| ![Moderation](docs/screenshots/15-admin-cases.png) | ![Mobile](docs/screenshots/17-mobile-map.png) |

| Safety centre | Verification levels |
| --- | --- |
| ![Safety centre](docs/screenshots/20-safety-centre.png) | ![Verification](docs/screenshots/21-verification.png) |

| Message requests | Case detail |
| --- | --- |
| ![Requests](docs/screenshots/22-rider-safety.png) | ![Case](docs/screenshots/16-admin-accounts.png) |

More in [`docs/screenshots/`](docs/screenshots) — covering light + dark, desktop + mobile, the
customer map, chat both ways, preferences, alerts, favourites, the safety centre, verification and
the moderation console.

---

## What is in the box

### Rider experience
- Registration with vehicle details (manufacturer, model, category, optional registration — only the **last 4 characters** are ever stored)
- Dashboard with a three-state availability switch: **Online / Pause / Offline**
- Live position from the device, heartbeats every 30 s, automatic expiry
- Map preview of exactly what customers can see, including the operating-radius ring
- Location visibility: **precise / approximate (~400 m) / hidden**
- Contact rules: everyone · nearby only · saved connections only · nobody
- Profile editing, vehicle management, privacy and notification preferences
- Inbox, favourites, blocking, reporting, account deletion

### Customer experience
- Map-first dashboard with a real interactive map
- Nearby rider discovery with distance, category filter (motorcycle / scooter), radius slider, text search
- Rider markers open an in-place profile preview → full profile page
- Start a conversation, save favourites, block, report
- Location used for the search only — never stored, never shown to riders or moderators

### Safety & WomenConnect *(new)*
- **Verification levels** — L1 contact (email/phone code), L2 identity (masked reference, human
  review, expiry), L3 WomenConnect eligibility (private, voluntary, human review). Badges state
  what was checked, never that someone is "safe".
- **WomenConnect** — optional filter that returns *only* verified-eligible riders who opted in.
  If nobody matches, the UI says so and offers an explicit "show all riders"; it never
  substitutes riders silently.
- **Emergency SOS** on every screen: 5-second cancellable countdown, trusted-contact
  notifications, live delivery status, honest GPS/gateway failures, `tel:` link to the local
  emergency number — and a plain statement that no emergency service is contacted.
- **Trusted contacts** (up to 5, private, code-verified) with per-contact notification and
  location switches.
- **Safety check-ins** with intervals, grace windows, "I am fine" heartbeat and completion —
  a missed check-in notifies contacts and nothing else.
- **Voluntary location sharing** to chosen contacts, time-boxed, revocable, latest point only.
- **Blocking & message requests** — first contact waits for approval by default; blocked
  accounts are cut off from discovery, profiles, messaging and presence lookups.
- **Reports that are cases**: reference number, category, evidence, triage SLA, respondent's
  right of reply, written resolution, proportionate and revocable sanctions, appeals for
  everyone. A report never suspends anyone.
- **Risk signals** that point a human at a pattern (including report farming) and never act.
- **Moderation console** with cases, appeals, verification, signals, accounts, alerts and a
  full audit log — with no access to coordinates, messages or availability.

### Platform
- Two separate registration journeys and two genuinely different dashboards
- Real-time chat with unread counts, read receipts and typing-free simplicity (SSE, not polling-only)
- In-app notifications with per-category toggles
- Moderation dashboard: case queue, appeals, verification review, suspension with reasons, audit log, platform stats
- Light + dark themes, mobile-first responsive layout, keyboard-accessible controls
- Self-contained map: a bundled OpenStreetMap extract of Pune renders with **zero external requests**; one tap switches to live OSM raster tiles

---

## Quick start

```bash
git clone https://github.com/xasancobalt-gif/openride.git
cd openride
npm install
cp .env.example .env
npm run migrate        # create db + apply migrations
npm run seed           # demo accounts + nearby demo riders
npm run build
npm start              # http://localhost:8787
```

Development with hot reload (single port, Vite in middleware mode):

```bash
npm run dev            # http://localhost:8787
```

### Demo accounts

| Role | Email | Password |
| --- | --- | --- |
| Rider | `rider.demo@openride.dev` | `OpenRideDemo123` |
| Customer | `customer.demo@openride.dev` | `OpenRideDemo123` |
| Moderator | `admin@openride.dev` | `OpenRideAdmin123` |

Seeded riders carry **demo positions** (`presence.source = 'demo'`). Every screen that shows them
labels them “Demo”, and a small simulator moves them so you can watch realtime updates work.
No real person's location is ever invented: live positions only ever come from the rider's browser.

The moderator also has a case queue with three seeded cases, an appeal and a verification
request waiting for review.

Set `DEMO_MODE=0` (and skip `npm run seed`) for a clean production instance.

### Requirements

- Node.js **20+**
- No database server: SQLite (WAL) is embedded. A PostgreSQL schema is provided in
  [`db/schema.postgres.sql`](db/schema.postgres.sql) for deployments that outgrow it.
- No map API key, no paid services.

---

## Architecture

```
┌────────────────────────────── Browser ──────────────────────────────┐
│  React 18 + TypeScript + Tailwind                                   │
│  ├── landing / auth (role-aware)                                    │
│  ├── rider dashboard        ── availability, heartbeats             │
│  ├── customer map           ── Leaflet + bundled OSM vector basemap │
│  ├── chat (EventSource)     ── realtime messages, read receipts     │
│  └── moderation dashboard   ── reports, accounts, audit             │
└───────────────┬─────────────────────────────────────────────────────┘
                │ HTTPS · JSON + SSE · HTTP-only session cookie
┌───────────────▼─────────────────────────────────────────────────────┐
│  Node 20 + Express + TypeScript                                     │
│  ├── auth (scrypt, opaque sessions, RBAC)                           │
│  ├── presence (TTL, expiry, wipe-on-offline)                        │
│  ├── discovery (server-side distance + privacy projection)          │
│  ├── messaging (1:1, block-aware, rate limited)                     │
│  ├── safety (verification, SOS, check-ins, cases, appeals)           │
│  ├── moderation (no coordinates, audit trail)                       │
│  └── realtime hub (SSE fan-out; Postgres LISTEN/NOTIFY at scale)    │
└───────────────┬─────────────────────────────────────────────────────┘
                │ better-sqlite3 (WAL) · migrations in db/migrations
        ┌───────▼────────┐        ┌───────────────────────────────┐
        │ SQLite data/   │        │ public/basemap.json (OSM,     │
        │ openride.db    │        │ simplified offline extract)   │
        └────────────────┘        └───────────────────────────────┘
```

Key decisions and trade-offs are documented in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md):
why SSE over WebSockets, why SQLite by default, how the map works offline, how presence expiry is
enforced, and the exact path to PostgreSQL + horizontal scaling.

### The map

- Leaflet renders a **custom canvas basemap layer** built from an OpenStreetMap extract of Pune
  (≈8,000 simplified road segments, 390 KB, 105 KB gzipped) served from the same origin.
- Result: a real pannable/zoomable street map that works offline, in air-gapped self-hosting and
  inside restricted iframes — with correct OSM attribution.
- The layers button enables live `tile.openstreetmap.org` raster tiles when the client has internet.
  Please respect the [OSM tile usage policy](https://operations.osmfoundation.org/policies/tiles/)
  or point `TILE_URL` at your own tile server for production traffic.
- Markers are DOM/SVG (no sprite images), diffed rather than recreated, so updates do not flicker.

---

## Security model

| Area | Implementation |
| --- | --- |
| Passwords | `scrypt` (N=16384, r=8, p=1, 64-byte key), per-user salt, versioned hash string, timing-safe compare, dummy-hash burn for unknown accounts |
| Sessions | 32-byte random token in an HTTP-only, SameSite=Lax cookie; only a SHA-256 digest is stored server-side; rotation on login; global revocation on password change, suspension or deletion |
| CSRF | SameSite cookie + Origin allow-list + JSON-only bodies for state changes |
| Authorisation | Every route is role-guarded (`rider` / `customer` / `admin`); object-level checks on conversations and profiles |
| Input validation | Zod schemas on every mutating endpoint; JSON body cap of 1 MB; avatar size/shape validation |
| Rate limiting | Login (12/15 min per IP+identifier), signup, messaging (30/min), discovery, reports, moderation actions |
| Location privacy | Precise coordinates require authentication; approximate mode snaps to a ~400 m grid **server-side** (distance is computed from the snapped point so it cannot be triangulated); hidden mode publishes no coordinates; customer coordinates are never stored |
| Location expiry | 90 s TTL refreshed by heartbeat, 5 min hard ceiling, and an explicit wipe on pause/offline |
| Moderation limits | No admin route returns `lat`/`lng`; no route can change availability; all actions audited |
| Abuse | Blocking (mutual effect), message-request approval, reporting with dedupe, suspension with reason + session revocation, per-user rate limits on every safety endpoint |
| Safety data | Trusted contacts, alerts, check-ins, shares, verification references and one-time codes are private, expiring and deleted on account deletion; only masked destinations are stored |
| Verification | Documents never stored — masked reference only; expiry evaluated at read time; negative decisions carry a reviewer note and an appeal path |
| Fairness | A report never changes an account; sanctions are time-boxed and revocable; both sides can appeal; evidence access is audited |
| Data minimisation | No location history, no analytics, no third-party trackers, no payment data |

Full policy: [SECURITY.md](SECURITY.md). Privacy design: [docs/PRIVACY.md](docs/PRIVACY.md).

---

## Testing

Both suites are self-contained: they boot their own instance and throw-away database.

```bash
npm run build
npm run test:api    # 102 API + security checks
npm run test:ui     # 47 browser checks (Playwright/Chromium) + screenshots
```

`test:api` covers registration, RBAC, presence lifecycle, expiry, discovery privacy (approximate
and hidden modes), messaging both directions, blocking, contact preferences, moderation boundaries
(“admin payload must not contain coordinates”), rate limiting, CSRF, session hardening and deletion —
plus the safety system: verification levels and expiry, masked-document handling, the WomenConnect
gate and its honest empty state, WomenConnect suspension without touching availability, trusted
contacts and code confirmation, SOS lifecycle and delivery honesty, check-ins (including “missed is
not an emergency”), location-share revocation, case creation without sanction, respondent
notification and reply, resolution with proportionate sanctions, appeals (including a granted
verification appeal), report-farming signals, and the deletion of safety data.

`test:ui` drives the real product end to end in Chromium: rider signup → go online with a device
position → customer signup → markers appear → profile → conversation request accepted → realtime
replies both ways → preference persistence → safety centre → trusted contact → SOS countdown,
activation and cancellation → verification of a contact channel → moderator case queue and case
detail → mobile layout (including the SOS touch target and horizontal overflow) →
unauthenticated redirect.

Results are printed as a checklist with a non-zero exit code on failure.
See [docs/TESTING.md](docs/TESTING.md) for the manual test matrix as well.

---

## Configuration

All configuration is environment-driven; see [`.env.example`](.env.example) and
[docs/ENVIRONMENT.md](docs/ENVIRONMENT.md).

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `0.0.0.0` | HTTP listener |
| `DB_PATH` | `./data/openride.db` | SQLite file (created on boot) |
| `SESSION_TTL_DAYS` | `30` | Session lifetime |
| `PRESENCE_TTL_SECONDS` | `90` | Discovery TTL for a live position |
| `PRESENCE_MAX_AGE_SECONDS` | `300` | Hard ceiling on trusting stale presence |
| `COOKIE_SECURE` | off | Set to `1` behind HTTPS |
| `PUBLIC_URL` | – | Extra origin allowed by the CSRF check |
| `DEMO_MODE` | on | Demo labels + simulator for seeded riders |
| `MAX_AVATAR_BYTES` | `300000` | Avatar data-URL limit |
| `SAFETY_WEBHOOK_URL` | – | SMS/email gateway for SOS, check-ins and codes. **Unset ⇒ nothing is sent, and the UI says so** |
| `SAFETY_WEBHOOK_SECRET` | – | HMAC-SHA256 signature for that gateway |
| `SAFETY_WEBHOOK_NAME` | `Configured gateway` | Label shown to users ("MSG91", "Postmark", …) |
| `VERIFICATION_PROVIDER` | `manual` | `manual` (human review) or `webhook` |
| `VERIFICATION_WEBHOOK_URL` | – | Identity provider adapter when `webhook` |
| `IDENTITY_VALID_MONTHS` | `24` | How long a passed identity review stays valid |
| `EMERGENCY_NUMBER` | `112` | Number shown as a `tel:` link in the SOS sheet |

**No secrets are required to run OpenRide.** Nothing in this repository contains credentials.
The two safety integrations are optional boundaries, documented in
[docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) — without them the product still works and tells
the truth about what it did not do.

---

## Repository layout

```
openride/
├── src/server/            Express API (auth, presence, discovery, chat, safety, moderation)
│   ├── routes/            one router per domain
│   └── safety/            delivery, enforcement, verification, risk signals
├── src/client/            React app
│   ├── components/        design system, map, app shell, people cards
│   ├── pages/             landing, auth, dashboards, chat, safety, verify, settings, admin, legal
│   └── lib/               API client, auth/realtime/theme stores, geo helpers
├── db/migrations/         versioned SQL migrations (SQLite)
├── db/schema.postgres.sql PostgreSQL translation of the same schema
├── public/                bundled OSM basemap, place labels, fonts, favicon
├── scripts/               migrate, seed, dev, basemap build, test suites
├── docs/                  architecture, API, safety, integrations, deployment, privacy, testing, legal
├── Dockerfile             multi-stage image (see docker-compose.yml)
├── SECURITY.md            disclosure policy + security model
├── CONTRIBUTING.md        setup, non-negotiable rules, review process
└── data/                  SQLite database (git-ignored)
```

---

## Contributing

Contributions are welcome — read [CONTRIBUTING.md](CONTRIBUTING.md) and
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Good first issues: additional basemap regions,
i18n (Marathi/Hindi), Postgres adapter, WebSocket transport behind a flag.

## Licence

**AGPL-3.0-or-later.** OpenRide is infrastructure for other people's safety and privacy, so we want
improvements to flow back: if you run a modified version as a network service, you must offer the
corresponding source to its users. That is exactly what the AGPL adds over the GPL. The full text is
in [LICENSE](LICENSE), and the reasoning is documented in
[docs/ARCHITECTURE.md#licence-choice](docs/ARCHITECTURE.md#licence-choice).

Basemap data © OpenStreetMap contributors, available under the ODbL. Inter typeface under the SIL OFL
1.1. See [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md).

---

<div align="center">
<sub>OpenRide provides the connection. The people using it keep the control.</sub>
</div>
