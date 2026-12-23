import { expect, test } from '@playwright/test';
import { expectAccessible, signIn } from './helpers';

// send-money.md (checks M1–M4, M6), person to person. Runs as Faith, paying Amina by phone number.

test('M1–M4, M6: find a member by phone, check the name, confirm with the passcode and get a reference', async ({ page }) => {
  await signIn(page, 'faith');
  expect((await page.request.post('/api/demo/bank/credit', { data: { amount: 3000 } })).ok()).toBeTruthy();
  const bal = async () => (await (await page.request.get('/api/wallets')).json()).wallets.find((w: any) => w.isMain).balance as number;
  await page.goto('/wallet');
  const before = await bal();

  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Send money' });

  // M2: a number that isn't registered can't be paid.
  await sheet.getByLabel('Name or phone number').fill('0799123456');
  await expect(sheet.getByText(/isn't on WalletPro Lumina yet/)).toBeVisible();

  // Found by phone: the registered name and a masked number.
  await sheet.getByLabel('Name or phone number').fill('0700000003');
  const row = sheet.getByRole('button', { name: /Amina Hassan/ });
  await expect(row).toBeVisible();
  await expectAccessible(page, 'Send money: to whom');
  await row.click();

  // M3: more than the balance is blocked, with the available balance shown.
  await sheet.getByLabel('Amount').fill(String(before / 100 + 1));
  await expect(sheet.getByText(/You have KES .* in Main\./)).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Continue' })).toBeDisabled();

  await sheet.getByLabel('Amount').fill('500');
  await sheet.getByLabel('Note (optional)').fill('School shoes');
  await sheet.getByRole('button', { name: 'Continue' }).click();

  // M1: the review card shows the full registered name, the fee and the note before confirming.
  await expect(sheet.getByText("You're sending KES 500")).toBeVisible();
  await expect(sheet.getByText('Amina Hassan', { exact: true })).toBeVisible();
  await expect(sheet.getByText('Free', { exact: true })).toBeVisible();
  await expect(sheet.getByText('School shoes')).toBeVisible();
  await sheet.getByRole('button', { name: 'Send KES 500' }).click();

  // M4: the passcode confirms it; a wrong one moves nothing.
  await sheet.getByLabel('Passcode').fill('0000');
  await expect(sheet.getByText(/That passcode is not correct/)).toBeVisible();
  expect(await bal()).toBe(before);
  await sheet.getByLabel('Passcode').fill('1357');

  // M6: a reference, and exactly KES 500 left the wallet.
  const done = page.getByRole('dialog', { name: 'Sent' });
  await expect(done.getByText('KES 500 sent to Amina Hassan')).toBeVisible();
  await expect(done.getByText(/Reference\s+WP[A-Z0-9]+/)).toBeVisible();
  expect(await bal()).toBe(before - 50_000);
  await done.getByRole('button', { name: 'Done' }).click();
});

// send-money.md, Group tab (SCRUM-99): contribution, and "Other payment" needs a note. Runs as Amina in Umoja.
test('Group tab: pay a contribution and an other payment into Umoja, with the note required, the passcode and a reference', async ({ page }) => {
  await signIn(page, 'amina');
  expect((await page.request.post('/api/demo/bank/credit', { data: { amount: 8000 } })).ok()).toBeTruthy();
  await page.goto('/wallet');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Send money' });
  await sheet.getByRole('tab', { name: 'Group' }).click();
  await sheet.getByRole('button', { name: /Umoja Women Chama/ }).click();
  await expectAccessible(page, 'Send money: group purpose');

  // Contribution: the agreed amount is prefilled, and no note is needed.
  await sheet.getByRole('radio', { name: 'Contribution' }).click();
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await expect(sheet.getByLabel('Amount')).toHaveValue('5,000');
  await expectAccessible(page, 'Send money: group amount');
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await expect(sheet.getByText("You're sending KES 5,000")).toBeVisible();
  await expect(sheet.getByText('Contribution', { exact: true })).toBeVisible();
  await sheet.getByRole('button', { name: 'Send KES 5,000' }).click();
  await sheet.getByLabel('Passcode').fill('1357');
  const done = page.getByRole('dialog', { name: 'Sent' });
  await expect(done.getByText('KES 5,000 sent to Umoja Women Chama')).toBeVisible();
  await expect(done.getByText(/Reference\s+WP[A-Z0-9]+/)).toBeVisible();
  await done.getByRole('button', { name: 'Send again' }).click();

  // Other payment: the note is required, so Continue stays off until it is written.
  await sheet.getByRole('tab', { name: 'Group' }).click();
  await sheet.getByRole('button', { name: /Umoja Women Chama/ }).click();
  await sheet.getByRole('radio', { name: /^Other payment/ }).click();
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await sheet.getByLabel('Amount').fill('1000');
  await expect(sheet.getByRole('button', { name: 'Continue' })).toBeDisabled();
  await sheet.getByLabel('What is it for?').fill('Welfare fund');
  await expect(sheet.getByRole('button', { name: 'Continue' })).toBeEnabled();
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await expect(sheet.getByText('Other payment', { exact: true })).toBeVisible();
  await expect(sheet.getByText('Welfare fund')).toBeVisible();
});
