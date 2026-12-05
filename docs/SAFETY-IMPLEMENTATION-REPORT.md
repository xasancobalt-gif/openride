# WomenConnect & advanced safety system — implementation report

**Project:** OpenRide · **Scope:** the complete safety brief (WomenConnect, verification levels,
SOS, live-location privacy, anti-harassment, fair reporting, trusted contacts, check-ins, moderation,
documentation) · **Date:** 5 December 2026 · **Status:** implemented, tested, documented; one
operator-side integration (the messaging gateway) is required before SOS can actually reach people.

---

## 1. Summary

Everything in the brief is built into the existing OpenRide application. No feature was mocked, no
endpoint returns fabricated data, and no claim is made that the software cannot back up. The two
things that cannot live in a repository — an SMS/email provider and an identity provider — are
implemented as **documented boundaries** with a manual fallback that works today.

| | Before | Now |
| --- | --- | --- |
| Verification | none | Levels 0–3, masked references, human review, expiry, appeals |
| WomenConnect | none | Opt-in filter with private review and an honest empty state |
| Emergency | none | SOS on every screen with a cancellable countdown and delivery transparency |
| Location | presence only | + trusted contacts, time-boxed shares, check-ins, all revocable |
| Abuse | block + report | + message requests, per-user rate limits, risk signals, blocking on every surface |
| Moderation | reports queue | + cases with SLA, evidence, right of reply, sanctions, appeals, verification queue, audit |
| Tests | 59 API / 33 browser | **102 API / 47 browser**, all passing |
| Data rights | delete only | + machine-readable export (`GET /account/export`, "Download my data") |

Nothing that already worked was rebuilt. The theme, map, chat, discovery, preferences and moderation
flows behave exactly as before; the safety work is additive at the schema, API and UI level.

---

## 2. What was built, by phase

### Phase 1 — inspection
Read the existing code before writing any: schema, routes, security layer, client stores. Recorded
the invariants that a safety patch must not break (no admin access to coordinates, no server-side
availability control, additive migrations, honest demo labelling).

### Phase 2 — schema and security model
`db/migrations/0002_safety.sql` (317 lines, additive): `verifications`, `verification_events`,
`verification_codes`, `deliveries`, `trusted_contacts`, `contact_challenges`, `sos_events`,
`safety_checkins`, `location_shares`, `report_evidence`, `report_events`, `sanctions`, `appeals`,
`risk_flags`, plus defaulted columns on `preferences`, `conversations`, `reports` and `admin_audit`.
Mirrored into `db/schema.postgres.sql` with PG types, `IF NOT EXISTS` idempotency and explanatory
comments.

Design rules encoded in the schema rather than in prose:

* no document column exists — only `masked_ref` and an opaque `provider_ref`;
* alerts, check-ins and shares hold **one latest position**, nulled when the event ends;
* `deliveries` carries an explicit `not_configured` state, so "we did not reach your contacts" is a
  statement the system can make;
* every moderation action is attributable (`issued_by`, `reviewer_id`, `decided_by`, audit rows).

### Phase 3 — WomenConnect and verification
`src/server/safety/verification.ts` (levels, masked submission, provider adapter, expiry),
`routes/verification.ts`, `routes/discovery.ts` (filter), and the client's `/app/verify` page with
the three level cards, code modal, identity form, eligibility attestation, appeals and history.
Verification state is derived, never read raw, so expiry is applied in one place — and the
WomenConnect SQL repeats the check so a lapsed verification cannot keep a rider in the filtered list.

### Phase 4 — location privacy and safety controls
Trusted contacts (private, code-verified, per-contact switches), time-boxed location shares,
check-ins, and hardened presence reads. `GET /presence/:userId` is now conversation-peers-only,
blocked-pair-aware and rate limited; `GET /riders/:id` is rate limited; sharing stops delete the
stored position immediately.

