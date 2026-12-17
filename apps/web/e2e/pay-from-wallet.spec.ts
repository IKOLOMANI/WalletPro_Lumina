import { expect, test } from '@playwright/test';
import { expectAccessible, openGroup, signIn } from './helpers';

// contribute.md "pay from My wallet or M-Pesa" (checks CW1–CW4). Runs as Amina in Umoja.
const wallet = async (page: import('@playwright/test').Page) => (await (await page.request.get('/api/wallets')).json()).wallets.find((w: any) => w.isMain) as { balance: number };

test('CW1–CW3: contribute defaults to My wallet, shows the right button, needs the passcode and lands at once', async ({ page }) => {
  await signIn(page, 'amina');
  expect((await page.request.post('/api/demo/bank/credit', { data: { amount: 6000 } })).ok()).toBeTruthy();
  const before = (await wallet(page)).balance;
  await openGroup(page);
  await page.getByRole('button', { name: 'Contribute' }).click();
  const sheet = page.getByRole('dialog', { name: 'Contribute' });

  // CW1/CW2: enough in the wallet, so it is chosen and the button is the wallet one (not the green M-Pesa one).
  await sheet.getByLabel('Amount').fill('5000');
  await expect(sheet.getByRole('radio', { name: /^My wallet/ })).toHaveAttribute('aria-checked', 'true');
  await expect(sheet.getByRole('button', { name: 'Pay KES 5,000 from My wallet' })).toBeVisible();
  await expectAccessible(page, 'Contribute: pay with');

  // Choosing M-Pesa by hand switches the button; the choice sticks when the amount changes.
  await sheet.getByRole('radio', { name: /^M-Pesa/ }).click();
  await expect(sheet.getByRole('button', { name: 'Pay KES 5,000 with M-Pesa' })).toBeVisible();
  await sheet.getByLabel('Amount').fill('4000');
  await expect(sheet.getByRole('button', { name: 'Pay KES 4,000 with M-Pesa' })).toBeVisible();

  // CW1: more than the wallet holds disables the wallet row and offers Add money.
  await sheet.getByLabel('Amount').fill('900000');
  await expect(sheet.getByRole('radio', { name: /^My wallet/ })).toBeDisabled();
  await expect(sheet.getByRole('button', { name: 'Add money' })).toBeVisible();

  // CW3: pay KES 5,000 from the wallet with the passcode.
  await sheet.getByLabel('Amount').fill('5000');
  await sheet.getByRole('radio', { name: /^My wallet/ }).click();
  await sheet.getByRole('button', { name: 'Pay KES 5,000 from My wallet' }).click();
  await expect(sheet.getByText(/Enter your passcode to pay KES 5,000/)).toBeVisible();
  await sheet.getByLabel('Passcode').fill('0000'); // wrong: refused, nothing moves
  await expect(sheet.getByText(/That passcode is not correct/)).toBeVisible();
  expect((await wallet(page)).balance).toBe(before);
  await sheet.getByLabel('Passcode').fill('1357');
  await expect(sheet.getByText('KES 5,000 paid to Umoja Women Chama')).toBeVisible();
  await expect(sheet.getByText(/From Main wallet · new balance KES/)).toBeVisible();
  expect((await wallet(page)).balance).toBe(before - 500_000);
  await sheet.getByRole('button', { name: 'Done' }).click();
});
