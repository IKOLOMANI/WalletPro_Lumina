import { bankPayInWarning } from './bank.js';
import { payoutRailWarnings } from './rails.js';
import { config } from './config.js';
import { migrate } from './migrate.js';
import { buildServer } from './server.js';
import { startScheduler } from './jobs.js';
import { seedIfEmpty } from './seed.js';

async function main() {
  await migrate();
  if (config.demoMode) await seedIfEmpty();
  const app = await buildServer({ logger: true });
  const bankWarning = bankPayInWarning();
  if (bankWarning) app.log.warn(bankWarning);
  for (const w of payoutRailWarnings()) app.log.warn(w);
  startScheduler();
  await app.listen({ port: config.port, host: '0.0.0.0' });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
