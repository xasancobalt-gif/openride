# Testing

OpenRide ships two automated suites plus a manual matrix. Both automated suites boot their own
instance and throw-away database, so they never touch your data.

```bash
npm run build
npm run test:api    # 102 checks — API, privacy, security, safety
npm run test:ui     # 47 checks — real browser (Playwright/Chromium) + screenshots
```

## 1. API suite (`scripts/test-api.mjs`)

Spawns `dist/server.mjs` on port 8799 with `data/test-api.db`, then exercises:

| Section | What is verified |
| --- | --- |
| Public surface | health, `/config` leaks no secrets, discovery requires auth, no location for anonymous callers |
| Role registration | rider + customer signup, last-4 registration storage, weak password rejection, duplicate email, riders must declare a vehicle, four-wheelers rejected |
| Session & roles | customer cannot publish presence, rider cannot use customer discovery, rider cannot read admin API, cross-origin POST blocked, form-encoded body rejected |
| Availability | online without coordinates rejected, online works, pause clears coordinates |
| Discovery & privacy | distance correctness, paused hidden, approximate snapping, hidden publishes no coordinates, category filters, offline disappears, stale presence expires, deleted account disappears |
| Messaging | conversation creation, both directions, unread counts, read receipts, third-party isolation, customer profile access rules, rider→rider blocked, `nobody` / `nearby_only` contact rules |
| Blocking & reporting | favourites add/remove, block hides rider, block stops messaging both ways, unblock restores, duplicate reports rejected, self-block/report rejected |
| Preferences | persistence and validation |
| Moderation | stats, **no coordinates in any admin payload**, no route can force online, queue, suspend revokes sessions, audit trail, admins cannot suspend admins |
| Abuse & hardening | login and message rate limits, oversized payload rejection, security headers, HttpOnly/SameSite cookie, logout invalidates a replayed cookie |
| Verification | Level 0 start, code-confirmed Level 1, masked-only identity submission, full document numbers rejected, pending duplicate rejected, moderator approval → Level 2, expiry evaluated at read time, rejection with reviewer note, appeal → granted restores the verification |
| WomenConnect | eligibility requires Level 2, pending eligibility is not visible, approval + opt-in appears in the filtered discovery, every returned rider is eligible, **honest empty state** (never substitutes), hiding takes effect immediately, suspension removes the rider **without touching availability** |
| Trusted contacts & SOS | masked destinations, code confirmation, per-owner privacy, activation timestamped, delivery statuses honest, duplicate activation deduped, admin sees the alert **without coordinates**, cancel wipes the position, works for riders too |
| Check-ins & sharing | heartbeat extends the deadline, completion wipes the position, a **missed check-in never creates an SOS**, sharing is opt-in, scoped, non-leaking and revocable, delivery log is honest |
| Cases & fairness | case reference format, a report changes nothing on the account, duplicate refused, respondent sees `404` until notified, triage/assign/notify/evidence (audited), respondent reply, resolution requires reasoning, warning only, appeal recorded and decided, report-farming signal surfaced without any automated action |
| Safety hardening | every safety endpoint requires auth, customers get `403` on moderation routes, stranger presence lookup `403`, blocked accounts cut off from threads/presence, account deletion removes safety data |

## 2. Browser suite (`scripts/test-ui.mjs`)

Seeds `data/test-ui.db`, starts the server on 8798, and drives Chromium with a granted geolocation
permission at Pune coordinates:

1. Landing renders (map artwork, non-negotiables), light/dark switch works.
2. Rider signs up through the form → lands on the dashboard → goes online with the **device** position
   → sees their own marker → pauses (coordinates cleared) → goes online again.
3. Customer signs up → live map loads → markers appear → cards show distances → marker click opens the
   profile preview → search narrows to the registered rider → profile page → starts a conversation.
4. Realtime: the rider sees the message, replies, and the customer's thread updates **without a
   reload**; the customer replies back.
5. Preferences persist across a reload; notification toggles and account controls exist.
6. Rider privacy: switch to approximate visibility and confirm it persists.
7. The customer's first message waits as a **request**; the rider accepts it from the inbox panel
   before the thread opens (anti-harassment default).
8. Moderator dashboard: sign-in, case queue, case detail (reporter pattern / reported account /
   timeline), accounts list, appeals and verification queues, alerts — all asserted to contain **no
   coordinate numbers** in the DOM.
9. Safety centre: reachable from the nav, overview states that alerts do not call emergency services,
   a trusted contact can be added, SOS countdown can be cancelled, an activated alert shows delivery
   status and can be cancelled.
10. Verification page: three levels with honest copy; a contact channel is verified end to end with
    the demo code.
11. Message requests: a pending request can be declined; the rider dashboard shows the safety and
    verification card.
12. Mobile (390×844): map, bottom nav and chat list are usable; the safety centre has no horizontal
    overflow and the SOS control keeps a ≥40 px touch target.
13. Unauthenticated visit to `/app/customer` redirects to `/login`.

Screenshots are written to `docs/screenshots/` on every run.

