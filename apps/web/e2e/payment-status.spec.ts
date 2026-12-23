import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, openGroup, signIn } from './helpers';

// payment-status.md (checks P1–P3): who has paid this period, and officials' reminders.

const card = (page: Page) => page.getByRole('link', { name: /contributions.*\d of 5 paid/ });

test('P1, P2: every member sees who has paid, and unpaid people come first for a later month', async ({ page }) => {
  await signIn(page, 'grace'); // a plain member
  await openGroup(page);
  await expect(card(page)).toBeVisible();
  await card(page).click();
  await expect(page.getByText(/\d of 5 paid/).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: /^(Paid|Not paid yet|Partly paid) \(\d+\)/ }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Remind/ })).toHaveCount(0); // P3: members can't remind
  await expectAccessible(page, 'Contribution status');

  // A month far in the future, which no clock fast-forward in the demo reaches and nobody has paid: everyone is listed as not paid.
  await page.goto(`${new URL(page.url()).pathname}?period=2031-01`);
  await expect(page.getByText(/^0 of \d+ paid$/)).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Not paid yet \(\d+\)/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Paid/ })).toHaveCount(0);
});

// The seeded period is fully paid, so the unpaid rows and the reminder buttons are driven by editing the
// real response (the reminder rules themselves are tested in the API suite).
test('P3: an official can remind an unpaid member once a day', async ({ page }) => {
  await signIn(page, 'amina'); // an official in Umoja
  let reminded = false;
  await page.route(/\/api\/groups\/[^/]+\/contributions(\/remind)?(\?.*)?$/, async (route) => {
    if (route.request().method() === 'POST') {
      reminded = true;
      return route.fulfill({ json: { sent: ['x'], skipped: [], message: 'Reminded 1 member.' } });
    }
    const real = await (await route.fetch()).json();
    // Whatever the seeded period looks like, make exactly one member (Grace) unpaid and everyone else paid.
    for (const m of real.members) Object.assign(m, m.name.startsWith('Grace') ? { status: 'unpaid', badge: 'Not paid', paid: 0, paidAt: null, extra: 0, remindedToday: reminded } : { status: 'paid', badge: 'Paid', paidAt: m.paidAt ?? '2026-12-01T09:00:00Z' });
    real.summary.paidCount = real.members.length - 1;
    real.summary.unpaidCount = 1;
    real.summary.partialCount = 0;
    real.period.isCurrent = true;
    real.members.sort((a: any, b: any) => Number(a.status === 'paid') - Number(b.status === 'paid'));
    await route.fulfill({ json: real });
  });
  await openGroup(page);
  await card(page).click();
  await expect(page.getByRole('heading', { name: /^Not paid yet \(1\)/ })).toBeVisible();
  await page.getByRole('button', { name: 'Remind Grace Njeri' }).click();
  await expect(page.getByText('Reminder sent', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reminded today: Grace Njeri' })).toBeDisabled();
});
