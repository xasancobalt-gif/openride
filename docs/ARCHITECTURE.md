# Architecture

This document records the *why* behind OpenRide's technical decisions, plus the honest trade-offs.

## 1. Shape of the system

```
React SPA  ──HTTP/JSON + SSE──►  Express API  ──SQL──►  SQLite (WAL)
                                  │
                                  ├── realtime hub (in-process fan-out)
                                  └── static: bundled OSM basemap, fonts, assets
```

One process, one port, one file of state. `npm run build` produces `dist/client` (static SPA) and
`dist/server.mjs` (esbuild bundle of the TypeScript server). In development the Express app mounts
Vite in middleware mode, so `npm run dev` is still a single port with HMR.

**Deployment target:** any box that runs Node 20 — a ₹300/month VPS, a Raspberry Pi, a container,
Fly.io, Railway, or a university server. See [DEPLOYMENT.md](DEPLOYMENT.md).

## 2. Why SQLite by default

The brief asked for PostgreSQL/Supabase *or an equivalent open-source-compatible backend*. We chose
embedded SQLite for the reference deployment because:

- **Zero external services** — a self-hoster clones and runs; nobody needs to install Postgres,
  create a project, or hold a service key. That maximises the number of people who can run OpenRide.
- **Correct for the workload** — one node, thousands of users, mostly reads of a small presence table
  plus message inserts. WAL mode handles that comfortably.
- **The schema is portable** — `db/migrations/*.sql` is plain SQL, and
  [`db/schema.postgres.sql`](../db/schema.postgres.sql) is the same design in PostgreSQL types.

When you outgrow it (multiple app instances, >10k concurrent presence rows, heavy analytics), the
migration path is: swap `src/server/db.ts` for a `pg` pool behind the same `q.get/q.all/q.run`
interface, move the distance/expiry filtering into SQL, and replace the in-process realtime hub with
Postgres `LISTEN/NOTIFY` (publish on write, fan out to locally-held SSE connections).

## 3. Why Server-Sent Events instead of WebSockets

- Chat and presence are **server → client** pushes; the client already sends via normal POSTs.
- SSE survives restrictive proxies and corporate networks, reconnects natively in the browser
  (`EventSource` retries automatically) and needs no client library.
- It is one HTTP request per client, proxied like any other request — which matters for the many
  environments where WebSocket upgrades are stripped.
- Scale-out is straightforward: each instance keeps its connections; a pub/sub bus (Postgres
  NOTIFY, Redis) fans events to every instance. The hub in `src/server/realtime.ts` is ~90 lines.

Trade-off: SSE is one-way and HTTP/1.1 limits a browser to ~6 connections per origin (irrelevant for
one stream per tab). If bidirectional low-latency signalling is ever needed, the hub interface is the
only thing to replace.

## 4. The map

Requirement: a genuine interactive map, real-time markers, no paid keys, self-hostable.

Implementation:
1. **Bundled vector basemap.** `scripts/build-basemap.mjs` (documented, reproducible) takes an
   OpenStreetMap Overpass extract for a city bounding box, keeps major road classes, simplifies with
   Douglas–Peucker, quantises coordinates to 1e-5° and delta-encodes them. Result for Pune:
   8,069 segments, 390 KB raw / 105 KB gzipped. Served from `/basemap.json` with a long cache header.
2. **Custom Leaflet canvas layer** (`src/client/components/MapView.tsx`) projects Web-Mercator
   coordinates itself and paints visible roads per zoom band, culling by bounding box and drawing by
   road class. ~1.5k segments per frame keeps dragging smooth without tile requests.
3. **Place labels** come from a small `places.json` (suburb/locality names) rendered at zoom ≥ 13.
4. **Optional raster tiles.** A toggle loads `tile.openstreetmap.org` for users who want photographic
   detail. Attribution is always displayed. Respect the OSM tile policy, or self-host tiles and point
   the layer at them.
5. **Markers** are `divIcon`s diffed by rider id — no flicker, no image sprites, keyboard reachable.

The effect: the map is a real map, works with no network, and degrades gracefully where a third-party
tile CDN is blocked (common in corporate and sandboxed environments).

## 5. Presence lifecycle

```
offline ──online(lat,lng)──► online ──heartbeat(every 30 s)──► online
   ▲                            │
   └────paused / offline────────┘   (coordinates deleted, not merely hidden)
```

- Server sets `expires_at = now + PRESENCE_TTL_SECONDS` (90 s) on every update.
- Discovery ignores rows past `expires_at`, **and** any row whose `updated_at` is older than
  `PRESENCE_MAX_AGE_SECONDS` (300 s) — defence in depth if a client stops heartbeating.
- Pause and offline run `UPDATE presence SET lat = NULL, lng = NULL`.
- There is no history table: a position is overwritten, never appended. Nobody can reconstruct a
  rider's route from this database.

## 6. Privacy projections

All filtering happens on the server, per request (`src/server/routes/discovery.ts`):

