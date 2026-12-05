# Privacy design notes

For the user-facing policy see `/legal/privacy` in the app. This document is the engineering view:
what the code actually keeps, and why.

## Data inventory

| Store | Contents | Lifetime | Who can read it |
| --- | --- | --- | --- |
| `users` | name, email or phone, scrypt hash, avatar, city, role, status | until account deletion | the user; moderators (limited columns) |
| `rider_profiles` | vehicle, category, last-4 registration, area, bio, experience | until account deletion | the user; customers (subject to `show_profile_details`); moderators |
| `customer_profiles` | home area, short bio | until account deletion | the user; riders **only** if they share a conversation; moderators |
| `preferences` | all privacy/contact/notification switches | until account deletion | the user; the server (to enforce rules) |
| `presence` | current status, **only while online**: lat, lng, accuracy, source, expiry | overwritten every heartbeat; coordinates nulled on pause/offline | the user; customers via a privacy projection; **never** moderators |
| `blocks` | who blocked whom | until removed or account deletion | the blocker; the server |
| `reports` | reason, details, status, reviewer note | retained for moderation history | reporter (own reports), moderators |
| `favourites` | saved connections | until removed | the owner |
| `conversations`, `messages` | message bodies, timestamps, read receipts | until a participant deletes their account | the two participants |
| `notifications` | in-app alerts | 50 most recent shown; pruned by policy in future | the owner |
| `sessions` | sha256 of the cookie token, user agent, hashed IP | session lifetime | nobody (opaque) |
| `admin_audit` | moderator actions | indefinite (accountability) | moderators |
| `verifications` | kind, status, **masked reference** (`aadhaar ••••1234`), reviewer note, expiry | until account deletion or expiry | the owner (own record); moderators |
| `verification_codes`, `contact_challenges` | SHA-256 hashes of one-time codes | 10 minutes, deleted on use | nobody (opaque) |
| `trusted_contacts` | name, relationship, masked phone/email, notification switches | until revoked or account deletion | the owner only — never other users, never moderators |
| `sos_events`, `safety_checkins`, `location_shares` | **one latest position only**, timestamps, status, chosen contacts | coordinates nulled on cancel/stop/complete/resolve/expiry | the owner; moderators see the event **without** coordinates |
| `deliveries` | what was sent, masked destination, honest status, message body | operator retention policy | the owner (own log); moderators do not see it |
| `report_evidence` | optional text/image attachment, sha256 | moderation retention | the reporter and moderators (opening is audited) |
| `report_events` | case timeline, per-audience notes | moderation retention | participants, filtered by `visibility` |
| `sanctions`, `appeals` | restrictions, decisions, reasoning | moderation retention | the affected user and moderators |
| `risk_flags` | signal label, score, factual detail | until reviewed/dismissed | moderators only |

## Deliberately absent

- **No identity documents.** No scans, no photographs, no full document numbers — only a masked
  suffix and an opaque provider reference.
- **No gender inference.** Nothing derives gender from a name, photo, voice or model. WomenConnect
  eligibility is a voluntary declaration reviewed by a human, and the *reason* is never shown to
  other users.
- **No safety-data history**: alerts, check-ins and shares keep one latest position, wiped when the
  event ends. There is no trail to reconstruct where somebody went.
- **No location history table.** Nothing to subpoena, nothing to leak, no motion profiles.
- **No customer coordinates at rest.** They exist only inside a request that computes distances.
- **No analytics, no trackers, no third-party scripts.** The only outbound request the client can make
  is the optional OSM raster tile layer, which the user must enable and which is labelled.
- **No payment or fare data.** There is no payment system.

## Consent points

0. **Safety features are opt-in.** Nothing about SOS, check-ins, sharing, trusted contacts or
   WomenConnect happens until the person starts it. Being visible in WomenConnect is a separate
   switch from being online, and message-request approval is a setting, not a surprise.

1. **Account creation** — explicit acceptance of terms and privacy policy.
2. **Location** — riders choose Online (share), Pause (hidden), Offline (stop). The browser permission
   prompt is a second gate; if ignored, the UI offers a clearly labelled demo position instead.
3. **Discoverability** — a separate switch from being online, so a rider can keep a thread alive without
   being on the map.
4. **Contact rules** — who may start a conversation is a rider setting, enforced server-side.
5. **Search location** — customers can query with their device position or with a demo position; both
   are labelled.

## Right to erasure

`POST /api/account/delete` (password + typed confirmation) performs, in one transaction:

- `status = 'deleted'`, name → “Deleted user”, email → `deleted+<uuid>@invalid.openride` (freeing the
  original address), phone/avatar/city nulled;
- presence row set to `offline` with coordinates nulled;
- favourites removed;
- **trusted contacts, contact challenges, SOS events, check-ins, location shares, verification
  records and events, one-time codes, deliveries and risk flags deleted**;
- conversations returned to `active` so a declined/request state does not outlive the account;
- **all sessions deleted** (every device signed out).

Moderation records (`reports`, `sanctions`, `appeals`, `admin_audit`) keep the now-anonymous user
id: an investigation history must not be erasable by deleting an account, and it contains no
profile data after the scrub.

Messages remain, attributed to “Deleted user”, because the other participant's copy of a conversation
is their data too. This is stated in the policy.

## Threat notes

| Threat | Mitigation |
| --- | --- |
| Anonymous scraping of rider locations | Discovery requires an authenticated customer session; rate limited per user |
| Trilateration from approximate positions | Coordinates are snapped server-side **and** distance is computed from the snapped point, so repeated queries do not converge on the true position |
| Session theft via database dump | Only `sha256(token)` is stored |
| Harassment after blocking | Blocking removes the pair from discovery and disables messaging in both directions; blocked users are never notified |
| Moderator overreach | No coordinate columns in any admin query; no availability mutation route; audit log |
| Stale data exposure | Presence expires in 90 s; hard ceiling of 5 min; offline wipes |
