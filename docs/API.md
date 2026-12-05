# OpenRide API reference

Base URL: `/api`. All request and response bodies are JSON. Authentication is a session cookie
(`openride_session`), set by `/auth/login` and `/auth/signup`.

**Conventions**

- Mutating requests must send `Content-Type: application/json`; cross-origin `Origin` headers are rejected.
- Errors use `{ "error": "code", "message": "Human sentence", "issues"?: [{ "path", "message" }] }`.
- Status codes: `400` validation · `401` unauthenticated · `403` forbidden/blocked/suspended ·
  `404` not found (also used to hide blocked objects) · `409` conflict · `413` too large ·
  `415` wrong media type · `429` rate limited (with `Retry-After`).

---

## Auth

### `POST /auth/signup`
```json
{
  "role": "rider",
  "fullName": "Arjun Deshmukh",
  "email": "arjun@example.com",
  "phone": "9876543210",
  "password": "at-least-10-chars",
  "city": "Pune",
  "avatarUrl": "data:image/jpeg;base64,…",
  "rider": {
    "bikeMake": "Bajaj", "bikeModel": "Pulsar 150",
    "vehicleCategory": "motorcycle",
    "regNumber": "MH12AB1234", "operatingArea": "Shivajinagar",
    "bio": "…", "yearsExperience": 6, "helmetAvailable": true
  }
}
```
- `email` **or** `phone` is required (at least one).
- `vehicleCategory` ∈ `motorcycle | scooter | moped | electric_scooter | electric_motorcycle`.
- Customers send `customer: { homeArea, bio }` instead of `rider`.
- Only the last 4 characters of `regNumber` are persisted.
- Returns `201` with the same shape as `GET /auth/me`.

### `POST /auth/login`
```json
{ "identifier": "arjun@example.com", "password": "…" }
```
`identifier` matches email or mobile. `403 account_suspended` includes the moderator's reason.

### `POST /auth/logout`
Destroys the server-side session and clears the cookie.

### `GET /auth/me`
Returns the signed-in user, role profile, preferences and own presence:
```json
{
  "user": { "id": "…", "role": "rider", "fullName": "…", "email": "…", "avatarUrl": "…", "city": "Pune", "status": "active" },
  "riderProfile": { "bikeMake": "…", "vehicleCategory": "motorcycle", "regLast4": "1234", "regVisible": false, "…": "…" },
  "customerProfile": null,
  "preferences": { "whoCanContact": "everyone", "locationVisibility": "approximate", "maxDistanceKm": 5, "…": "…" },
  "presence": { "status": "online", "lat": 18.52, "lng": 73.85, "source": "gps", "expiresAt": "…" }
}
```

---

## Presence (riders only)

### `POST /presence`
```json
{ "status": "online", "lat": 18.5204, "lng": 73.8567, "accuracyM": 12, "source": "gps" }
```
- `online` requires `lat`/`lng`; sets `expiresAt = now + PRESENCE_TTL_SECONDS` and notifies connected customers.
- `paused` and `offline` **delete the stored coordinates**.
- `source` ∈ `gps | demo`; `demo` is rejected when `DEMO_MODE=0`.
- Customers calling this route receive `403`.

