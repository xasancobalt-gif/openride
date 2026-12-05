# Contributing to OpenRide

Thank you for helping. OpenRide touches people's location data and their physical safety, so we hold
contributions to a high standard on privacy and clarity — not on ceremony.

## Getting set up

```bash
git clone https://github.com/xasancobalt-gif/openride.git
cd openride
npm install
cp .env.example .env      # NODE_ENV=development
npm run migrate
npm run seed
npm run dev               # http://localhost:8787 (single port, HMR)
```

Node 20+ is required. There is no database server to install.

## Before you open a pull request

```bash
npx tsc --noEmit        # types must be clean
npm run build           # client + server must build
npm run test:api        # 59 checks must pass
npm run test:ui         # 33 browser checks (needs Chromium: npx playwright install chromium)
```

Add a test for the behaviour you changed. Tests live in `scripts/test-api.mjs` and
`scripts/test-ui.mjs`; both are plain Node scripts with a tiny assert harness, deliberately
dependency-light.

## Ground rules that are not negotiable

These are the product's identity. A PR that breaks one will be declined regardless of quality:

1. **No booking, dispatch, acceptance, pricing or payment features.** Ever. Not "just a fare estimate",
   not "just a suggested contribution", not a booking confirmation screen.
2. **Riders own their availability.** Nothing — including moderation — may put a rider online or keep
   them online against their choice.
3. **Location is ephemeral.** No history tables, no trails, no “last known position” caches, no
   analytics on coordinates.
4. **Customers' coordinates are never stored or shared.** They are a query parameter, not data.
5. **Moderators never see coordinates.** Admin projections must not include `lat`/`lng`.
6. **Two-wheelers only.** Vehicle validation must reject four-wheelers.
7. **Two distinct experiences.** Do not merge the rider and customer dashboards.
8. **No new paid service in the default path.** The app must keep working with zero API keys.
9. **No secrets in the repo.** Configuration is environment-driven.

## Code style

- TypeScript strict, no `any` in new server code.
- Server: thin routes, validation with Zod, SQL through the `q` helpers, no string-built SQL.
- Client: small components, design tokens from `styles/app.css` (no hard-coded hex in components),
  accessible controls (labels, roles, focus rings, `prefers-reduced-motion` respected).
- Comments explain *why*, not *what*. If a decision is subtle — especially around privacy — write it down.

## Commit messages

Conventional-ish and scoped: `feat(map): cluster markers above zoom 15`, `fix(chat): clear unread on
open`, `docs: add Postgres migration notes`. One logical change per commit.

## Good first issues

- Basemap extract + labels for another city (the script takes a bbox).
- i18n scaffolding and Marathi/Hindi translations for the customer journey.
- A password-reset flow (token table + SMTP adapter, disabled by default).
- Postgres adapter for `src/server/db.ts` (keep the `q` surface identical).
- WebSocket transport behind a flag, alongside the SSE hub.
- Accessibility audit: screen-reader pass over the map and chat.

## Review process

1. A maintainer reviews within ~7 days.
2. Privacy- or security-relevant changes need a second review and a note in the PR about what data
   moves where.
3. Squash-merge with a descriptive message.

## Licence

By contributing you agree your work is licensed under the **AGPL-3.0-or-later**, the project's licence.
