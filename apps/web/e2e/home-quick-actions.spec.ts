import { expect, test } from '@playwright/test';
import { expectAccessible, signIn } from './helpers';

// home.md Phase 2 (checks H4, H5): quick actions with the right preselection, and contributions this period.

test('H4, H5: quick actions open the right flow, and Home shows who has paid this period', async ({ page }) => {
  await signIn(page, 'amina');
  const actions = page.getByRole('navigation', { name: 'Quick actions' });
  await expect(actions.getByRole('button', { name: 'Send' })).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Pay a group' })).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Lend' })).toBeVisible(); // lending is on in the demo seed
  await expect(actions.getByRole('link', { name: 'Wallets' })).toHaveAttribute('href', '/wallets');
  await expectAccessible(page, 'Home with quick actions');

  // H5: Pay a group opens Send with the Group tab selected; Send opens on Person.
  await actions.getByRole('button', { name: 'Pay a group' }).click();
  const sheet = page.getByRole('dialog', { name: 'Send money' });
  await expect(sheet.getByRole('tab', { name: 'Group' })).toHaveAttribute('aria-selected', 'true');
  await expect(sheet.getByRole('button', { name: /Umoja Women Chama/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await actions.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('dialog', { name: 'Send money' }).getByRole('tab', { name: 'Person' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await actions.getByRole('button', { name: 'Lend' }).click();
  await expect(page.getByRole('dialog', { name: 'Lend to a member' })).toBeVisible();
  await page.keyboard.press('Escape');

  // H4: one row per group with the period, "X of Y paid" and my own status; it opens the status screen.
  const section = page.getByRole('region', { name: 'Contributions this period' });
  const row = section.getByRole('link', { name: /Umoja Women Chama/ });
  await expect(row).toContainText(/\d of 5 paid/);
  await expect(row).toContainText(/You ✓ paid|You haven't paid/);
  await row.click();
  await expect(page).toHaveURL(/\/groups\/[^/]+\/contributions$/);
});
