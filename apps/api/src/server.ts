import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { smileConfig } from './kyc.js';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { installPolicy } from './http.js';
import authRoutes from './modules/auth.js';
import meRoutes from './modules/me.js';
import groupRoutes from './modules/groups.js';
import walletRoutes from './modules/wallet.js';
import outflowRoutes from './modules/outflows.js';
import savingsRoutes from './modules/savings.js';
import loanRoutes from './modules/loans.js';
import opsRoutes from './modules/ops.js';
import demoRoutes from './modules/demo.js';
import { metricsRoutes } from './metrics.js';

export async function buildServer(opts: { logger?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: true, bodyLimit: 5 * 1024 * 1024 });
  await app.register(cookie);
  installPolicy(app);

  app.get('/api/health', { config: { policy: { auth: 'public' } } }, async () => ({ ok: true, demoMode: config.demoMode }));

  await app.register(authRoutes);
  await app.register(meRoutes);
  await app.register(groupRoutes);
  await app.register(walletRoutes);
  await app.register(outflowRoutes);
  await app.register(savingsRoutes);
  await app.register(loanRoutes);
  await app.register(opsRoutes);
  await app.register(demoRoutes);
  await app.register(metricsRoutes);

  // Fails start-up on a partial or unsafe KYC partner config (names the missing variables only).
  const smile = smileConfig(process.env, config.demoMode);
  if (opts.logger) console.log(`[kyc] provider: ${smile ? `smile_id (${smile.env}, job type ${smile.jobType})` : 'simulator'}`);

  // Serve the built web app, with client-side routing fallback.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const webDist = config.webDist ?? path.resolve(here, '../../web/dist');
  if (existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist, wildcard: true });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } });
      return reply.sendFile('index.html');
    });
  }
  return app;
}
