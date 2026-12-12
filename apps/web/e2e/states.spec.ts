import { expect, test } from '@playwright/test';
import { expectAccessible, signIn } from './helpers';

// When a list can't be loaded, the screen must say so and offer a retry. It must never fall
// back to its empty state ("Nothing waiting for you"), which would be false. Read-only: the
// failures are simulated in the browser, so this can run alongside the walkthrough.

const unavailable = { status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'The service is busy. Please try again in a moment.' } }) };

for (const [screen, path, api, title, empty] of [
  ['Approvals', '/approvals', '**/api/approvals', "We couldn't check for approvals", 'Nothing waiting for you'],
  ['Loans', '/loans', '**/api/loans', "We couldn't load your loans", 'No loans'],
  ['Groups', '/groups', '**/api/groups', "We couldn't load your groups", "You're not in any groups yet"],
  ['Notifications', '/notifications', '**/api/me/notifications', "We couldn't load notifications", "You're up to date"],
] as const) {
  test(`${screen}: a failed load shows an error with retry, not the empty state`, async ({ page }) => {
    await signIn(page, 'wanjiku');
    let fail = true;
    await page.route(api, (r) => (fail ? r.fulfill(unavailable) : r.continue()));
    await page.goto(path);
    const alert = page.getByRole('alert').filter({ hasText: title });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('The service is busy');
    await expect(page.getByText(empty, { exact: true })).toHaveCount(0);
    await expectAccessible(page, `${screen} error`);

    fail = false;
    await alert.getByRole('button', { name: 'Try again' }).click();
    await expect(alert).toBeHidden();
  });
}

// The group screen's tabs load separately; a failed tab must show its own error, not "No …".
for (const [tab, api, title, empty] of [
  ['Requests', '**/api/groups/*/outflows', "We couldn't check for requests", 'No payout requests'],
  ['Votes', '**/api/groups/*/proposals', "We couldn't check for votes", 'No open votes'],
] as const) {
  test(`Group ${tab} tab: a failed load shows an error with retry, not the empty state`, async ({ page }) => {
    await signIn(page, 'wanjiku');
    let fail = true;
    await page.route(api, (r) => (fail ? r.fulfill(unavailable) : r.continue()));
    await page.goto('/groups');
    await page.getByRole('link', { name: /Umoja Women Chama/ }).first().click();
    await page.getByRole('tab', { name: new RegExp(tab) }).click();
    const alert = page.getByRole('alert').filter({ hasText: title });
    await expect(alert).toBeVisible();
    await expect(page.getByText(empty, { exact: true })).toHaveCount(0);
    await expectAccessible(page, `Group ${tab} error`);
    fail = false;
    await alert.getByRole('button', { name: 'Try again' }).click();
    await expect(alert).toBeHidden();
  });
}

test('An unknown group shows "This group isn\'t available" with Go home', async ({ page }) => {
  await signIn(page, 'wanjiku');
  await page.goto('/groups/00000000-0000-0000-0000-000000000000');
  const alert = page.getByRole('alert').filter({ hasText: "This group isn't available" });
  await expect(alert).toBeVisible();
  await expect(alert.getByRole('link', { name: 'Go home' })).toBeVisible();
});

// Ops sections must not claim "No alerts" or "Nothing to reconcile" when they could not check.
for (const [tab, api, title, empty] of [
  ['kyc', '**/api/ops/kyc', "We couldn't load the KYC queue", 'No KYC to review'],
  ['recon', '**/api/ops/recon', "We couldn't load reconciliation", 'Nothing to reconcile'],
  ['alerts', '**/api/ops/alerts', "We couldn't load alerts", 'No open alerts'],
] as const) {
  test(`Ops ${tab}: a failed load shows an error with retry, not the empty state`, async ({ page }) => {
    await signIn(page, 'david');
    let fail = true;
    await page.route(api, (r) => (fail ? r.fulfill(unavailable) : r.continue()));
    await page.goto(`/ops?tab=${tab}`);
    const alert = page.getByRole('alert').filter({ hasText: title });
    await expect(alert).toBeVisible();
    await expect(page.getByText(empty, { exact: true })).toHaveCount(0);
    await expectAccessible(page, `Ops ${tab} error`);

    fail = false;
    await alert.getByRole('button', { name: 'Try again' }).click();
    await expect(alert).toBeHidden();
  });
}