### Phase 5 — SOS and trusted contacts
`routes/safety.ts` (alerts, deliveries, check-ins, shares, delivery log) with
`src/server/safety/delivery.ts` (honest outbox + HMAC-signed webhook). The client has one component,
`SosLauncher`, mounted in the app shell for both roles: always visible, ≥44 px, 5-second cancellable
countdown, live per-contact delivery status, explicit "we have not contacted emergency services"
copy, `tel:` link to the local number, honest GPS-failure handling, and a cancel path that dismisses
the sheet completely.

### Phase 6 — blocking, reporting and fair investigation
Blocking is enforced on discovery, profiles, thread creation, message send and presence. Message
requests (default **on**) gate first contact: one introduction, then the recipient decides.
`routes/reports.ts` implements cases with `OR-YYYY-XXXXXX` references, category + severity triage
(4 h / 24 h / 72 h), evidence, respondent notification and reply, written resolutions, sanctions and
appeals — with the ten fairness rules encoded as behaviour, not promises.

### Phase 7 — moderation console
`pages/Admin.tsx` rewritten around seven tabs: cases (with full detail: complaint, both parties'
patterns, evidence metadata with audited access, timeline, triage, respondent request, notes with
visibility, resolution), appeals, verification review, risk signals, accounts, emergency alerts
(no coordinates) and the audit log.

### Phase 8 — tests and mobile
`scripts/test-api.mjs` grew from 59 to **102** checks across four new sections (verification/WomenConnect,
contacts/SOS/check-ins, reporting/fairness, hardening) and `scripts/test-ui.mjs` from 33 to **47**,
including a phone viewport check for the safety centre (touch target and no horizontal overflow).
Both suites pass; `tsc --noEmit` is clean; production build succeeds.

### Phase 9 — documentation
[SAFETY.md](SAFETY.md) (the full design, with the "what we do not claim" table first),
[INTEGRATIONS.md](INTEGRATIONS.md) (the two boundaries, payloads, and what remains to configure),
plus updates to README, API, ARCHITECTURE, PRIVACY, SECURITY, TESTING, DEPLOYMENT, `.env.example`
and the in-app safety page.

---

## 3. Decisions worth arguing about

**Message requests default to ON.** A rider's first contact from a stranger waits for approval.
This slows the discovery→chat funnel deliberately: cold outreach is where harassment starts, and the
UI makes accepting one tap. It is a setting, not a cage.

**Verification expires and is evaluated at read time, not by a nightly job.** A lapsed review stops
counting in the same request, including inside the WomenConnect filter.

**Level 1 requires a confirmed contact channel.** A brand-new account is Level 0. It is a small
departure from "everyone is Level 1" and it is the honest reading of "verified email or phone".

**SOS does not try to be three things.** It alerts your own contacts, tells you exactly what left the
server, and points you at the emergency number. Building a fake "police notified" banner would have
been worse than building nothing.

**Sanctions do not touch availability.** A discovery restriction hides a rider from customers; it
does not log them out or flip their switch. That keeps "the rider decides when to be visible" true
even under moderation.

**Evidence, messages and positions are separate.** Moderators can open evidence (audited) but cannot
read conversations or positions. Each gap is a deliberate limit, listed in SAFETY.md §10.

**The safety data is deleted, the investigation history is not.** Deleting an account removes
contacts, alerts, check-ins, shares, verification records and codes — but reports, sanctions, appeals
and audit rows keep an anonymous user id, so moderating is not defeatable by deleting an account.

---

## 4. Vulnerabilities found and fixed during this work

Each was found by writing the test that should have passed, then fixing the code.

