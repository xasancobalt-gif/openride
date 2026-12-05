# Safety, verification & WomenConnect

This document covers the safety system that ships with OpenRide: verification levels,
WomenConnect eligibility, trusted contacts, emergency SOS, safety check-ins, voluntary
location sharing, blocking/reporting, the case workflow, sanctions, appeals, risk signals
and the moderation console.

It is written for three audiences:

* **operators** who deploy and run an instance,
* **moderators** who use the console,
* **contributors** who need to know which rules must not be broken by a patch.

Everything below describes behaviour that exists in this repository. Where OpenRide
deliberately does **not** do something, it says so instead of implying a guarantee.

---

## 1. What OpenRide does not claim

Read this before reading any feature.

| Claim | Reality |
| --- | --- |
| "We contact the police / ambulance for you" | **Never.** No emergency-service integration exists. An alert notifies *your own trusted contacts* through the operator's gateway. If you are in immediate danger, call your local emergency number (the UI shows it, `EMERGENCY_NUMBER`, default `112`). |
| "Verified = safe" | **No.** Badges say *what was checked*: that an email/phone is reachable, that a person completed an identity review, that a person was reviewed for a restricted discovery category. None of them is a criminal-record check, a background screening or a prediction of behaviour. |
| "Missed check-in = emergency" | **No.** A missed window produces one factual notification to the contacts you chose. It never raises an SOS, never changes an account, never adds location. |
| "Blocked users cannot see you anywhere" | Blocking is enforced on discovery, profiles, conversation start, messaging and presence lookups, in both directions. It is not a network-level block: someone can still create a new account, which is why reporting and rate limits exist alongside it. |
| "Reports are anonymous to the accused" | The accused is told a concern exists and can respond, but **not who reported them**. Case timelines are filtered per participant. |
| "We detect gender automatically" | **Never.** There is no inference from names, photos, voices, appearance or facial analysis anywhere in the codebase. Eligibility for WomenConnect is a private, manual, human-reviewed attestation, and it is voluntary. |
| "Location is always live" | Only while a person chooses to be online, share, check in or raise an alert. All positions are opt-in, expiring and revocable, and are stored as a single latest point (no trail). |

---

## 2. Verification levels

| Level | Name | What it proves | How it is obtained | Expiry |
| --- | --- | --- | --- | --- |
| 0 | Account | Nothing beyond "this account exists". | Registration. | — |
| 1 | Contact | You control an email address **or** a mobile number. | Six-digit code (`/verification/contact/start` → `confirm`). Delivery uses the operator gateway; with no gateway the code is recorded as `not_configured` and — in demo mode only — returned to the client so the flow is testable. | no expiry |
| 2 | Identity | A moderator (or a configured provider) reviewed a document **reference**. | `/verification/identity` with a document type and the **last four characters only**. A human moderates by default. | `IDENTITY_VALID_MONTHS` (default 24) |
| 3 | Eligibility (WomenConnect) | A moderator privately reviewed an eligibility declaration. Requires Level 2 first. | `/verification/womenconnect` with a free-text attestation, reviewed by a human. | follows identity expiry |

### Document handling

* The API accepts **only** `{documentType, last4}`. Larger strings fail validation, and the
  database stores a masked string such as `aadhaar ••••1234`.
* No image, no scan, no full number and no government ID number is ever stored, logged or
  sent to a third party by this codebase.
