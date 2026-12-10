import { expect, test, type Page } from '@playwright/test';
import { signIn, type Persona } from './helpers';

// Visual snapshots of the key screens at phone (360 px) and desktop (1440 px) sizes, on freshly
// seeded demo data. They catch unintended visual changes while the design system is rolled out.
// Dates, times and M-Pesa references change on every seed, and their widths change how rows
// wrap. Before each capture they are replaced with fixed placeholders of the same shape, so the
// layout is deterministic and the snapshots stay readable.

async function normalizeVolatileText(page: Page) {
  await page.evaluate(() => {
    const M = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
    const rules: [RegExp, string | ((...m: string[]) => string)][] = [
      [/\bT[A-Z0-9]{9}\b/g, 'TABCDE1234'], // simulated M-Pesa receipts
      [new RegExp(`\\b\\d{1,2} ${M}( \\d{4})?`, 'g'), (...m: string[]) => (m[2] ? '15 Jan 2027' : '15 Jan')], // dates
      [new RegExp(`\\b${M} \\d{4}\\b`, 'g'), 'Jan 2027'], // months
      [/\b\d{1,2}:\d{2}( ?[ap]m)?/gi, '12:00'], // clock times
      [/\b\d+ (days?|h|min) (left|ago)\b/g, '3 days $2'], // countdowns
    ];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      let t = n.nodeValue ?? '';
      for (const [re, to] of rules) t = t.replace(re, to as (...m: string[]) => string);
      if (t !== n.nodeValue) n.nodeValue = t;
    }
    for (const el of document.querySelectorAll<HTMLInputElement>('input[type=date],input[type=month]')) if (el.value) el.value = '';
  });
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  await expect(page.getByLabel('Loading')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

async function snap(page: Page, name: string) {
  await settle(page);
  await normalizeVolatileText(page);
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
}

async function openUmoja(page: Page) {
  await page.goto('/groups');
  await settle(page);
  await page.getByRole('link', { name: /Umoja Women Chama/ }).first().click();
  await expect(page.getByRole('heading', { name: 'Umoja Women Chama' })).toBeVisible();
}

test.describe('signed out', () => {
  for (const [name, path] of [
    ['welcome', '/welcome'],
    ['sign-in', '/signin'],
    ['sign-up', '/signup'],
  ] as const) {
    test(name, async ({ page }) => {
      await page.goto(path);
      await snap(page, name);
    });
  }
});

test.describe('member', () => {
  const as = async (page: Page, who: Persona = 'wanjiku') => signIn(page, who);

  test('home', async ({ page }) => {
    await as(page);
    await page.goto('/');
    await snap(page, 'home');
  });

  test('groups', async ({ page }) => {
    await as(page);
    await page.goto('/groups');
    await snap(page, 'groups');
  });

  test('group activity', async ({ page }) => {
    await as(page);
    await openUmoja(page);
    await snap(page, 'group-activity');
  });

  test('group requests', async ({ page }) => {
    await as(page);
    await openUmoja(page);
    await page.getByRole('tab', { name: /Requests/ }).click();
    await snap(page, 'group-requests');
  });

  test('group loans', async ({ page }) => {
    await as(page);
    await openUmoja(page);
    // Group loans live in the group menu (⋮) since the Lumina redesign.
    await page.getByRole('button', { name: 'Group menu' }).click();
    await page.getByRole('button', { name: /Group loans/ }).click();
    await expect(page.getByRole('dialog', { name: 'Group loans' })).toBeVisible();
    await snap(page, 'group-loans');
  });

  test('approvals', async ({ page }) => {
    await as(page);
    await page.goto('/approvals');
    await snap(page, 'approvals');
  });

  test('savings', async ({ page }) => {
    await as(page);
    await page.goto('/savings');
    await snap(page, 'savings');
  });

  test('loans', async ({ page }) => {
    await as(page, 'grace');
    await page.goto('/loans');
    await snap(page, 'loans');
  });

  test('loan detail', async ({ page }) => {
    await as(page, 'grace');
    await page.goto('/loans');
    await page.getByRole('link', { name: /vegetable stall/i }).first().click();
    await snap(page, 'loan-detail');
  });

  test('notifications', async ({ page }) => {
    await as(page);
    await page.goto('/notifications');
    await snap(page, 'notifications');
  });

  test('profile', async ({ page }) => {
    await as(page);
    await page.goto('/profile');
    await snap(page, 'profile');
  });
});

test('ops overview', async ({ page }) => {
  await signIn(page, 'david');
  await page.goto('/ops');
  await snap(page, 'ops-overview');
});