**Linux note:** Playwright's Chromium needs system libraries (`libnss3`, `libnspr4`, …). On a normal
desktop or CI image use `npx playwright install --with-deps chromium`. On a restricted container
without root, download the `.deb` packages, `dpkg-deb -x` them into a directory and run the suite with
`LD_LIBRARY_PATH` pointing at it.

## 3. Manual test matrix

Use two browsers (or a normal + private window) with the demo accounts.

| # | Check | Expected |
| --- | --- | --- |
| 1 | Register a rider with a motorcycle | Dashboard, vehicle details saved, registration reduced to last 4 |
| 2 | Register a customer | Map-first dashboard, no rider vehicle fields |
| 3 | Rider → Go online (allow location) | Status “Online — discoverable”, own marker, toast |
| 4 | Customer map, same area | Rider appears with distance; other seeded riders show a Demo badge |
| 5 | Rider → Pause | Rider disappears from the customer map within ~1 s; reload the rider page — coordinates are gone |
| 6 | Rider → Offline | Same, and the map preview no longer shows the radius ring |
| 7 | Rider sets visibility to “Approximate” | Customer marker moves to a nearby grid point; card shows “approx.” |
| 8 | Rider sets visibility to “Hidden” | Rider still listed (no marker), card says “position hidden” |
| 9 | Customer filters “Scooters” | Only scooter/moped/e-scooter cards and markers remain |
| 10 | Customer drags radius to 1 km | Distant riders drop out; count updates |
| 11 | Customer clicks marker | Profile preview card with Message / View profile |
| 12 | Customer sends a message | Rider's Alerts badge increments; the message appears in the rider inbox in realtime |
| 13 | Rider replies with the chat open in both windows | Appears instantly on both sides; “read” appears after opening |
| 14 | Rider sets “Who can contact me” to “Nobody” | A third customer account gets a clear refusal when starting a chat |
| 15 | Customer blocks the rider | Rider vanishes from the map and the thread becomes unavailable for both |
| 16 | Customer reports a rider | Appears in the moderator queue; a duplicate report is refused |
| 17 | Moderator suspends the rider | Rider is signed out immediately and cannot sign in; they disappear from discovery |
| 18 | Moderator opens Accounts | Presence shown as status/sharing only — no coordinates anywhere |
| 19 | Rider deletes the account | Signed out everywhere; profile anonymised; no longer discoverable |
| 20 | Mobile browser (or DevTools 390 px) | Bottom nav, map, cards and chat are all usable; nothing overlaps |
| 21 | Light and dark themes | Both readable on every screen; theme choice persists |
| 22 | Keyboard only | Tab reaches nav, filters, cards' actions, chat input; visible focus rings |
| 23 | SOS with GPS allowed | Confirm sheet names your contacts → countdown → alert opens with per-contact delivery status and a `tel:` link |
| 24 | SOS with location blocked | Alert still opens; UI says the position is unavailable; nothing is invented |
| 25 | SOS while an alert is open | Reopens the same alert instead of notifying contacts twice |
| 26 | Cancel an alert | Status becomes cancelled; the row in the database has no coordinates |
| 27 | Trusted contact without a gateway | Added contact shows “unverified”; the delivery log says “Not sent — no gateway configured” |
| 28 | Contact confirmation code | Status flips to verified after entering the code from the contact's phone |
| 29 | Check-in: let the window pass | Contacts get one factual note; **no SOS is created**; you can restart the timer |
| 30 | Start then stop a location share | The share disappears and the stored position is null |
| 31 | Verify an email/phone | Badge appears, level shows 1, the profile card in discovery shows “contact verified” |
| 32 | Submit identity with a full number | Rejected with a message telling you to send only the last four characters |
| 33 | WomenConnect filter in a city with no eligible riders | “No WomenConnect riders are available here” + an explicit “show all riders” — never a silent substitution |
| 34 | Rider hides from WomenConnect | Disappears from the filtered list, stays visible in the general list |
| 35 | Report someone with evidence | Case reference returned; the reported account is unchanged in Moderation → Accounts |
| 36 | Respondent view before notification | A direct request for the case returns 404 (no leak) |
| 37 | Moderator asks the respondent | Case appears under “Cases about me”; a written reply is accepted |
| 38 | Moderator resolves with a warning | Written reasoning required; sanction appears; the account is still active |
| 39 | Appeal a sanction | Appeal appears in the moderation queue; the decision and reasoning are visible afterwards |
| 40 | Resolve with no reasoning | Rejected by validation (400) |
| 41 | Block someone, then try to message them | Refused; they cannot reach you either; your profile returns 404 to them |
| 42 | Attempt to read another person's SOS | No endpoint exists; `/admin/sos-events` has no coordinates |
| 43 | Delete an account with a contact and an alert | Contacts, alerts, check-ins, shares and verification records are gone from the database |

## 4. Reporting failures

Include the suite name, the failing check, the seed/stamp id printed by the script, and (for UI)
the generated screenshot. Security issues: see [../SECURITY.md](../SECURITY.md).
