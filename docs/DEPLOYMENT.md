# Deployment

OpenRide is a single Node process plus a SQLite file. That makes deployment boring, which is good.

## 0. Before you go live

1. **Regenerate the basemap for your city** (the bundled one is Pune):
   ```bash
   node scripts/build-basemap.mjs --bbox "south,west,north,east"
   ```
   Keep it under ~1 MB so it stays a fast first paint.
2. **Turn demo data off**: `DEMO_MODE=0`, and do not run `npm run seed` against the production database.
3. **Set `COOKIE_SECURE=1`** and serve over HTTPS.
4. **Read the legal pages** (`/legal/terms`, `/legal/privacy`, `/legal/safety`) and replace the template
   with your own reviewed documents, including your entity name and grievance officer.
5. **Create your moderator account** deliberately — see §5.
6. **Back up `data/openride.db`** (see §6).

## 1. Plain VPS / bare metal (systemd + nginx)

```bash
# as a deployment user
git clone https://github.com/xasancobalt-gif/openride.git /srv/openride
cd /srv/openride
npm ci --omit=dev || npm install --omit=dev
cp .env.example .env
# edit .env: NODE_ENV=production, COOKIE_SECURE=1, DEMO_MODE=0, DB_PATH=/var/lib/openride/openride.db
npm run build
npm run migrate     # applies 0001 then 0002 (safety) — additive, safe on an existing database
```

### Safety features go live with one extra step

The safety system (SOS, check-ins, verification, WomenConnect, cases) runs with **no third-party
service**, but two integrations decide whether it can actually reach people:

```bash
# .env — optional, and the app tells the truth when they are unset
SAFETY_WEBHOOK_URL=https://gateway.internal/openride/dispatch
SAFETY_WEBHOOK_SECRET=<long random string>
SAFETY_WEBHOOK_NAME=MSG91
EMERGENCY_NUMBER=112
VERIFICATION_PROVIDER=manual          # or 'webhook' with VERIFICATION_WEBHOOK_URL
```

* **No gateway** → SOS and check-in notifications are recorded as `not_configured`, the user is
  told their contacts were **not** reached, and the moderator console shows delivery counts of zero.
