import { expect, test } from '@playwright/test';
import { expectAccessible, openGroup, signIn } from './helpers';

// SCRUM-105 AT5: the group account number works as the reference for a bank pay-in into the group.

test('the group pay-in shows the bank details with the group account number as the reference', async ({ page }) => {
  await signIn(page, 'amina');
  await openGroup(page);
  const number = (await page.getByTestId('group-account-number').innerText()).trim();
  await page.getByRole('button', { name: 'Group menu' }).click();
  await page.getByRole('button', { name: /Pay in by bank/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Pay in by bank' });
  await expect(sheet.getByText("Demo details: don't send real money.")).toBeVisible(); // the e2e server is in demo mode
  // The bank's account number is the bank's own, never the group's number; the group's number is the reference.
  await expect(sheet.getByText('DEMO-000-000', { exact: true })).toBeVisible();
  await expect(sheet.getByText(number, { exact: true })).toHaveCount(1);
  await expect(sheet.getByText('Reference', { exact: false }).first()).toBeVisible();
  await expect(sheet.getByText(/Always use the group account number as the reference/)).toBeVisible();
  await expect(sheet.getByText(/wallet number/i)).toHaveCount(0); // the group wording, not the wallet's
  await expectAccessible(page, 'Group bank pay-in');
});

test('with no bank account configured the group pay-in says so and shows no bank details', async ({ page }) => {
  await page.route('**/api/groups/*/payin', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'bank_deposits_unavailable', message: "Bank deposits aren't available yet." } }) }),
  );
  await signIn(page, 'amina');
  await openGroup(page);
  await page.getByRole('button', { name: 'Group menu' }).click();
  await page.getByRole('button', { name: /Pay in by bank/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Pay in by bank' });
  await expect(sheet.getByText("Bank deposits aren't available yet. Pay with M-Pesa or from your wallet for now.")).toBeVisible();
  await expect(sheet.getByText('Account number')).toHaveCount(0);
});
