// Starts the API (which serves apps/web/dist) against a freshly created demo database.
// Usage: node e2e/start-server.mjs <database-name> <port>
// Each Playwright project gets its own database because the demo walkthrough moves money
// and fast-forwards the demo clock, which cannot be undone.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [dbName, port] = process.argv.slice(2);
if (!dbName || !/^[a-z0-9_]+$/.test(dbName) || !port) {
  console.error('usage: start-server.mjs <database-name> <port>');
  process.exit(2);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const require = createRequire(path.join(root, 'apps/api/package.json'));
const { Client } = require('pg');

const adminUrl = process.env.E2E_ADMIN_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/postgres';
const admin = new Client({ connectionString: adminUrl });
await admin.connect();
await admin.query(`drop database if exists ${dbName} with (force)`);
await admin.query(`create database ${dbName}`);
await admin.end();

const url = new URL(adminUrl);
url.pathname = `/${dbName}`;
const child = spawn(process.execPath, [path.join(root, 'apps/api/dist/index.js')], {
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: port,
    DATABASE_URL: url.toString(),
    DEMO_MODE: 'true',
    APP_SECRET: process.env.APP_SECRET ?? 'e2e-only-secret',
  },
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 0));