| Rider setting | What a customer receives |
| --- | --- |
| `precise` | Exact coordinates (rounded to 1e-6° ≈ 0.1 m for transport, displayed at ~10 m) |
| `approximate` | Coordinates snapped to a ~400 m grid; distance computed **from the snapped point** so the true distance cannot be inferred by trilateration |
| `hidden` | `position: null`; distance shown as a coarse band |
| `showProfileDetails: false` | No bike model, bio or registration suffix |
| `discoverable: false` | Absent from discovery entirely, even while online |

Customers' own coordinates are request parameters, used to compute distance and then discarded — they
are never written to the database, never returned to riders and never visible to moderators.

Moderation endpoints select explicit columns; `presence.lat`/`lng` appear in no admin projection, and
the browser test asserts that no coordinate-like number reaches the DOM.

## 7. Data model

Core tables in `db/migrations/0001_init.sql`, safety tables in `0002_safety.sql` (both mirrored in
`schema.postgres.sql`):

`users` · `rider_profiles` · `customer_profiles` · `preferences` · `presence` · `blocks` ·
`reports` · `favourites` · `conversations` · `messages` · `notifications` · `sessions` · `admin_audit`

Notes:
- One `users` table with a `role` column keeps messaging and blocking uniform while RBAC stays explicit.
- `conversations` stores an ordered pair (`user_a < user_b`) with a unique constraint — a pair can only
  ever have one thread.
- `sessions` stores `sha256(token)`; a database leak does not yield usable cookies.
- `favourites` is directional and reused by both roles (customer→rider for the “favourites only”
  contact rule, rider→customer for saved connections).
- Safety tables keep *events*, not trails: `sos_events`, `safety_checkins` and `location_shares` each
  hold a single latest position that is nulled when the event ends. See
  [SAFETY.md §11](SAFETY.md#11-data-model-migration-0002_safetysql).
- `0002` is additive only: new tables plus `ADD COLUMN … DEFAULT`, so an existing database upgrades in
  place without rewriting rows (migration-then-deploy is safe).
- Verification state is derived (`verificationSummary()`), never read directly, so expiry is applied
  at read time in one place.
- Outbound messages go through a single outbox (`deliveries`) with an honest status; that is what makes
  "we could not reach your contacts" a statement the product can actually make.

## 8. Security decisions

- **scrypt over bcrypt/argon2** — ships with Node, no native build step (important for self-hosting
  convenience), memory-hard with N=16384.
- **Opaque sessions over JWT** — revocation is the point: suspension, password change and account
  deletion must kill access immediately. A JWT cannot do that without a revocation list.
- **CSRF** — `SameSite=Lax` cookie, `Origin` allow-list, JSON-only content type, and empty-body POSTs
  treated as non-mutating. No double-submit token to leak.
- **Rate limiting** — in-process sliding window; a multi-instance deployment should move the buckets
  to Redis (interface is one function).
- **Validation** — Zod schemas at the boundary; no dynamic SQL string building (parameters only).

## 9. Licence choice

**AGPL-3.0-or-later.** Reasoning:

1. OpenRide processes location data and mediates contact between strangers. If someone improves the
   privacy or safety design, users of that deployment should be able to get that improvement.
2. AGPL closes the "SaaS loophole" that GPL leaves open: running a modified version as a network
   service obliges you to offer its source to users. For a platform whose value is trust, that is the
   right default.
3. It stays compatible with the wider open-source ecosystem (React, Leaflet, Express, Tailwind are all
   MIT/BSD/ISC; the OSM data is ODbL and is used as data, not linked code).

If your organisation cannot accept AGPL obligations, the copyright holders can be asked for a
different licence — that is a decision for the project's maintainers, not something this codebase
assumes.

## 10. Known limitations

Honest list, so nobody mistakes this for something it is not:

- **No background checks.** Identity verification (Level 2) confirms that a moderator reviewed a
  masked document reference; it is **not** a criminal-record or background check and must never be
  described as one. Vehicle and profile details remain self-declared.
- **No emergency-service integration.** An SOS notifies the person's own trusted contacts through the
  operator's gateway. Nothing dials the police or an ambulance, and the UI says so on every screen
  that can raise an alert.
- **No gender inference.** WomenConnect eligibility is a voluntary, private, human-reviewed
  declaration; there is no model, heuristic or metadata rule that derives gender.
- **Presence can be spoofed by the client.** A rider's browser could send a position that is not theirs.
  Mitigations available to operators: reverse-geocode server-side, compare with IP geolocation, rate
  limit position jumps. Not implemented by default.
- **SQLite limits** — single writer. Fine for this workload; not for a global multi-region deployment.
- **In-process rate limiting and realtime** — both need external state for horizontal scaling.
- **No messaging gateway is bundled.** SMS/email delivery is one documented webhook
  ([INTEGRATIONS.md](INTEGRATIONS.md)); until it is configured, SOS and check-in notifications are
  recorded as `not_configured` and the user is told their contacts were not reached.
- **Identity review is manual by default.** A provider adapter exists (`VERIFICATION_PROVIDER=webhook`)
  but no provider contract ships with the code.
- **Bundled basemap covers Pune.** `npm run basemap -- --bbox …` (see the script) regenerates it for
  another city; individual deployments must do this before launch.
- **Legal review required.** The in-app terms, privacy and safety pages are careful templates, not
  certified legal documents.
