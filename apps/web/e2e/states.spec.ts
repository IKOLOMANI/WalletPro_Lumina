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
  ['Notifications', '/notifications', '**/api/me/notifications', "We couldn't load your notifications", 'No notifications yet'],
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