| # | Issue | Impact | Fix |
| --- | --- | --- | --- |
| 1 | `GET /reports/against-me` and `GET /reports/context` were registered **after** `GET /reports/:id` | Express matched `:id` first, so both routes returned `404` — a silent feature break for respondents | Routes reordered ahead of the parameterised one |
| 2 | Verification expiry was only applied by the hourly sweep | A lapsed identity review kept counting for up to an hour, **and** the WomenConnect discovery filter never checked expiry at all | Read-time `isCurrent()`; expiry also repeated in the discovery SQL; sweep retained for the audit trail |
| 3 | Account deletion left trusted contacts, SOS events, check-ins, shares, verification records and codes behind (FK cascade never fires when the user row is kept) | Personal safety data surviving "deletion" | Explicit deletes added to the deletion path, asserted by a test |
| 4 | `GET /presence/:userId` answered for any account, riders included | Account-activity enumeration by any signed-in user | Conversation peers only + block check + per-user rate limit |
| 5 | `GET /riders/:id` had no rate limit | Profile scraping | Per-user bucket (120 / 5 min) |
| 6 | Check-in "complete" only restarted the timer, leaving the `completed` state dead and the user unable to end a check-in without cancelling | Confusing lifecycle; a stale check-in could keep notifying | `heartbeat` (I am fine) and `complete` (arrived, ends and wipes position) are now distinct, with the UI offering both |
| 7 | Cancelling the SOS countdown left the sheet open on the confirmation screen | Under stress, a user could re-trigger an alert or feel stuck | Countdown cancel now dismisses the sheet and confirms nothing was sent |
| 8 | Long modals clipped their header and hid the primary action on small screens | Case detail and resolve forms unusable on a phone | Modal is a bounded flex column: fixed header, scrollable body, pinned footer |
| 9 | `admin` case list changed shape and broke the legacy `/admin/reports` contract | Old clients/tests would break | Both keys returned; `/admin/reports` kept as an alias |

---

## 5. Tests

```
npm run build && npm run test:api      →  102/102 checks passed
npm run build:client && npm run test:ui →  47/47 checks passed
npx tsc --noEmit                        →  clean
```

New API coverage (sections 11–14): Level 0→1 via a real code, masked-only identity submission, full
document numbers rejected, duplicate pending submission rejected, moderator approval to Level 2,
**expiry at read time**, rejection note, appeal → granted appeal restores the verification,
WomenConnect gate (identity required), pending eligibility invisible, approval + opt-in appears in the
filtered list, every filtered rider is eligible, **honest empty state with no substitution**, hide
takes effect immediately, WomenConnect suspension removes the rider without touching availability,
trusted contacts masked and code-verified, contact privacy between accounts, SOS timestamped with
honest delivery statuses, duplicate activation deduped, **admin sees the alert without coordinates**,
cancel wipes the position, SOS works for riders, check-in heartbeat/complete/stop, **missed check-in
never creates an SOS**, share scoped and revocable with the position deleted, delivery log honest,
case reference format, **a report changes nothing on the account**, duplicate refused, respondent
`404` until notified, triaged/assigned/notified, evidence access audited, respondent reply,
resolution requires reasoning, warning does not lock the account, sanction appeal recorded and
decided, report-farming signal surfaced with no automated action, every safety endpoint requires
auth, customers get `403` on moderation routes, stranger presence `403`, blocked pairs cut off,
export contains no coordinates and masked destinations, deletion removes safety data.

New browser coverage: safety centre reachable and honest about emergency services, trusted contact
added through the UI, SOS countdown cancelled, alert activated with delivery status then cancelled,
verification page copy, contact channel verified end to end, first contact gated by a request and
accepted by the rider, rider safety card, moderation case queue and detail (reporter/reported/timeline,
no coordinates in the DOM), appeals and verification queues, phone layout with the SOS touch target.

**Manual verification** was also done against the seeded demo instance with all three roles,
including the screenshots in `docs/screenshots/30-…44-…`.

---

## 6. Remaining work (honest list)

Nothing in the brief is unimplemented, but these are the gaps I would close before calling an
instance production-ready:

1. **Configure the delivery gateway.** Without `SAFETY_WEBHOOK_URL` nobody's contacts are reached.
   Payload and signing: [INTEGRATIONS.md](INTEGRATIONS.md). In India, DLT template registration for
   transactional SMS is required first.
