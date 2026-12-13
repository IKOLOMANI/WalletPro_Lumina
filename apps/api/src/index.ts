import { config } from './config.js';
import { migrate } from './migrate.js';
import { buildServer } from './server.js';
import { startScheduler } from './jobs.js';
import { seedIfEmpty } from './seed.js';
import { startOutboxWorker } from './messaging.js';

async function main() {
  await migrate();
  if (config.demoMode) await seedIfEmpty();
  const app = await buildServer({ logger: true });
  startScheduler();
  startOutboxWorker();
  await app.listen({ port: config.port, host: '0.0.0.0' });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
