import { defineConfig, devices } from '@playwright/test';

// End-to-end walkthrough of docs/DEMO.md. Each project runs against its own freshly seeded
// demo database (see e2e/start-server.mjs). Build first: `npm run build` at the repo root.
const servers = [
  { name: 'iphone', port: 3101, db: 'walletpro_e2e_iphone', use: { ...devices['iPhone 13'], browserName: 'chromium' as const } },
  { name: 'desktop', port: 3102, db: 'walletpro_e2e_desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } } },
];

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: servers.length,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'off', screenshot: 'only-on-failure' },
  // formation.spec.ts relies on the seeded 72-hour chair election, which the walkthrough's clock
  // fast-forward (+65 days) would expire, so within each server it runs first and alone.
  projects: servers.flatMap((s) => {
    const use = { ...s.use, baseURL: `http://127.0.0.1:${s.port}` };
    return [
      { name: `${s.name}-formation`, testMatch: /formation\.spec\.ts/, use },
      { name: s.name, testIgnore: /formation\.spec\.ts/, dependencies: [`${s.name}-formation`], use },
    ];
  }),
  webServer: servers.map((s) => ({
    command: `node e2e/start-server.mjs ${s.db} ${s.port}`,
    url: `http://127.0.0.1:${s.port}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'ignore' as const,
    stderr: 'pipe' as const,
  })),
});