2. **Staff the moderation queue.** SLAs are recorded and flagged but nothing pages a human. There is
   no second-reviewer workflow for appeals beyond "a different moderator should decide" — a second
   pair of eyes is a staffing policy, not yet a software constraint.
3. **Evidence storage.** Attachments are size-capped data URLs in the application database. Move to
   object storage with server-side encryption and per-object audit.
4. **Push notifications.** Check-in reminders depend on the tab being open; a native wrapper or Web
   Push would make them reliable. The limitation is stated in the UI.
5. **Retention policy plumbing.** `deliveries`, `report_evidence` and `admin_audit` grow without a
   built-in pruner. Values are documented; the cron job is not written.
6. **Postgres adapter.** The schema is translated, the `pg` adapter itself is not implemented; the
   reference deployment is SQLite.
7. **Accessibility audit with assistive technology.** The new pages use semantic roles, labels and
   focus rings, and the mobile checks pass, but a screen-reader pass by a person is still owed —
   especially for the SOS flow, where clarity matters most.
8. **Localisation.** All safety copy is English. Marathi/Hindi strings for SOS and check-ins are the
   obvious next step for this market.
9. **Provider-backed identity review** if an operator wants automatic decisions; the manual path
   works today and keeps a human in the loop.

---

## 7. Deployment requirements

* `npm run migrate` applies `0002` additively — no existing row is rewritten, and
  `women_connect_visible` defaults to off, so nobody becomes discoverable by upgrading.
* Required before real use: `SAFETY_WEBHOOK_URL` (+ secret), `EMERGENCY_NUMBER` for the country,
  `DEMO_MODE=0`, `COOKIE_SECURE=1` behind HTTPS, and a moderator account.
* Recommended: decide retention for `deliveries` / `report_evidence` / `admin_audit`, and agree a
  review SLA with the people who will staff the queue.
* Full checklist: [INTEGRATIONS.md §5](INTEGRATIONS.md#5-checklist-before-calling-an-instance-production-ready).

Demo credentials on the seeded instance: rider `rider.demo@openride.dev`, customer
`customer.demo@openride.dev` (`OpenRideDemo123`), moderator `admin@openride.dev`
(`OpenRideAdmin123`). The moderator account has three cases, an appeal and a pending verification
request waiting.

---

## 8. Known limitations (repeat, on purpose)

* Verification is **not** a background check, a criminal-record check or a safety guarantee.
* OpenRide **cannot** contact police, ambulance or any emergency service.
* A missed check-in is **not** proof of an emergency and never raises an SOS.
* Blocking is application-level; a new account is a new account.
* Gender is never inferred. WomenConnect is voluntary and human-reviewed.
* Gateway failures are reported as failures. When in doubt, the product says less, not more.

These are stated in the app (SOS sheet, verification page, safety page), in the README and in
[SAFETY.md](SAFETY.md). If a future change makes any of them untrue, that is a regression.

---

## 9. Files of record

| Path | Contents |
| --- | --- |
| `db/migrations/0002_safety.sql`, `db/schema.postgres.sql` | Schema (SQLite + PostgreSQL) |
| `src/server/safety/{delivery,enforcement,verification,risk}.ts` | Safety domain logic |
| `src/server/routes/{safety,verification,reports,admin,discovery,chat}.ts` | HTTP surface |
| `src/client/pages/{Safety,Verify,Admin,Settings}.tsx`, `components/{SosLauncher,VerificationBadges,ReportDialog}.tsx` | UI |
| `scripts/{test-api,test-ui,seed}.mjs` | Tests and demo data |
| `docs/{SAFETY,INTEGRATIONS,API,PRIVACY,SECURITY,TESTING,DEPLOYMENT,ARCHITECTURE}.md` | Documentation |
| `docs/screenshots/15-…44-…` | Screens from the test run and the manual pass |
