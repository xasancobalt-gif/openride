# Integration boundaries

OpenRide runs with **zero external services**. That is a feature: the reference deployment
starts with `npm start` and a SQLite file, and every safety feature degrades with an honest
message instead of a silent failure.

Two integrations cannot be shipped in-tree, because they need an account, money, secrets and a
data-processing agreement with the operator: **outbound messaging** (SMS/email) and
**identity verification**. This page is the contract for both. Every other integration point
(the map, the basemap) is described in [THIRD_PARTY.md](THIRD_PARTY.md).

> Nothing here is required for the application to boot. When unset, the UI says exactly what
> did not happen — "Not sent — no gateway configured", "Manual moderator review".

---

## 1. Outbound delivery gateway (SMS / email)

**Why it matters:** SOS alerts, check-in notifications and contact-confirmation codes leave the
server through this one HTTP endpoint. Without it, contacts are **not** reached.

### Configuration

| Variable | Meaning |
| --- | --- |
| `SAFETY_WEBHOOK_URL` | HTTPS endpoint that accepts the JSON payload below |
| `SAFETY_WEBHOOK_SECRET` | Optional shared secret; when set, every request carries `X-OpenRide-Signature: <hex HMAC-SHA256 of the raw body>` |
| `SAFETY_WEBHOOK_NAME` | Human label shown in the UI ("MSG91", "Postmark", …) |

### Request

`POST {SAFETY_WEBHOOK_URL}` · `Content-Type: application/json` · 8 s timeout ·
`User-Agent: OpenRide-Safety/1.0`

```json
{
  "id": "5d1f…",                 // deliveries.id — use for idempotency
  "channel": "sms",             // sms | email
  "template": "sos",            // sos | sos_cancelled | checkin | checkin_missed | contact_verification | verification_code | case_update
  "to": "+919812345670",        // full destination, only ever sent here
  "subject": null,              // set for email
  "body": "EMERGENCY ALERT from …",
  "createdAt": "2026-12-05T16:42:12.000Z",
  "meta": { "sosEventId": "…", "checkinId": null, "reportId": null }
}
```

### Response

* `2xx` → the delivery row becomes `sent` (meaning *handed to the gateway*, not *read*).
* Anything else → `failed`, with `error: "gateway returned 500"`.
* Timeout/unreachable → `failed` with `gateway timed out` / `gateway unreachable`.

The gateway is responsible for the actual provider call, retries and delivery receipts. If you
want receipts, poll your provider and reconcile on `deliveries.id`; OpenRide does not claim
receipt confirmation it has not received.

### What remains to be configured for a real deployment

1. Create an account with an SMS/email provider (in India: MSG91, Kaleyra, Twilio, AWS SNS,
   or an SMTP relay such as SES/Postmark for email). DLT registration is required for
   transactional SMS templates in India — register the SOS and check-in templates before
   going live.
2. Deploy a small gateway service (10–30 lines) that receives the payload and calls the
   provider, or point the URL at your provider's own webhook if it accepts this shape.
3. Set `SAFETY_WEBHOOK_URL`, `SAFETY_WEBHOOK_SECRET`, `SAFETY_WEBHOOK_NAME`.
4. Verify: `GET /api/safety` returns `delivery.configured: true` and the label; raise a test
   alert with a test contact and confirm the row in `Safety → Notification delivery log`
   says `sent` with your provider name.
5. Decide retention for the `deliveries` table (it contains message bodies and masked
   destinations).

### Rules the gateway must respect

* Never log full destinations in plaintext beyond what the provider needs.
* Treat `body` as personal data: it names the person, the time and (if authorised) a map link.
* Do not reply to the sender; the endpoint is one-way.
* If you change the payload shape, change `deliver()` in `src/server/safety/delivery.ts` and
  this document together.

---

## 2. Identity & eligibility verification provider

**Default: `VERIFICATION_PROVIDER=manual`.** A human moderator reviews the masked reference in
**Moderation → Verification**, and the account owner can appeal. This is a complete, working
flow: it needs no third party and no document upload.