### `GET /presence`
Own presence only (includes coordinates, since they are the rider's own).

---

## Discovery (customers only)

### `GET /discovery?lat=&lng=&radiusKm=&category=&onlineOnly=&q=&womenConnect=`
| Param | Notes |
| --- | --- |
| `lat`, `lng` | Required. Used for the query only; never stored |
| `radiusKm` | `0.5–25`, defaults to the customer's `maxDistanceKm` |
| `category` | `all` \| `motorcycle` \| `scooter` |
| `onlineOnly` | `true` (default) hides offline riders |
| `q` | Free text over name, bike, area, city |
| `womenConnect` | `true` returns **only** riders with a current eligibility review who opted in. An empty result carries `womenConnect.emptyBecauseFilter: true` — it never falls back to other riders |

Each rider includes a coarse `badges` object (`contactVerified`, `identityVerified`,
`womenConnectEligible`, `level`) and never any verification reference or document data.

```json
{
  "center": { "lat": 18.52, "lng": 73.85 },
  "radiusKm": 5, "category": "all", "onlineOnly": true, "generatedAt": "…",
  "counts": { "total": 4, "online": 4, "onMap": 3, "motorcycle": 3, "scooter": 1 },
  "riders": [{
    "id": "…", "fullName": "Arjun Deshmukh", "avatarUrl": "…", "category": "motorcycle",
    "bikeMake": "Bajaj", "bikeModel": "Pulsar 150",
    "distanceKm": 0.3, "distanceLabel": "300 m",
    "position": { "lat": 18.5, "lng": 73.8 }, "approximate": false, "locationHidden": false,
    "online": true, "demo": true, "favourite": false, "canMessage": true
  }]
}
```
Privacy projection happens server-side:
- `locationVisibility: precise` → exact coordinates;
- `approximate` → coordinates snapped to a ~400 m grid, `distanceKm` computed from the snapped point;
- `hidden` → `position: null`, distance reported only as a coarse label;
- `showProfileDetails: false` → bike model, bio and registration suffix removed.

### `GET /riders/:id`
Public rider profile (authenticated). Returns `404` if either side has blocked the other. Never
returns coordinates — only `approximateLocation` / `locationHidden` flags.

### `GET /customers/:id`
Customer profile. `403` unless the caller shares a conversation with them (or is that customer).

---

## Messaging

### `GET /conversations`
```json
{ "conversations": [{ "id": "…", "peer": { "id": "…", "fullName": "…", "role": "customer", "online": true },
  "lastMessage": { "body": "…", "createdAt": "…", "mine": false, "read": true },
  "unreadCount": 1 }], "totalUnread": 1 }
```

### `POST /conversations`
```json
{ "peerId": "uuid", "message": "Hi…", "origin": { "lat": 18.5, "lng": 73.85 } }
```
Creates or reopens the pair. `origin` is required only when the rider's `whoCanContact` is
`nearby_only`. Errors: `403 blocked`, `403 contact_disabled`, `403 favourites_only`,
`403 too_far`, `403 location_required`, `400 invalid_peer` (rider→rider).

### `GET /conversations/:id/messages`
Returns the thread (max 500), the peer summary and the caller's own messages flagged `mine`.

### `POST /conversations/:id/messages`
```json
{ "body": "…" }
```
1–1000 characters, 30 per minute per user. Pushes `message:new` over SSE to the peer.

### `POST /conversations/:id/read`
Marks inbound messages read; emits `message:read` to the other participant.

### `GET /presence/:userId`
`{ "online": true }` for chat headers. Customers' presence is visible only to users who share a conversation.

---

## Preferences

### `PATCH /preferences`
Any subset of:
```json
{
  "whoCanContact": "everyone | nearby_only | favourites | nobody",
  "operatingRadiusKm": 5,
  "showProfileDetails": true,
  "discoverable": true,
  "locationVisibility": "precise | approximate | hidden",
  "preferredCategory": "all | motorcycle | scooter",
  "maxDistanceKm": 5,
  "onlineOnly": true,
  "notifMessages": true, "notifNearby": true, "notifEmail": false,
  "notifSafety": true,
  "theme": "system | light | dark",
  "womenConnectEnabled": false,
  "womenConnectVisible": false,
  "messageRequests": true,
  "sosShareLocation": true,
  "sosShareMinutes": 60,
  "locationPrecisionKm": 0.4
}
```
Returns `{ "preferences": { … } }`.

### `PATCH /profile`
Updates name, city, phone, avatar and (role-dependent) rider/customer profile fields.
Rider fields: `bikeMake, bikeModel, vehicleCategory, regNumber, regVisible, operatingArea, bio,
yearsExperience, helmetAvailable`.

---

## Social

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/favourites` | Saved connections (riders for customers, customers for riders) |
| `POST` | `/favourites/:userId` | Save |
| `DELETE` | `/favourites/:userId` | Remove |
| `GET` | `/blocks` | Blocked accounts |
| `POST` | `/blocks` | `{ "userId": "…" }` — instant, mutual in effect, never disclosed |
| `DELETE` | `/blocks/:userId` | Unblock |
| `POST` | `/reports` | See [Reports & cases](#reports--cases). Legacy `reason` still accepted |
| `GET` | `/reports/mine` | Cases you filed |
| `GET` | `/notifications` | Latest 50 + `unreadCount` |
| `POST` | `/notifications/read-all` | Mark everything read |
| `POST` | `/notifications/:id/read` | Mark one read |

---

## Account

| Method | Path | Body |
| --- | --- | --- |
| `POST` | `/account/password` | `{ "currentPassword", "newPassword" }` — revokes every session |
| `POST` | `/account/delete` | `{ "password", "confirm": "DELETE" }` — scrubs profile, deletes safety data, wipes location, revokes sessions |
| `GET` | `/account/export` | Machine-readable JSON copy of the account's own data (profile, preferences, verification, masked contacts, cases, appeals, conversations, own messages, safety event metadata). Never includes a location trail — none is retained |

---

## Realtime (Server-Sent Events)

### `GET /realtime`
Opens `text/event-stream`. Events:

| Event | Payload |
| --- | --- |
| `hello` | `{ userId, at }` — connection accepted |
| `message:new` | `{ conversationId, message: { id, senderId, body, createdAt } }` |
| `message:read` | `{ conversationId, at }` |
| `notification` | `{ id, type, title, body, data, createdAt }` |
| `discovery:dirty` | `{ at, reason }` — customers refetch discovery |
| `presence:peer` | peer availability changes |

A comment heartbeat (`: ping`) is sent every 25 s. The browser reconnects automatically.

---

## Verification

| Method | Path | Body / notes |
| --- | --- | --- |
| `GET` | `/verification` | `{ summary, records, events, appeals, providerLabel, identityValidMonths }`. Levels 0–3; expiry evaluated at read time |
| `POST` | `/verification/contact/start` | `{ "kind": "email\|phone" }` → `{ maskedDestination, expiresAt, delivery, demoCode? }` (`demoCode` only when `DEMO_MODE=1`) |
| `POST` | `/verification/contact/confirm` | `{ kind, code }` — 400 on wrong/expired/too many attempts |
| `POST` | `/verification/identity` | `{ "documentType": "driving_licence\|aadhaar\|passport\|voter_id\|other", "last4": "4 chars" }` — **no images, no full number** |
| `POST` | `/verification/womenconnect` | `{ "attestation": "20–500 chars" }` — requires Level 2; riders only |
| `POST` | `/verification/appeal` | `{ "kind": "identity\|womenconnect", "body" }` — only after a negative decision |

## Trusted contacts, SOS, check-ins & sharing

| Method | Path | Body / notes |
| --- | --- | --- |
| `GET` | `/safety` | Contacts, active alert, active check-in, active share, sanctions, open cases, preferences, delivery gateway label, emergency number |
| `POST` | `/safety/contacts` | `{ name, relationship?, phone?, email?, channel, notifySos, notifyCheckin, canSeeLocation }` |
| `PATCH` \| `DELETE` | `/safety/contacts/:id` | Update switches / revoke |
| `POST` | `/safety/contacts/:id/verify` | Sends a code → `{ delivery, demoCode? }` |
| `POST` | `/safety/contacts/:id/confirm` | `{ code }` |
| `POST` | `/safety/sos` | `{ lat?, lng?, accuracyM?, source: "gps\|demo\|none", shareLocation, note? }` → `{ event, deliveries }`; returns `alreadyActive` if one is open |
| `GET` | `/safety/sos/active` | Current alert or `null` |
| `POST` | `/safety/sos/:id/location` | Update the latest position only |
| `POST` | `/safety/sos/:id/cancel` \| `/resolve` | `{ note? }` — wipes coordinates |
| `POST` | `/safety/checkins` | `{ label?, intervalMinutes: 5–240, graceMinutes, shareLocation, contactIds }` |
| `POST` | `/safety/checkins/:id/heartbeat` | "I am fine" — pushes the deadline out |
| `POST` | `/safety/checkins/:id/complete` | Arrived safely — ends it, wipes position |
| `POST` | `/safety/checkins/:id/cancel` | Stop without notifying |
| `POST` | `/safety/share` | `{ lat, lng, accuracyM?, minutes: 5–MAX, contactIds, source }` |
| `POST` | `/safety/share/:id/stop` | Ends the share and deletes the position |
| `GET` | `/safety/deliveries` | Outbox with honest statuses |

## Reports & cases

| Method | Path | Body / notes |
| --- | --- | --- |
| `POST` | `/reports` | `{ userId, category, details, incidentAt?, evidence?: [{ kind: "text\|image", body }] }` → `{ caseRef, caseId }`. A report **never** changes an account. Duplicate open case → `409` |
| `GET` | `/reports/mine` | Cases you filed |
| `GET` | `/reports/against-me` | Cases about you that a moderator has notified you of |
| `GET` | `/reports/context` | Your own reporting footprint (transparency) |
| `GET` | `/reports/:id` | Case detail filtered to your role; `404` until the respondent is notified |
| `POST` | `/reports/:id/respond` | `{ body }` — the respondent's account of events |
| `POST` | `/reports/:id/appeal` | `{ body }` — after a resolution |
| `POST` | `/sanctions/:id/appeal` | `{ body }` — appeal a sanction |

`category` ∈ `harassment, threats, spam, scam_fraud, impersonation, inappropriate_content,
discrimination, location_misuse, safety_risk, false_reporting, other`.

## Moderation (role `admin`)

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/admin/stats` | Accounts, live riders, cases, appeals, verifications, active alerts |
| `GET` | `/admin/users?role=&status=&q=&limit=` | **Never returns coordinates.** Verification level, open cases, sanctions, presence *status* |
| `GET` | `/admin/cases?status=open\|appealed\|all\|resolved_*` | Case queue (`/admin/reports` kept as an alias with the same payload) |
| `GET` | `/admin/cases/:id` | Full case: complaint, both parties' patterns, evidence metadata, timeline, appeals, sanctions |
| `GET` | `/admin/evidence/:id` | Evidence body — access is written to the audit log |
| `POST` | `/admin/cases/:id/triage` | `{ severity?, priority?, assigneeId?, note? }` |
| `POST` | `/admin/cases/:id/note` | `{ body, visibility: "internal\|reporter\|respondent\|all" }` |
| `POST` | `/admin/cases/:id/notify-respondent` | `{ body }` — unlocks the respondent's view of the case |
| `POST` | `/admin/cases/:id/resolve` | `{ outcome: "actioned\|dismissed\|no_action", note, sanctions: [{ kind, days }] }` |
| `POST` | `/admin/sanctions/:id/revoke` | Revokes a sanction, clears a suspension |
| `GET` | `/admin/appeals?status=open` · `POST /admin/appeals/:id/decide` | `{ decision: "granted\|denied", note }` |
| `GET` | `/admin/verifications?status=pending` · `POST /admin/verifications/:userId/review` | `{ kind, decision: "verified\|rejected", note }` |
| `GET` | `/admin/risk` · `POST /admin/risk/refresh` · `POST /admin/risk/:id/review` | Signals for human review; `{ outcome: "reviewed\|dismissed" }` |
| `GET` | `/admin/sos-events` | Alerts **without coordinates**, with delivery counts |
| `POST` | `/admin/users/:id/suspend` · `/reactivate` | Revokes sessions, wipes location, audited |
| `GET` | `/admin/audit` | Last 100 moderation actions |
| `GET` | `/admin/presence-summary` | Aggregate counts only (used by the security tests) |

There is deliberately **no** route that returns a stored position to an administrator, and **no**
route that changes a rider's availability.

---

## Public

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/health` | Liveness probe |
| `GET` | `/config` | `{ demoMode, presenceTtlSeconds, maxRadiusKm, mapProvider, basemap, version }` — no secrets |
| `GET` | `/basemap.json` | Bundled OSM extract (public, cacheable) |
