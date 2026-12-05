# ---- build ----
FROM node:20-slim AS build
WORKDIR /app

# better-sqlite3 ships prebuilt binaries for common platforms; if yours is not
# covered, install build-essential + python3 before `npm ci`.
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# ---- runtime ----
FROM node:20-slim
ENV NODE_ENV=production \
    PORT=8787 \
    HOST=0.0.0.0 \
    DB_PATH=/data/openride.db \
    COOKIE_SECURE=1 \
    DEMO_MODE=0
WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
COPY --from=build /app/db ./db
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/package.json ./package.json

RUN mkdir -p /data && useradd -r -u 10001 openride && chown -R openride:openride /data
USER openride
VOLUME ["/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Migrations run at boot, so a fresh volume is ready immediately.
CMD ["node", "dist/server.mjs"]
