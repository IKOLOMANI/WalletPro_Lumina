import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, signIn } from './helpers';

// SCRUM-102 multiple wallets (wallets.md checks W1–W5, AT7). Runs as Amina, who neither
// wallet.spec.ts (Otieno) nor the walkthrough moves wallet money for.

const kes = (c: number) => `KES ${(c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const api = async (page: Page) => (await (await page.request.get('/api/wallets')).json()) as { total: number; wallets: { id: string; name: string; isMain: boolean; balance: number }[] };

test('AT7: create a wallet, move money between wallets, and close it when it is empty', async ({ page }) => {
  await signIn(page, 'amina');
  const start = await api(page);
  const main = start.wallets.find((w) => w.isMain)!;
  expect(start.wallets).toHaveLength(1); // W1: Main is there from the start, and listed first
  const total = start.total;

  // The card's pill opens the switcher: Main is marked, and the total is shown.
  await page.getByRole('button', { name: 'My wallet, switch wallet' }).click();
  const switcher = page.getByRole('dialog', { name: 'My wallets' });
  await expect(switcher.getByText(`All wallets ${kes(total)}`)).toBeVisible();
  await expect(switcher.getByRole('radio', { name: /Main/ })).toHaveAttribute('aria-checked', 'true');
  await expectAccessible(page, 'Wallet switcher');

  // W2: create a wallet with a colour and a target; names are unique per member.
  await switcher.getByRole('button', { name: 'New wallet' }).click();
  const form = page.getByRole('dialog', { name: 'New wallet' });
  await form.getByLabel('Name').fill('School fees');
  await form.getByRole('radio', { name: 'Teal' }).click();
  await form.getByLabel('Target amount (optional)').fill('10000');
  await form.getByLabel('Target date (optional)').fill('15012099'); // typed as digits, shown as dd/mm/yyyy
  await expect(form.getByLabel('Target date (optional)')).toHaveValue('15/01/2099');
  await form.getByRole('button', { name: 'Create wallet' }).click();
  await expect(form).toBeHidden();

  await page.goto('/wallets');
  await expect(page.getByRole('heading', { name: 'My wallets' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^School fees.*KES 0/ })).toBeVisible();
  await expect(page.getByText(/KES 0 of KES 10,000 · by 15 Jan 2099/)).toBeVisible(); // the target bar, with its date
  await page.getByRole('button', { name: 'New wallet' }).click();
  await page.getByRole('dialog', { name: 'New wallet' }).getByLabel('Name').fill('school FEES');
  await page.getByRole('dialog', { name: 'New wallet' }).getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByText(/already have a wallet called/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^Edit or close/ })).toHaveCount(1); // only School fees: Main can't be edited or closed

  // W3, W4: moving money updates both balances at once, and the total never changes.
  await page.getByRole('button', { name: 'Move money' }).click();
  const move = page.getByRole('dialog', { name: 'Move money' });
  await move.getByLabel('Amount').fill(String(main.balance / 100 + 1));
  await expect(move.getByText(`You have ${kes(main.balance)} in Main.`)).toBeVisible(); // can't move more than the balance
  await expect(move.getByRole('button', { name: /^Move/ })).toBeDisabled();
  await move.getByLabel('Amount').fill('1500');
  await move.getByRole('button', { name: 'Move KES 1,500' }).click();
  await expect(page.getByText('Moved KES 1,500 to School fees.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^School fees.*KES 1,500/ })).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`^Main.*${kes(main.balance - 150_000)}`) })).toBeVisible();
  const after = await api(page);
  expect(after.total).toBe(total);
  expect(after.wallets.reduce((s, w) => s + w.balance, 0)).toBe(total);
  await expect(page.getByText(`Total ${kes(total)}`)).toBeVisible();
  await expectAccessible(page, 'My wallets');

  // Open School fees: the Wallet tab follows (card, activity), and the move is in its activity.
  await page.getByRole('button', { name: /^School fees.*KES 1,500/ }).click();
  await expect(page).toHaveURL(/\/wallet$/);
  const card = page.getByRole('region', { name: 'School fees' });
  await expect(card).toContainText('KES 1,500');
  await expect(page.getByRole('button', { name: /\+KES 1,500/ }).first()).toBeVisible();

  // W5: it can't be closed while it holds money. Move it back, then close it.
  await page.getByRole('button', { name: 'Edit this wallet' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit wallet' });
  await edit.getByRole('button', { name: 'Close wallet' }).click();
  await expect(edit.getByText('Move the KES 1,500 out first.')).toBeVisible();
  await expect(edit.getByRole('button', { name: 'Close wallet' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Move money' }).click();
  const back = page.getByRole('dialog', { name: 'Move money' });
  const schoolId = (await api(page)).wallets.find((w) => w.name === 'School fees')!.id;
  await expect(back.getByLabel('From', { exact: true })).toContainText('School fees'); // it opens on the wallet that's showing
  await back.getByLabel('To', { exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Move to' }).getByRole('button', { name: /^School fees/ })).toBeDisabled(); // From can never equal To
  await page.getByRole('dialog', { name: 'Move to' }).getByRole('button', { name: /^Main wallet/ }).click();
  await back.getByLabel('Amount').fill('1500');
  await back.getByRole('button', { name: 'Move KES 1,500' }).click();
  await expect(page.getByText('Moved KES 1,500 to Main.')).toBeVisible();
  await page.getByRole('button', { name: 'Edit this wallet' }).click();
  await page.getByRole('dialog', { name: 'Edit wallet' }).getByRole('button', { name: 'Close wallet' }).click();
  await page.getByRole('dialog', { name: 'Edit wallet' }).getByRole('button', { name: 'Close wallet' }).last().click();
  await expect(page.getByText('School fees closed')).toBeVisible();

  // Closed: gone from the lists, and the card is back on Main with everything it had.
  const end = await api(page);
  expect(end.wallets.map((w) => w.name)).toEqual(['Main']);
  expect(end.total).toBe(total);
  await expect(page.getByRole('region', { name: 'My wallet' })).toContainText(kes(total));
});
