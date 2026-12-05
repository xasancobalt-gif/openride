#!/usr/bin/env node
/**
 * Development server (single port, hot reload).
 *   npm run dev
 *
 * What it does, in order:
 *   1. creates .env from .env.example if you have none yet;
 *   2. applies migrations if the database does not exist yet;
 *   3. bundles the TypeScript server with esbuild into dist/dev/server.mjs;
 *   4. runs it with NODE_ENV=development, so the server mounts Vite in
 *      middleware mode — the React app hot-reloads on the same port;
 *   5. rebuilds and restarts the server whenever src/server changes.
 *
 * Nothing here is used in production: `npm run build && npm start` serves the
 * static bundle instead.
 */
import { context } from 'esbuild';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'dist', 'dev');
const OUT_FILE = path.join(OUT_DIR, 'server.mjs');
const ENV_FILE = path.join(ROOT, '.env');
const DB_PATH = process.env.DB_PATH || path.join(ROOT, 'data', 'openride.db');

const log = (...args) => console.log('[dev]', ...args);

/* ------------------------------ 1. .env ------------------------------ */
if (!fs.existsSync(ENV_FILE)) {
  fs.copyFileSync(path.join(ROOT, '.env.example'), ENV_FILE);
  log('created .env from .env.example');
}

/* --------------------------- 2. migrations --------------------------- */
if (!fs.existsSync(DB_PATH)) {
  log('database missing — running migrations');
  await new Promise((resolve, reject) => {
    const migrate = spawn(process.execPath, [path.join(ROOT, 'scripts', 'migrate.mjs')], {
      stdio: 'inherit',
    });
    migrate.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`migrate exited with ${code}`)),
    );
  });
}

/* --------------------- 3 + 5. bundle and watch ----------------------- */
let child = null;
let restarting = false;

function startServer() {
  if (child) {
    restarting = true;
    child.kill('SIGTERM');
    return; // the exit handler restarts it
  }
  child = spawn(process.execPath, [OUT_FILE], {
    stdio: 'inherit',
    env: {
      ...process.env,
      // .env sets NODE_ENV=production for `npm start`; development is what we
      // want here, and an existing value always wins over the .env file.
      NODE_ENV: 'development',
      OPENRIDE_ROOT: ROOT,
      DB_PATH,
    },
  });
  child.on('exit', (code) => {
    child = null;
    if (restarting) {
      restarting = false;
      startServer();
      return;
    }
    log(`server exited (${code}) — watching for changes`);
  });
}

const restartPlugin = {
  name: 'restart-server',
  setup(build) {
    let first = true;
    build.onEnd((result) => {
      if (result.errors.length) return;
      if (first) {
        first = false;
        startServer();
        return;
      }
      log('server code changed — restarting');
      startServer();
    });
  },
};

const ctx = await context({
  entryPoints: [path.join(ROOT, 'src', 'server', 'index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  packages: 'external',
  sourcemap: 'inline',
  outfile: OUT_FILE,
  logLevel: 'warning',
  plugins: [restartPlugin],
});

fs.mkdirSync(OUT_DIR, { recursive: true });
await ctx.watch();
log('watching src/server — edit the client and it hot-reloads, no restart needed');

const shutdown = async () => {
  log('shutting down');
  try {
    await ctx.dispose();
  } catch {}
  if (child) child.kill('SIGTERM');
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
