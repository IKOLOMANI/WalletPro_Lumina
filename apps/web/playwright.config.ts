import { defineConfig, devices } from '@playwright/test';

// End-to-end walkthrough of docs/DEMO.md. Each project runs against its own freshly seeded
// demo database (see e2e/start-server.mjs). Build first: `npm run build` at the repo root.
//
// Visual snapshot tests (e2e/visual.spec.ts) get their own projects and databases, so they see
// freshly seeded demo data and never race the walkthrough. Update baselines after an intended
// visual change with `npm run e2e:visual:update -w apps/web` and review the PNG diffs in the PR.
const visual = /visual\.spec\.ts/;
// Visual snapshots only match inside the Playwright image (fonts and rendering differ by OS), so
// they run only when PW_VISUAL=1: `npm run e2e:visual:docker` locally, the `visual` job in CI.
const withVisual = process.env.PW_VISUAL === '1';
const allServers = [
  { name: 'iphone', port: 3101, db: 'walletpro_e2e_iphone', testIgnore: visual, use: { ...devices['iPhone 13'], browserName: 'chromium' as const } },
  { name: 'desktop', port: 3102, db: 'walletpro_e2e_desktop', testIgnore: visual, use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } } },
  // 360 px is the design baseline phone; 1440 px the common laptop. Scale 1 keeps baselines small.
  { name: 'visual-phone', port: 3103, db: 'walletpro_e2e_vphone', testMatch: visual, use: { browserName: 'chromium' as const, viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } },
  { name: 'visual-desktop', port: 3104, db: 'walletpro_e2e_vdesktop', testMatch: visual, use: { browserName: 'chromium' as const, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
];
const servers = allServers.filter((s) => withVisual || !s.name.startsWith('visual-'));

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: servers.length,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: {
    timeout: 15_000,
    // Small tolerance for font anti-aliasing differences between machines.
    toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled', caret: 'hide', scale: 'css' },
  },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'off', screenshot: 'only-on-failure' },
  // formation.spec.ts relies on the seeded 72-hour chair election, which the walkthrough's clock
  // fast-forward (+65 days) would expire, so within each e2e server it runs first and alone.
  // The visual servers only run visual.spec.ts.
  projects: servers.flatMap((s) => {
    const use = { ...s.use, baseURL: `http://127.0.0.1:${s.port}` };
    if (s.name.startsWith('visual-')) return [{ name: s.name, testMatch: s.testMatch, use }];
    return [
      { name: `${s.name}-formation`, testMatch: /formation\.spec\.ts/, use },
      { name: s.name, testIgnore: [s.testIgnore, /formation\.spec\.ts/], dependencies: [`${s.name}-formation`], use },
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
