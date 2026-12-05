import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { ROOT, env, isProd } from './env.js';
import { migrate, q } from './db.js';
import { attachUser, csrfGuard, rateLimit, requireAuth, securityHeaders, setSessionCookie } from './security.js';
import { addClient, onlineUserIds, removeClient, send } from './realtime.js';
import { authRouter } from './routes/auth.js';
import { profileRouter, preferencesRouter } from './routes/profile.js';
import { presenceRouter } from './routes/presence.js';
import { discoveryRouter } from './routes/discovery.js';
import { chatRouter } from './routes/chat.js';
import { socialRouter } from './routes/social.js';
import { adminRouter } from './routes/admin.js';
import { safetyRouter, sweepSafetyState } from './routes/safety.js';
import { verificationRouter } from './routes/verification.js';
import { reportsRouter } from './routes/reports.js';
import { expireVerifications } from './safety/verification.js';
import { refreshRiskFlags } from './safety/risk.js';
import { startDemoSimulation } from './demo.js';

migrate();

export async function createApp() {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(express.json({ limit: '1mb' }));
  app.use(attachUser);
  app.use('/api', csrfGuard);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString(), version: '1.0.0' });
  });

  /** Public, secret-free runtime configuration for the client. */
  app.get('/api/config', (_req, res) => {
    res.json({
      demoMode: env.DEMO_MODE,
      presenceTtlSeconds: env.PRESENCE_TTL_SECONDS,
      maxRadiusKm: 25,
      mapProvider: 'openstreetmap',
      safety: {
        emergencyNumber: env.EMERGENCY_NUMBER,
        deliveryConfigured: !!env.SAFETY_WEBHOOK_URL,
        verificationProvider: env.VERIFICATION_PROVIDER === 'webhook' && env.VERIFICATION_WEBHOOK_URL ? 'provider' : 'manual',
      },
      basemap: '/basemap.json',
      version: '1.0.0',
    });
  });

  /* --------------------------- realtime (SSE) --------------------------- */
  app.get('/api/realtime', requireAuth(), rateLimit({ bucket: 'sse', max: 60, windowMs: 10 * 60 * 1000 }), (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    const clientId = addClient(req.user!.id, req.user!.role, res);
    send(res, 'hello', { userId: req.user!.id, at: new Date().toISOString() });

    const heartbeat = setInterval(() => {
      try {
        res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        /* ignore */
      }
    }, 25000);

    const cleanup = () => {
      clearInterval(heartbeat);
      removeClient(clientId);
    };
    req.on('close', cleanup);
    req.on('error', cleanup);
  });

  app.get('/api/realtime/online-users', requireAuth(), (req, res) => {
    const ids = [...onlineUserIds()];
    res.json({ count: ids.length, includesMe: ids.includes(req.user!.id) });
  });

  /* ------------------------------- routers ------------------------------ */
  app.use('/api/auth', authRouter);
  app.use('/api', profileRouter);
  app.use('/api', preferencesRouter);
  app.use('/api', presenceRouter);
  app.use('/api', discoveryRouter);
  app.use('/api', chatRouter);
  app.use('/api', socialRouter);
  app.use('/api', reportsRouter);
  app.use('/api', safetyRouter);
  app.use('/api', verificationRouter);
  app.use('/api/admin', adminRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found', message: 'Unknown API route.' });
  });

  /* ------------------------------- static ------------------------------- */
  const publicDir = path.join(ROOT, 'public');
  if (fs.existsSync(publicDir)) {
    app.use(
      express.static(publicDir, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('basemap.json')) res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        },
      }),
    );
  }

  if (isProd) {
    const clientDir = path.join(ROOT, 'dist', 'client');
    app.use(
      express.static(clientDir, {
        maxAge: '1y',
        immutable: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
    app.get('*', (_req, res) => res.sendFile(path.join(clientDir, 'index.html')));
  } else {
    // Vite in middleware mode: one port in development, HMR included.
    const { createServer } = await import('vite');
    const vite = await createServer({
      root: ROOT,
      server: { middlewareMode: true, hmr: { port: env.PORT + 1 } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (res.headersSent) return;
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'payload_too_large', message: 'That file is too large (max 1 MB).' });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'bad_json', message: 'Malformed JSON body.' });
    }
    console.error('[error]', err);
    res.status(500).json({ error: 'server_error', message: 'Something went wrong on our side.' });
  });

  return app;
}

if (process.env.OPENRIDE_NO_LISTEN !== '1') {
  const app = await createApp();
  app.listen(env.PORT, env.HOST, () => {
    console.log(`\n  OpenRide listening on http://${env.HOST}:${env.PORT}  (${env.NODE_ENV})`);
    const demo = q.get<any>("SELECT COUNT(*) AS n FROM users WHERE role = 'rider'");
    if ((demo?.n ?? 0) === 0) console.log('  Tip: run `npm run seed` to load demo riders and accounts.\n');
    else console.log('');
    startDemoSimulation();
    startSafetySweeps();
  });
}

/**
 * Background safety maintenance:
 *   * expire safety shares and flag missed check-ins (every 30 s — emergency
 *     notifications should not wait on a cron);
 *   * expire identity verifications (hourly);
 *   * recompute risk signals (every 10 minutes).
 * All three are idempotent and safe to run on every instance.
 */
function startSafetySweeps() {
  const runSweep = () => {
    sweepSafetyState().catch((err) => console.error('[safety] sweep failed', err));
  };
  setInterval(runSweep, 30_000).unref();
  runSweep();
  setInterval(() => {
    try {
      const expired = expireVerifications();
      if (expired) console.log(`[safety] expired ${expired} verification(s)`);
    } catch (err) {
      console.error('[safety] verification expiry failed', err);
    }
  }, 3600_000).unref();
  setInterval(() => {
    try {
      refreshRiskFlags();
    } catch (err) {
      console.error('[safety] risk refresh failed', err);
    }
  }, 10 * 60_000).unref();
}

export { setSessionCookie };