* `provider_ref` exists for a future provider adapter and is opaque by design.
* A provider integration can be switched on with `VERIFICATION_PROVIDER=webhook` +
  `VERIFICATION_WEBHOOK_URL`; the webhook receives the same masked payload (see
  [docs/INTEGRATIONS.md](INTEGRATIONS.md#identity-verification)).

### Expiry is evaluated at read time

`verificationSummary()` treats a record whose `expires_at` has passed as `expired`
immediately — not at the next hourly sweep. Discovery's WomenConnect filter repeats the
check in SQL, so a lapsed verification cannot be used to stay in the filtered list. The
hourly sweep additionally writes the `expired` status and notifies the account so there is
an auditable transition.

### Appeals and correction

A rejected, revoked or expired identity/eligibility decision can be appealed
(`POST /verification/appeal`). Appeals land in the moderation queue, are decided by a human
with written reasoning, and granting an identity appeal re-verifies the record. Reviewers
must record a note, and the note is shown to the account owner.

---

## 3. WomenConnect

WomenConnect is an **optional** discovery filter with a safety story attached. It is not a
separate product and it does not change the core rules: no booking, no fare, no dispatch,
no commission.

### Rider side

1. Register through the ordinary rider flow (no separate "women's" signup).
2. Complete identity verification (Level 2) — required before eligibility can be requested.
3. Submit an eligibility attestation (`POST /verification/womenconnect`). A moderator reviews
   it privately, with the applicant's chosen method; the attestation text is the applicant's
   own words, not an inference from her profile.
4. Choose whether to be **visible in WomenConnect** (`womenConnectVisible`, default **off**).
   Visibility is independent of availability: going online/offline never changes it, and
   WomenConnect never forces a rider online.
5. Control first contact: message requests, blocks, and reporting all apply.

### Customer side

1. Turn on `womenConnectEnabled` in Settings (or with the chip on the map).
2. Discovery is then requested with `?womenConnect=true`. The server returns **only** riders
   whose eligibility is current *and* who opted in *and* who are not sanctioned.
3. If nothing matches, the API returns an explicit empty result:
   `womenConnect: { requested: true, emptyBecauseFilter: true, note: "Showing only…" }` and the
   UI says "No WomenConnect riders are available here" with a **Show all riders** escape.
   **OpenRide never silently substitutes other riders.** The toggle is a statement of
   preference; the substitute has to be an explicit action by the customer.

### What WomenConnect is not

* It is not a guarantee about conduct.
* It does not reveal *why* someone is eligible to other users.
* It does not expose eligibility status, review notes or documents in any public payload
  (`publicBadges()` returns three booleans and a level, nothing else).
* There is no inference of gender anywhere: not from the name, not from the photo, not from
  the vehicle, not from an ML model.

---

## 4. Trusted contacts

* Up to five per account (`MAX_CONTACTS`), private — never listed to other users and never
  shown to moderators.
* Fields: name, relationship, channel (`sms` | `email` | `inapp`), masked phone/email,
  per-contact switches for SOS notifications, check-in notifications and location visibility.
* Ownership can be confirmed with a one-time code sent to the contact
  (`/safety/contacts/:id/verify` → `/confirm`). Without a gateway the code is recorded as
  `not_configured` and the contact stays **unverified** — the UI shows the difference between
  "added" and "confirmed".
* Removing a contact (`DELETE`) revokes it; historical deliveries keep the masked destination
  only.

---

## 5. Emergency SOS

Where it lives: a persistent, high-contrast **SOS** button on every signed-in screen (both
roles, mobile and desktop, bottom-right, ≥44 px touch target) plus a full panel in
**Safety centre**. It does not depend on the chat system: the same endpoint works when
conversations, SSE streams or the map are unavailable.

Activation flow:

1. Tap SOS → a sheet explains **exactly** what will happen and names the contacts.
2. `Start emergency alert` → a **5-second countdown** with a large cancel target
   (mis-taps are common under stress).
3. On confirmation the client `POST /safety/sos` with the device position (if available).
4. Server records the event (`sos_events`, timestamped, `status='active'`), stores **only the
   latest position**, and delivers a notification to every contact with `notify_sos`.
5. The UI shows the delivery result per contact — `sent`, `failed`, `queued` or
   `not_configured` — and says plainly that a gateway accepting a message is not proof that a
   person read it.
6. While the alert is open: `Update my location`, `Call 112` (a `tel:` link the user must
   press), `Cancel alert` and `I am safe` (resolve).

Honest failure states:

* No GPS fix → the alert is still created, `source='none'`, `shareLocation=false`, and the UI
  says the position is unavailable. Nothing is invented.
* No gateway → every delivery row says `not_configured`; the UI tells the user their contacts
  were **not** reached and to call the emergency number.
* A second activation while an alert is open returns the existing alert
  (`alreadyActive: true`) instead of spamming contacts.

Resolution and data minimisation: cancelling or resolving **nulls the stored coordinates**.
Moderators can see that an alert exists, its status, and how many deliveries succeeded —
never the position.

---

## 6. Safety check-ins

* Configurable interval (5–240 min), optional grace window, optional contact subset, optional
  location sharing (latest point only).
* `heartbeat` ("I am fine") pushes the deadline out and clears the missed marker.
* `complete` ("I arrived — end") closes the check-in as `completed` and wipes the position.
* `cancel` stops it without any notification.
* A sweep runs every 30 s. A check-in past `due_at + grace` becomes `missed`, contacts get
  **one** notification, and nothing else happens: no SOS, no account action, no location.
* **OS limits, stated in the UI:** browsers and phones throttle background tabs. If the tab is
  closed, the timer will not fire locally; the server still evaluates `due_at`, so the
  notification is sent late rather than never — but it is not a real-time monitor.

---

## 7. Live location privacy

| Control | Behaviour |
| --- | --- |
| Opt-in | No position is stored until a person goes online, shares, checks in or raises an alert. |
| Go online / pause / offline | `online` publishes a position; `pause` keeps the status but nulls coordinates; `offline` removes the row's coordinates and hides the rider. |
| TTL and staleness | Presence expires after `PRESENCE_TTL_SECONDS` (90) and is never trusted beyond `PRESENCE_MAX_AGE_SECONDS` (300). |
| Visibility mode | `approximate` snaps the published point to a grid of ~0.4 km; `hidden` publishes `position: null`. |
| Precision preference | `locationPrecisionKm` (0.4 / 1 / 2 / 5) controls the grid used for approximate discovery. |
| Sharing with contacts | Explicit, time-boxed (`minutes ≤ MAX_SHARE_MINUTES`), limited to chosen contacts that allow location, stored as one latest point, deleted on stop/expiry. |
| Revocation | `POST /safety/share/:id/stop` nulls coordinates immediately; the sweep expires anything past `share_until`. |
| Authorisation | Every read is scoped by session user id in SQL. There is no endpoint that returns another user's precise position: discovery returns the *rider's* published (possibly approximate) point to signed-in customers, and presence lookups are limited to conversation peers. |
| Scraping | Per-user rate limits on discovery, profiles and presence; blocking and sanctions filter server-side; no bulk or enumeration endpoints exist. |

---

## 8. Blocking, message requests and anti-harassment

* **Blocking** is mutual and server-enforced on discovery, profile reads, thread creation,
  message send and presence lookup.
* **Message requests** (`messageRequests`, default **on**): a first contact from a customer
  creates a conversation in `pending`. The recipient can accept or decline from the inbox;
  declining blocks re-opened requests from that sender for 30 days. The requester sees
  "waiting for approval" and cannot send more until accepted.
* **Intro limit**: in a pending conversation the requester can send exactly one message.
* **Rate limits**: conversation starts (20 / 10 min / user), messages (30 / min / user),
  reports, appeals, SOS (6 / hour), contact creation, verification codes, shares.
* **Message heuristics** (`messageRisk`) tag links, phone numbers, payment language,
  off-site contact pushes, shouting and promotional phrasing. They only annotate a risk
  signal for humans; they never block, hide or suspend.
* **Suspicious-account signals** (`refreshRiskFlags`, hourly): reported by multiple distinct
  people, blocked after contact, message volume, new-account burst, and **report farming**
  (many reports filed against many distinct accounts, or several dismissed reports). All of
  them are *signals for review*; none of them changes an account.

---

## 9. Reporting and fair investigation

Any signed-in person — regardless of gender, role or verification level — can report
harassment, threats, spam, fraud, impersonation, inappropriate content, discrimination,
location misuse, safety risk, **false/malicious reporting**, or "other".

### What a report does

1. Creates a case with a reference like `OR-2026-7F3K2Q`.
2. Auto-triage sets severity from the category: `threats` and `safety_risk` → `critical`
   (4 h review target), `location_misuse` / `impersonation` → `urgent` (24 h), everything else
   → `normal` (72 h).
3. **Nothing else.** No status change, no sanction, no visibility change, no notification to
   the accused (until a moderator decides the case warrants a response).

### Fairness rules enforced in code

1. A report never suspends, hides or restricts an account
   (`POST /reports` touches only the `reports`, `report_evidence` and `report_events` tables).
2. Duplicate reports about the same person within the same open case are refused (409) so a
   case is not drowned; extra detail goes into the case thread.
3. Credible threats are prioritised by severity, not by who filed them. There is no
   gender-based weighting anywhere.
4. Missing evidence is not grounds for dismissal: the case records what could and could not be
   verified.
5. The respondent is only told about a case once a moderator sends a notification, and gets a
   written opportunity to reply (with the reporter's identity withheld).
6. Complainant confidentiality: `report_events.visibility` is `internal | reporter |
   respondent | all`, and participants only ever receive events visible to them.
7. Every moderator action writes to `admin_audit` (including opening evidence).
8. Sanctions are proportionate, time-boxed and revocable: `warning`,
   `message_restriction`, `discovery_restriction`, `womenconnect_suspension`, `suspension`.
9. Each participant can appeal a resolution to a human; the decision and reasoning are logged.
10. Sanctions never change the rider's own availability switch — a discovery restriction
    hides a rider from *customers*, it does not log them out.

### Case lifecycle

```
open → triaged → investigating → awaiting_response → resolved_actioned | resolved_dismissed
                                                    ↳ appealed → (granted | denied)
```

Case detail in the console shows: the complaint, the reporter's reporting pattern, the
reported account's pattern (reporters, distinct reporters, active sanctions, verification
level), attachment metadata (content opens on demand and is audited), the full timeline, the
triage controls, the respondent request, the note composer with visibility, and the
resolution form.

---

## 10. Moderation console (RBAC + audit)

Access requires `role = 'admin'`; there is no moderator self-service signup. Sessions are the
same cookie sessions, with the same CSRF/origin checks.

| Tab | Contents |
| --- | --- |
| Cases | Filterable queue with severity, status, SLA overdue flag, evidence count, assignee. |
| Case detail | Everything listed in §9, plus resolve with sanctions. |
| Appeals | Open appeals with subject context; allow or uphold, both requiring a note. |
| Verification | Pending identity and eligibility reviews; masked references only. |
| Signals | Risk flags with score and factual detail; mark reviewed/dismissed. |
| Accounts | Search, presence *status* (never coordinates), open cases, active sanctions, suspend/reactivate. |
| Alerts | SOS events: who, when, status, deliveries succeeded — no coordinates. |
| Audit | Every moderation action with actor, target and note. |

Deliberate limitations: moderators cannot force presence, cannot read messages, cannot
change a rider's availability, and cannot see SOS/check-in positions. These are asserted in
`scripts/test-api.mjs`.

---

## 11. Data model (migration `0002_safety.sql`)

| Table | Purpose | Notable privacy properties |
| --- | --- | --- |
| `verifications` | One row per user + kind | masked reference only, no documents |
| `verification_events` | Append-only status history | actor role recorded |
| `verification_codes` | Hashed one-time codes | SHA-256 hash, 10 min TTL, attempt counter |
| `deliveries` | Outbox of every outbound message | masked destination, honest status |
| `trusted_contacts` | Private contact list | never exposed to other users or admins |
| `contact_challenges` | Hashed contact-confirmation codes | 10 min TTL, 5 attempts |
| `sos_events` | Alerts | latest position only, nulled on cancel/resolve |
| `safety_checkins` | Check-in timers | latest position only, nulled at end |
| `location_shares` | Time-boxed shares | latest position only, nulled on stop/expiry |
| `report_evidence` | Text/image attachments | size-capped, sha256 recorded |
| `report_events` | Case timeline + notes | per-audience visibility |
| `sanctions` | Proportionate restrictions | start/end, issuer, revocation |
| `appeals` | Appeals on sanctions, resolutions, verifications | decision + reasoning |
| `risk_flags` | Machine-generated signals | no message bodies, no coordinates |

`reports` gains additive columns (`case_ref`, `category`, `severity`, `case_status`,
`assignee_id`, `priority`, `respondent_*`, `slack_due_at`) with defaults, so the migration is
back-compatible with existing rows. Nothing is dropped or rewritten.

Deleting an account removes trusted contacts, alerts, check-ins, shares, verification records,
one-time codes, deliveries and risk flags, and scrubs the profile. Moderation history keeps the
now-anonymous user id so an investigation cannot be erased by deleting an account.

---

## 12. Extending safely

Before changing anything in this area, keep these invariants:

1. No endpoint may return another person's precise position, and none may return a position to
   an admin. `scripts/test-api.mjs` fails if you try.
2. Verification state is derived from `verificationSummary()` — do not read `status` directly
   elsewhere, or expiry checks will be missed.
3. Any new "risk" heuristic must produce a row in `risk_flags`, never an account change.
4. Any new sanction must go through `issueSanction()` so it is time-boxed, revocable and
   auditable.
5. Any new notification must go through `deliver()` so the delivery status is honest and
   visible to the user.
6. Any new user-facing safety copy must state what did *not* happen (no police contact, no
   guarantee, no proof of reading).

## 13. Known limitations

* No SMS/email provider is bundled; without `SAFETY_WEBHOOK_URL` contacts are not reached and
  the product says so. This is the single most important thing to configure before real use.
* No identity provider is bundled; identity review is manual (`VERIFICATION_PROVIDER=manual`).
* Background check-ins depend on the browser tab or a native wrapper; there is no push
  notification integration in this repository.
* Blocking is application-level, not network-level.
* Moderation quality depends on the operator's staffing; SLAs are recorded, not enforced.
* Evidence is stored in the application database (size-capped data URLs); a production
  deployment should move it to object storage with server-side encryption, which is not
  implemented here.
* There is no automated language/abuse classifier; the heuristics are deliberately simple and
  explainable.
