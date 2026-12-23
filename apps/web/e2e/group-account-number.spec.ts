import { expect, test } from '@playwright/test';
import { expectAccessible, openGroup, signIn } from './helpers';

// SCRUM-105: every group has a permanent account number, shown to members with Copy, and accepted in Send → Group.

const luhnDigit = (digits: string) => {
  let sum = 0;
  [...digits].reverse().forEach((d, i) => { let n = Number(d); if (i % 2 === 0) { n *= 2; if (n > 9) n -= 9; } sum += n; });
  return (10 - (sum % 10)) % 10;
};

test('SCRUM-105: the number shows on the group and in the list, copies, and finds the group in Send', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signIn(page, 'amina');

  // The group screen shows it, and Copy puts exactly that on the clipboard.
  await openGroup(page);
  const number = (await page.getByTestId('group-account-number').innerText()).trim();
  expect(number).toMatch(/^GRP-\d{6}-\d$/);
  await expectAccessible(page, 'Group with account number');
  await page.getByRole('button', { name: /^Copy Umoja Women Chama account number/ }).click();
  await expect(page.getByText('Group account number copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(number);

  // The groups list shows the same number.
  await page.goto('/groups');
  await expect(page.getByTestId('group-account-number').first()).toHaveText(number);

  // Send → Group: a mistyped number is refused with a clear message; the right one, typed loosely, finds the group.
  await page.goto('/wallet');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Send money' });
  await sheet.getByRole('tab', { name: 'Group' }).click();
  const field = sheet.getByLabel('Group account number');
  const digits = number.replace(/\D/g, '').slice(0, 6);
  const wrong = digits.slice(0, 5) + String((Number(digits[5]) + 1) % 10) + number.slice(-1);
  await field.fill(`GRP-${wrong.slice(0, 6)}-${wrong.slice(6)}`);
  await expect(sheet.getByText(/isn't right|couldn't find/i)).toBeVisible();

  // A well-formed number that belongs to no group of mine says so (same answer for unknown and someone else's).
  const other = '123457';
  await field.fill(`GRP-${other}-${luhnDigit(other)}`);
  await expect(sheet.getByText(/couldn't find a group of yours|isn't right/i)).toBeVisible();

  await field.fill(number.toLowerCase().replace(/-/g, ' '));
  await sheet.getByRole('button', { name: new RegExp(`Umoja Women Chama.*${number}`) }).click(); // the lookup result, not the list entry
  await sheet.getByRole('radio', { name: 'Contribution' }).click();
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await sheet.getByLabel('Amount').fill('500');
  await sheet.getByRole('button', { name: 'Continue' }).click();
  // The review card names the group before anything is sent. (We stop here: paying into Umoja would move the
  // group balance that the demo walkthrough, running alongside, checks to the shilling.)
  await expect(sheet.getByText("You're sending KES 500")).toBeVisible();
  await expect(sheet.getByText('Umoja Women Chama', { exact: true }).first()).toBeVisible();

  // A bad number is refused by the API before any passcode is used, and nothing moves.
  const bad = await page.request.post('/api/transfers', { data: { toGroupAccountNumber: `GRP-${wrong.slice(0, 6)}-${wrong.slice(6)}`, amount: 500, passcode: '1357', idempotencyKey: `bad-${Date.now()}-abcdef` } });
  expect(bad.status()).toBe(400);
  expect((await bad.json()).error.code).toBe('INVALID_GROUP_NUMBER');
});
