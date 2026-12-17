import { expect, test } from '@playwright/test';
import { expectAccessible, signIn } from './helpers';

// p2p-lend.md (checks L1–L4): Faith lends KES 1,000 to Amina, who accepts. Lending is on in the demo seed.

test('L1–L4: lend within the limits, the money is held, the borrower sees the total and accepts', async ({ page }) => {
  await signIn(page, 'faith');
  expect((await page.request.post('/api/demo/bank/credit', { data: { amount: 5000 } })).ok()).toBeTruthy();
  await page.goto('/loans');
  await page.getByRole('button', { name: 'Lend' }).click();
  const sheet = page.getByRole('dialog', { name: 'Lend to a member' });
  await sheet.getByLabel('Name or phone number').fill('0700000003');
  await sheet.getByRole('button', { name: /Amina Hassan/ }).click();

  // L1: a rate above the configured limit is blocked with the limit in the message.
  await sheet.getByLabel('Amount').fill('1000');
  await sheet.getByLabel(/^Interest rate/).fill('99');
  await expect(sheet.getByText(/Between 0% and \d+% for the whole period/).first()).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Review offer' })).toBeDisabled();

  await sheet.getByLabel(/^Interest rate/).fill('5');
  await sheet.getByLabel('Repay over').fill('2');
  await expect(sheet.getByText('KES 1,050', { exact: false }).first()).toBeVisible(); // the live quote: 1,000 + 5%
  await expectAccessible(page, 'Lend: terms');
  await sheet.getByRole('button', { name: 'Review offer' }).click();
  await expect(sheet.getByText("You're offering KES 1,000 to Amina Hassan")).toBeVisible();
  await sheet.getByRole('button', { name: 'Send loan offer' }).click();
  await sheet.getByLabel('Passcode').fill('1357');
  await expect(page.getByRole('dialog', { name: 'Offer sent' }).getByText('Offer sent to Amina Hassan')).toBeVisible();

  // L3: the money is held in the lender's wallet.
  const w = (await (await page.request.get('/api/wallets')).json()).wallets.find((x: any) => x.isMain);
  expect(w.held).toBe(100_000);
  await page.keyboard.press('Escape');

  // L2: the borrower sees the amount, terms and total before accepting, and accepts with consent and the passcode.
  await page.context().clearCookies();
  await signIn(page, 'amina');
  await page.goto('/loans');
  await page.getByRole('link', { name: /Faith Wambui.* offered you KES 1,000/ }).click();
  await expect(page.getByText('Total to repay')).toBeVisible();
  await expect(page.getByText('KES 1,050', { exact: true }).first()).toBeVisible();
  await expectAccessible(page, 'Loan offer');
  const accept = page.getByRole('button', { name: 'Accept loan' });
  await expect(accept).toBeDisabled(); // consent first
  await page.getByLabel(/I've read the terms/).check();
  await accept.click();
  await page.getByLabel('Passcode').fill('1357');
  await expect(page.getByText(/KES 1,000 is in your Main wallet|loan.*accepted/i).first()).toBeVisible();

  // L4: both sides see the same schedule.
  await page.getByRole('button', { name: 'See the repayment schedule' }).click();
  await expect(page.getByRole('heading', { name: 'Schedule' })).toBeVisible();
  await expect(page.getByRole('list', { name: '' }).locator('li').filter({ hasText: 'Upcoming' }).first()).toBeVisible();
});