* **Manual identity review** → identity submissions wait in **Moderation → Verification** for a
  human decision. Plan who staffs that queue and how long you promise (the copy says "usually within
  two working days"; change it if that is not true for your team).
* Full payloads, signing, timeout behaviour and the pre-production checklist:
  [INTEGRATIONS.md](INTEGRATIONS.md). Safety design and limitations: [SAFETY.md](SAFETY.md).

Upgrading an existing instance: `npm run migrate` applies `0002_safety.sql`, which only *adds*
tables, indexes and defaulted columns. Existing users, riders, messages and reports are untouched;
`women_connect_visible` defaults to `0`, so nobody becomes visible in WomenConnect without opting in.

**Moderation staffing is part of deployment.** The console records SLAs (4 h for credible threats,
24 h for urgent categories, 72 h otherwise) and flags overdue cases. If nobody is on call, those
flags will simply accumulate — the software does not page anyone.

`/etc/systemd/system/openride.service`:

```ini
[Unit]
Description=OpenRide
After=network.target

[Service]
Type=simple
User=openride
WorkingDirectory=/srv/openride
EnvironmentFile=/srv/openride/.env
ExecStart=/usr/bin/node /srv/openride/dist/server.mjs
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/openride

[Install]
WantedBy=multi-user.target
```

nginx (TLS via certbot):

```nginx
server {
  listen 443 ssl http2;
  server_name ride.example.org;

  # SSE needs buffering off
  location /api/realtime {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Connection '';
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 1h;
  }

  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

`systemctl enable --now openride`, then `certbot --nginx`.

## 2. Docker

A ready-to-use `Dockerfile`, `.dockerignore` and `docker-compose.yml` ship in the repository root
(`docker compose up -d --build`). The equivalent Dockerfile, for reference:

```dockerfile
# Dockerfile
FROM node:20-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:20-slim
ENV NODE_ENV=production PORT=8787 DB_PATH=/data/openride.db
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
COPY --from=build /app/db ./db
COPY --from=build /app/scripts ./scripts
COPY package.json ./
RUN mkdir -p /data && useradd -r -u 10001 openride && chown -R openride /data
USER openride
VOLUME ["/data"]
EXPOSE 8787
CMD ["node", "dist/server.mjs"]
```

```bash
docker build -t openride .
docker run -d --name openride -p 8787:8787 -v openride-data:/data \
  -e DEMO_MODE=0 -e COOKIE_SECURE=1 openride
```

Migrations run automatically at boot, so a fresh volume works immediately.

## 3. PaaS (Fly.io / Railway / Render)

- Build command: `npm install && npm run build`
- Start command: `node dist/server.mjs`
- Health check: `/api/health`
- **Persistent volume** mounted at `/data`, then `DB_PATH=/data/openride.db`. Without a volume the
  database resets on every deploy.
- Set `COOKIE_SECURE=1`, `NODE_ENV=production`, `DEMO_MODE=0`.
- Keep the default `FRAME_ANCESTORS='self'`. If your host wraps the app in its own iframe (some preview
  environments do), either serve the app at the top level or explicitly widen that directive knowing
  you lose clickjacking protection.
- If the platform terminates SSE (some do after 60 s), keep the client's polling fallback enabled — the
  customer map already re-polls every 25 s regardless of SSE.

## 4. Scaling beyond one node

1. Move to PostgreSQL: create the schema with `db/schema.postgres.sql`, then replace the internals of
   `src/server/db.ts` with a `pg` pool exposing the same `q.get/q.all/q.run` helpers (the routes only
   use those three functions).
2. Move rate-limit buckets to Redis (`rateLimit()` in `src/server/security.ts`).
3. Fan out realtime events: publish to Postgres `LISTEN/NOTIFY` (a commented trigger is included at the
   end of `schema.postgres.sql`) or Redis, and have every instance forward events to its own SSE clients.
4. Put the instances behind a load balancer with sticky sessions **or** accept that a client's SSE stream
   may live on another node — the 25-second discovery poll covers the gap.

## 5. Creating a moderator

There is intentionally no public "become an admin" flow. Options:

```bash
# 1) use the seed script (demo only)
npm run seed        # creates admin@openride.dev — change the password immediately

# 2) promote an existing account (production)
node -e "
const Database = require('better-sqlite3');
const db = new Database(process.env.DB_PATH || 'data/openride.db');
db.prepare(\"UPDATE users SET role='admin' WHERE email=?\").run('you@example.org');
console.log(db.prepare('SELECT id,email,role FROM users WHERE role=\'admin\'').all());
"
```

Sign out and back in afterwards (the role is read from the database on every request).

## 6. Backups

SQLite with WAL is safe to copy live using its own backup API:

```bash
sqlite3 data/openride.db ".backup '/backups/openride-$(date +%F).db'"
```

Cron that daily and copy it off-box. The database is small (a few MB even with thousands of messages),
so retention is cheap. Remember: deleting the database also deletes all conversation history.

## 7. Monitoring

- `/api/health` — liveness (also useful for uptime checks).
- `/api/config` — confirms demo mode and presence TTL for the running instance.
- The moderation dashboard shows live rider counts, message volume and the open-report queue.
- Logs go to stdout; every moderation action is also persisted in `admin_audit`.

## 8. Cost notes

| Item | Default | Cost |
| --- | --- | --- |
| Compute | 1 small VPS (1 vCPU, 1 GB) | ~₹300–500 / month, or free tier |
| Database | embedded SQLite | ₹0 |
| Map | bundled OSM extract | ₹0, no key |
| Optional live OSM tiles | `tile.openstreetmap.org` | free for light use; **respect the tile policy**, self-host for real traffic |
| Email | not wired up | bring your own SMTP relay if you enable digests |

No paid dependency is required at any point.
