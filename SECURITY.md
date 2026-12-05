# Security policy

## Reporting a vulnerability

**Please do not open a public issue for security problems.**

- Email: `security@openride.dev` (replace with your instance's security contact when self-hosting)
- Or use GitHub's private "Report a vulnerability" advisory flow.
- PGP key on request.

Include: affected version/commit, a reproduction (request/response or screenshot), impact, and whether
you want credit. We aim to acknowledge within **72 hours** and to ship a fix or mitigation within
**14 days** for high-severity issues. We will coordinate disclosure with you and credit you unless you
prefer to stay anonymous.

## Scope

In scope: this repository's server (`src/server/**`), client (`src/client/**`), migrations, scripts,
and the default deployment configuration.

Out of scope: vulnerabilities in dependencies that have no exploitable path here (report upstream),
social engineering, physical access, denial of service via massive traffic (rate limits are a
mitigation, not a guarantee), and anything requiring a compromised user device.

## Security model in brief

| Control | Implementation |
| --- | --- |
| Password storage | scrypt (N=16384, r=8, p=1, 64-byte digest), per-user salt, timing-safe verification, dummy-hash burn for unknown users to prevent enumeration |
| Session handling | 32-byte random token in an `HttpOnly`, `SameSite=Lax`, `Secure`-when-HTTPS cookie; only `sha256(token)` stored; full revocation on password change, suspension and deletion |
| CSRF | SameSite cookie + `Origin` allow-list + JSON-only request bodies |
| Authorisation | Every route declares its roles; conversations and profiles are checked for object-level membership; blocked relations return `404` to avoid leaking existence |
| Input validation | Zod at every mutating boundary; 1 MB JSON cap; avatar MIME/shape/size checks; message length caps |
| Rate limiting | Login 12/15 min (IP + identifier), signup 20/h, messages 30/min, discovery 180/5 min, reports 10/h, moderation 300/5 min |
| Location privacy | Auth required for all discovery; server-side snapping for approximate mode (distance computed from the snapped point); hidden mode → no coordinates; customers' coordinates never persisted |
| Location expiry | 90 s TTL refreshed by heartbeat; 5 min hard ceiling; pause/offline delete coordinates |
| Admin boundaries | No admin endpoint selects coordinates; no endpoint changes availability; every moderation action is audited |
| Headers | `X-Content-Type-Options`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy` (geolocation limited to self), COOP, HSTS in production |
| Data minimisation | No location history, no analytics, no third-party trackers, no payment data |

## Safety-system specifics

| Control | Implementation |
| --- | --- |
| Verification documents | Never stored, never transmitted. The API accepts `{documentType, last4}` and persists a masked string. Larger inputs fail validation |
| Verification expiry | Evaluated at read time (`verificationSummary`), repeated in the WomenConnect discovery SQL, and swept hourly for the audit trail |
| One-time codes | SHA-256 hashes only, 10-minute TTL, attempt counters, single use |
| Trusted contacts | Private to the owner; masked destinations in every response; never exposed to other users or moderators |
| SOS / check-in / share positions | One latest point per record; nulled on cancel, stop, resolve or expiry. **No endpoint returns them to an administrator** |
| Location authorisation | Every query is scoped by the session user id; presence lookups are restricted to conversation peers and blocked pairs get `404` |
| Reports | A report writes only to `reports`, `report_evidence` and `report_events` — it cannot change an account |
| Respondent visibility | `404` until a moderator notifies the respondent; the reporter's identity is never included in their view |
| Evidence access | Requires `admin`; every open is written to `admin_audit` |
| Sanctions | Time-boxed, revocable, issued through one function, always audited, never gender-weighted |
| Rate limits | Per user on conversation start, messages, reports, appeals, SOS, contacts, verification codes and location shares; per IP on auth |
| Enumeration | No bulk safety endpoints; `/presence/:userId` is limited to conversation peers; profile and discovery reads are rate limited |
| Account deletion | Trusted contacts, alerts, check-ins, shares, verification records, codes, deliveries and risk flags are deleted; profile PII scrubbed; sessions revoked |

### Deliberate non-capabilities

OpenRide cannot call emergency services, cannot infer gender, cannot run a background check and
cannot verify that a message was read. Any patch that starts claiming otherwise is a bug.

## Things operators must do

1. Serve over HTTPS and set `COOKIE_SECURE=1`.
2. Set `DEMO_MODE=0` and do not load demo data into a production database.
3. Keep the SQLite file (and backups) on an encrypted volume with restrictive permissions.
4. Replace the template legal pages with reviewed documents and a real grievance contact.
5. Update dependencies (`npm audit`, Dependabot) and re-run `npm run test:api`.
6. If you front OpenRide with a proxy, forward `X-Forwarded-For` and keep `TRUST_PROXY=1` accurate,
   otherwise rate limits key on the proxy's IP.

## Known, accepted limitations

* **No delivery gateway is bundled.** Without `SAFETY_WEBHOOK_URL`, contacts are not reached; the
  product reports that instead of pretending. Configuring one is a hard requirement before real
  use of SOS or check-ins.
* **Blocking is application-level.** A determined person can register a new account; reporting,
  device-independent rate limits and moderation are the only defences.
* **Moderation is human.** SLAs are recorded and surfaced, not enforced by the software.
* **Evidence is stored in the application database** as size-capped data URLs. Object storage with
  server-side encryption is not implemented.

- **Self-declared identity.** OpenRide performs no licence, insurance or identity verification.
  Discovery is not vetting; the safety page says so plainly.
- **Client-reported location.** A malicious client can send a position that is not theirs. If this
  matters for your deployment, add server-side plausibility checks (reverse geocoding against the
  registered city, IP-geolocation cross-check, jump-speed limits).
- **In-process rate limiting.** Resets on restart and is per-instance. Use Redis for multi-node setups.
- **No password reset flow yet.** Operators can reset a password directly in the database; a reset
  token flow is a welcome contribution (it needs an SMTP relay).