| Variable | Meaning |
| --- | --- |
| `VERIFICATION_PROVIDER` | `manual` (default) or `webhook` |
| `VERIFICATION_WEBHOOK_URL` | Provider adapter endpoint used when `webhook` |
| `IDENTITY_VALID_MONTHS` | Validity of a passed identity review, in months (default 24) |

### Request (only when `webhook`)

```json
{
  "userId": "…",
  "kind": "identity",            // identity | womenconnect
  "documentType": "aadhaar",     // driving_licence | aadhaar | passport | voter_id | other
  "last4": "1234",               // the last four characters only
  "requestedAt": "2026-12-05T16:42:12.000Z"
}
```

For `womenconnect` the payload carries the applicant's `attestation` text (their own words).

### Response

```json
{ "reference": "provider-side-id", "decision": "verified" }
```

`decision` may be `verified`, `rejected` or omitted. When omitted (the normal case for a
document-review provider), the record stays `pending` and a moderator must decide — **the
provider never silently grants a level**. The adapter's `reference` is stored as an opaque
`provider_ref`; the masked reference stays the only human-readable artefact.

### What remains to be configured for a real deployment

1. Contract with a KYC/identity provider that supports **verification without document
   retention** (or with a documented retention policy you accept). Ask specifically what they
   store, where, and for how long.
2. Never send images or full numbers from OpenRide — the codebase has no code path that
   accepts them. If your provider requires a document upload, host that upload on the
   provider's own domain and keep OpenRide to the decision + reference.
3. Set `VERIFICATION_PROVIDER=webhook` and `VERIFICATION_WEBHOOK_URL`.
4. Keep the manual review queue enabled for appeals: `manual` decisions and provider decisions
   go through the same `reviewVerification()` path.

### What OpenRide will never do

* Store, transmit or log an identity document, an image of one, or a full document number.
* Infer gender, age, caste, religion or any other protected attribute from a name, photo,
  voice or model output. Eligibility is a private, human-reviewed attestation.
* Treat a passed verification as a safety or background-check guarantee.

---

## 3. Emergency services

**There is no integration, and none is planned in this repository.**

An SOS notifies the person's own trusted contacts. It does not call the police, an ambulance
or any emergency dispatch service. The UI shows a `tel:` link to the local emergency number
(`EMERGENCY_NUMBER`, default `112` for India) that the person must press themselves.

If an operator contracts a real emergency-dispatch integration, it must:

1. be reflected in `GET /api/safety` → `emergency.integrations` (currently all `false`), so the
   UI can stop saying "we have not contacted anyone";
2. be auditable (who was called, when, with what reference);
3. keep working when the integration is down — the alert itself must never depend on it;
4. update the copy in `SosLauncher.tsx` and this document in the same change.

---

## 4. Map tiles

The map is rendered from a bundled OpenStreetMap extract (`public/basemap.json`) and needs no
network. An optional live raster layer uses `tile.openstreetmap.org` and is off by default.
See [THIRD_PARTY.md](THIRD_PARTY.md) for attribution and rate-limit rules.

---

## 5. Checklist before calling an instance production-ready

- [ ] `SAFETY_WEBHOOK_URL` configured and a test SOS delivered end to end
- [ ] `SAFETY_WEBHOOK_SECRET` set; gateway verifies the signature
- [ ] `EMERGENCY_NUMBER` set for the operating country
- [ ] `DEMO_MODE=0` (no demo riders, no demo codes)
- [ ] `COOKIE_SECURE=1`, HTTPS terminated in front of the app
- [ ] A moderator account exists, with a second reviewer for appeals
- [ ] Retention policy decided for `deliveries`, `report_evidence`, `admin_audit`
- [ ] `IDENTITY_VALID_MONTHS` and the manual review SLA agreed with the moderation team
- [ ] The safety limitations in [SAFETY.md](SAFETY.md) accepted and published to users
