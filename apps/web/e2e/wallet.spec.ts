import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, PIN, signIn } from './helpers';

// SCRUM-104 My wallet: Home card → Add money → Withdraw, at phone and desktop sizes (AT8).
// Runs as Otieno, who the walkthrough doesn't use for wallet money, so the two can run side by side.

const cents = async (page: Page) => (await (await page.request.get('/api/wallet')).json()).wallet as { balance: number; held: number; available: number };
const kes = (c: number) => `KES ${(c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

test.describe.configure({ mode: 'serial' });


test('AT1: Home shows the wallet card with the API balance and no savings', async ({ page }) => {
  await signIn(page, 'otieno');
  const w = await cents(page);
  const card = page.getByRole('region', { name: 'My wallet' });
  await expect(card).toContainText(kes(w.balance));
  await expect(card).toContainText(/•••• \d{4}/);
  await expect(page.getByRole('heading', { name: /savings/i })).toHaveCount(0);
  // Hide and show the balance.
  await card.getByRole('button', { name: 'Hide balance' }).click();
  await expect(card).toContainText('KES ••••••');
  await card.getByRole('button', { name: 'Show balance' }).click();
  await expect(card).toContainText(kes(w.balance));
  await expectAccessible(page, 'Home wallet card');
});

test('AT2: Add KES 500 with M-Pesa; the balance moves only after the callback, and only once', async ({ page }) => {
  await signIn(page, 'otieno');
  const before = (await cents(page)).balance;
  await page.getByRole('button', { name: 'Add money' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add money' });
  await sheet.getByLabel('Amount').fill('500');
  const started = page.waitForResponse((r) => r.url().endsWith('/api/wallet/deposits/mpesa') && r.request().method() === 'POST');
  await sheet.getByRole('button', { name: 'Pay KES 500 with M-Pesa' }).click();
  const checkoutId = (await (await started).json()).checkout.checkout_request_id as string;

  const stk = page.getByRole('dialog', { name: 'Add money with M-Pesa' });
  await expect(stk.getByText(/KES 500/).first()).toBeVisible();
  expect((await cents(page)).balance).toBe(before); // nothing until M-Pesa confirms
  await expectAccessible(page, 'Add money STK');
  await stk.getByLabel('Enter M-PESA PIN').fill('1234');
  await stk.getByRole('button', { name: 'Send' }).click();
  await expect(stk.getByText(/added to My wallet/)).toBeVisible();
  await expect.poll(async () => (await cents(page)).balance).toBe(before + 50_000);

  // A repeated callback for the same checkout credits nothing more.
  await page.request.post(`/api/demo/mpesa/${checkoutId}`, { data: { outcome: 'success' } });
  await page.waitForTimeout(500);
  expect((await cents(page)).balance).toBe(before + 50_000);
  await stk.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('region', { name: 'My wallet' })).toContainText(kes(before + 50_000));
});

test('AT2b: a cancelled M-Pesa prompt leaves the balance and says no money was taken (AT3)', async ({ page }) => {
  await signIn(page, 'otieno');
  const before = (await cents(page)).balance;
  await page.getByRole('button', { name: 'Add money' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add money' });
  await sheet.getByLabel('Amount').fill('300');
  await sheet.getByRole('button', { name: 'Pay KES 300 with M-Pesa' }).click();
  const stk = page.getByRole('dialog', { name: 'Add money with M-Pesa' });
  await stk.getByRole('button', { name: 'Cancel' }).last().click(); // the simulated phone's Cancel
  await expect(stk.getByText('No money was taken.')).toBeVisible();
  expect((await cents(page)).balance).toBe(before);
});

test('AT4: bank details show the wallet number as the reference; a demo bank credit lands once', async ({ page }) => {
  await signIn(page, 'otieno');
  const w = await (await page.request.get('/api/wallet')).json();
  const before = w.wallet.balance;
  await page.getByRole('button', { name: 'Add money' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add money' });
  await sheet.getByRole('tab', { name: 'Bank' }).click();
  await expect(sheet.getByText(w.wallet.number.replace(/(\d{4})(?=\d)/g, '$1 '))).toBeVisible(); // grouped in 4s, marked Required
  await expect(sheet.getByText('Required')).toBeVisible();
  await expectAccessible(page, 'Add money bank');
  await sheet.getByLabel('Amount').fill('2000');
  await sheet.getByRole('button', { name: 'Simulate deposit' }).click();
  await expect.poll(async () => (await cents(page)).balance).toBe(before + 200_000);
});

test('AT5: withdraw KES 300 to M-Pesa: held at once, then a receipt', async ({ page }) => {
  await signIn(page, 'otieno');
  const before = await cents(page);
  await page.getByRole('link', { name: 'Wallet', exact: true }).first().click();
  await page.getByRole('button', { name: 'Withdraw' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Withdraw' });
  await sheet.getByLabel('Amount').fill('300');
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await expect(sheet.getByText('KES 300').first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Withdraw KES 300' }).click();
  await expectAccessible(page, 'Withdraw passcode');
  await sheet.getByLabel('Passcode').fill(PIN); // submits on the 4th digit
  await expect.poll(async () => (await cents(page)).available).toBe(before.available - 30_000); // held at once
  await expect(page.getByRole('dialog', { name: /Money sent|Sending your money/ })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Money sent' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('dialog', { name: 'Money sent' }).getByText('M-Pesa receipt')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect.poll(async () => (await cents(page)).balance).toBe(before.balance - 30_000);
});

test('AT4b: with no bank account configured the Bank tab says deposits are not available', async ({ page }) => {
  // The e2e server runs in demo mode (fake details), so play the production answer.
  await page.route('**/api/wallet/deposits/bank', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'bank_deposits_unavailable', message: "Bank deposits aren't available yet. Add money with M-Pesa for now." } }) }),
  );
  await signIn(page, 'otieno');
  await page.getByRole('button', { name: 'Add money' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add money' });
  await sheet.getByRole('tab', { name: 'Bank' }).click();
  await expect(sheet.getByText("Bank deposits aren't available yet. Add money with M-Pesa for now.")).toBeVisible();
  await expect(sheet.getByText('Account number')).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Simulate deposit' })).toHaveCount(0);
  await expectAccessible(page, 'Add money bank unavailable');
});

test('AT5b: a failed bank withdrawal returns the money and shows the reason', async ({ page }) => {
  await signIn(page, 'otieno');
  const before = await cents(page);
  await page.goto('/wallet');
  await page.getByRole('button', { name: 'Withdraw' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Withdraw' });
  await sheet.getByRole('tab', { name: 'Bank' }).click();
  await sheet.getByLabel('Amount').fill('300');
  await sheet.getByLabel('Bank').selectOption('KCB');
  await sheet.getByLabel('Account number').fill('1234567000'); // demo: ending 000 fails
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await sheet.getByRole('button', { name: 'Withdraw KES 300' }).click();
  await sheet.getByLabel('Passcode').fill(PIN);
  const failed = page.getByRole('dialog', { name: "Withdrawal didn't go through" });
  await expect(failed).toBeVisible({ timeout: 20_000 });
  await expect(failed.getByText('KES 300 is back in your wallet')).toBeVisible();
  await expect.poll(async () => (await cents(page)).available).toBe(before.available);
});

test('AT6: over the balance and a wrong passcode are refused with clear messages', async ({ page }) => {
  await signIn(page, 'otieno');
  const w = await cents(page);
  await page.goto('/wallet');
  await page.getByRole('button', { name: 'Withdraw' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Withdraw' });
  await sheet.getByLabel('Amount').fill(String(w.available / 100 + 1000));
  await expect(sheet.getByRole('button', { name: 'Continue' })).toBeDisabled();
  await sheet.getByLabel('Amount').fill('300');
  await sheet.getByRole('button', { name: 'Continue' }).click();
  await sheet.getByRole('button', { name: 'Withdraw KES 300' }).click();
  await sheet.getByLabel('Passcode').fill('9246');
  await expect(sheet.getByText(/passcode/i).filter({ hasText: /isn't right|wrong|incorrect|tries/i }).first()).toBeVisible();
  expect((await cents(page)).available).toBe(w.available);
});

// Designer review of #39: never show pay-in details we can't stand behind.
// The API's response is simulated in the browser, so these also pass before Integrations' fix ships.
const bankTab = async (page: Page) => {
  await page.getByRole('button', { name: 'Add money' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add money' });
  await sheet.getByRole('tab', { name: 'Bank' }).click();
  return sheet;
};

test('Bank tab: unconfigured pay-in details show "not available", with no details or Copy buttons', async ({ page }) => {
  await signIn(page, 'otieno');
  await page.route('**/api/wallet/deposits/bank', (r) => r.fulfill({ json: { available: false } }));
  const sheet = await bankTab(page);
  await expect(sheet.getByText("Bank deposits aren't available yet.")).toBeVisible();
  await expect(sheet.getByText('Add money with M-Pesa for now.')).toBeVisible();
  await expect(sheet.getByText('Required')).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: /^Copy/ })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Simulate deposit' })).toHaveCount(0);
  await expectAccessible(page, 'Add money bank unavailable');
});

test('Bank tab: demo pay-in details are labelled "don\'t send real money"', async ({ page }) => {
  await signIn(page, 'otieno');
  await page.route('**/api/wallet/deposits/bank', (r) =>
    r.fulfill({ json: { available: true, demo: true, bankName: 'Demo Bank', accountName: 'Demo Client Funds', accountNumber: 'DEMO 0000 0000', reference: '7000048236', note: '' } }),
  );
  const sheet = await bankTab(page);
  await expect(sheet.getByText("Demo details: don't send real money.")).toBeVisible();
  await expect(sheet.getByText('Demo Bank')).toBeVisible();
  await expect(sheet.getByText('DEMO 0000 0000')).toBeVisible();
});

test('Transactions: a bank deposit reads "Bank deposit" with the caption "Bank · time", not M-Pesa', async ({ page }) => {
  await signIn(page, 'otieno');
  const credit = await page.request.post('/api/demo/bank/credit', { data: { amount: 700 } });
  expect(credit.ok()).toBeTruthy();
  await page.goto('/wallet');
  const row = page.getByRole('button', { name: /Bank deposit/ }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText(/Bank · \d{2}:\d{2}/);
  await expect(row).not.toContainText('M-Pesa');

  // A withdrawal row names its channel in the title and the caption, not just the word "Withdrawal".
  const w = await page.request.post('/api/wallet/withdraw', { data: { amount: 100, passcode: PIN, method: 'mpesa', clientRef: `e2e-caption-${Date.now()}` } });
  expect(w.ok()).toBeTruthy();
  await expect.poll(async () => ((await (await page.request.get('/api/wallet/transactions')).json()).items as { kind: string }[]).some((t) => t.kind === 'wallet_withdrawal'), { timeout: 20_000 }).toBe(true);
  await page.goto('/wallet');
  const out = page.getByRole('button', { name: /Withdrawal to M-Pesa/ }).first();
  await expect(out).toBeVisible();
  await expect(out).toContainText(/M-Pesa · \d{2}:\d{2}/);
  await expect(out).not.toContainText('Withdrawal ·');
});
