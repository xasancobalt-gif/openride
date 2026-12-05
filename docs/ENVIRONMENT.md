# Environment variables

Every setting is optional: OpenRide boots with sane defaults and **requires no secrets**.

| Variable | Default | Description |
| --- | --- | --- |
| `NODE_ENV` | `development` | `production` enables HSTS, static SPA serving (no Vite) and stricter cookies |
| `PORT` | `8787` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address. Keep `0.0.0.0` in containers |
| `DB_PATH` | `./data/openride.db` | SQLite file. Created (with its directory) on boot |
| `OPENRIDE_ROOT` | `process.cwd()` | Where `db/migrations`, `public/` and `dist/` live |
| `SESSION_TTL_DAYS` | `30` | Session cookie lifetime; sessions are also revoked on password change/suspension |
| `PRESENCE_TTL_SECONDS` | `90` | A rider's position expires from discovery after this long without a heartbeat |
| `PRESENCE_MAX_AGE_SECONDS` | `300` | Hard ceiling: presence older than this is never trusted, whatever `expires_at` says |
| `COOKIE_SECURE` | `NODE_ENV === 'production'` | Force the `Secure` cookie flag. Set `1` behind HTTPS |
| `TRUST_PROXY` | `1` | Trust `X-Forwarded-*` (needed for correct client IPs behind nginx/Paas) |
| `PUBLIC_URL` | – | Public origin, e.g. `https://ride.example.org`. Used by the CSRF origin allow-list when the proxy rewrites `Host` |
| `DEMO_MODE` | `1` | Allows `source: "demo"` presence and starts the demo rider simulator. **Set `0` in production** |
| `MAX_AVATAR_BYTES` | `300000` | Maximum avatar data-URL length accepted by the API |
| `RATE_LIMIT_DISABLED` | `0` | `1` disables rate limiting — tests only, never in production |
| `SAFETY_WEBHOOK_URL` | – | Outbound SMS/email gateway for SOS, check-ins, contact codes and verification codes. **Unset ⇒ nothing leaves the server and every delivery is recorded as `not_configured`.** See [INTEGRATIONS.md](INTEGRATIONS.md#1-outbound-delivery-gateway-sms--email) |
| `SAFETY_WEBHOOK_SECRET` | – | When set, each gateway request carries `X-OpenRide-Signature` (hex HMAC-SHA256 of the body) |
| `SAFETY_WEBHOOK_NAME` | `Configured gateway` | Human label shown in the UI and in the delivery log |
| `VERIFICATION_PROVIDER` | `manual` | `manual` = a moderator reviews identity references; `webhook` = forward to your provider adapter |
| `VERIFICATION_WEBHOOK_URL` | – | Provider adapter endpoint used when `VERIFICATION_PROVIDER=webhook` |
| `IDENTITY_VALID_MONTHS` | `24` | Validity of a passed identity review before re-verification. Expiry is evaluated at read time |
| `EMERGENCY_NUMBER` | `112` | Number offered as a `tel:` link in the SOS sheet. OpenRide never dials it |
| `FRAME_ANCESTORS` | `'self'` | CSP `frame-ancestors`. Set `"*"` only for a throw-away embedded demo |

## Safety integrations

The safety features run with **no** third-party services. Two boundaries are optional:

1. **Delivery gateway** — point `SAFETY_WEBHOOK_URL` at an endpoint that forwards the documented
   JSON payload to an SMS or email provider. Without it, SOS and check-in notifications are
   recorded with status `not_configured` and the UI says the contacts were not reached.
2. **Identity provider** — leave `VERIFICATION_PROVIDER=manual` (default) to have a moderator
   review masked references, or set `webhook` to forward submissions to an adapter.

Both payloads, retry/status semantics and the pre-production checklist are in
[docs/INTEGRATIONS.md](INTEGRATIONS.md).

## Notes

- `.env` is read from `OPENRIDE_ROOT` at boot (a tiny built-in loader; no `dotenv` dependency). Real
  environment variables always win over `.env`.
- Nothing in the codebase contains an API key. There is no map key, no payment key, no mail key.
- Changing `PRESENCE_TTL_SECONDS` does not invalidate existing rows; they simply expire on the next
  discovery query.

## Front-end notes

The client has no build-time secrets. Runtime configuration it needs (`demoMode`, `presenceTtlSeconds`,
basemap path) is served by `GET /api/config`.

## Embedding

`FRAME_ANCESTORS` sets the CSP `frame-ancestors` directive and the legacy `X-Frame-Options` header.
The default (`'self'`) prevents clickjacking — important here, because a framed page could trick a
rider into pressing “Go online”. Only set `FRAME_ANCESTORS="*"` for a disposable demo build.
