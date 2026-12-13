import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export const PIN = '1357';
export const PHONES = {
  wanjiku: '0700000001',
  otieno: '0700000002',
  amina: '0700000003',
  brian: '0700000004',
  grace: '0700000005',
  faith: '0700000006',
  david: '0700000007',
  peter: '0700000008',
} as const;
export const NAMES = {
  wanjiku: 'Wanjiku Kamau',
  otieno: 'Otieno Ochieng',
  amina: 'Amina Hassan',
  brian: 'Brian Mwangi',
  grace: 'Grace Njeri',
  faith: 'Faith Wambui',
  david: 'David Kiprop',
  peter: 'Peter Kariuki',
} as const;
export type Persona = keyof typeof NAMES;

/** Sign in through the real sign-in form (phone + passcode). */
export async function signIn(page: Page, who: Persona) {
  await page.goto('/signin');
  await page.getByLabel('Phone number or email').fill(PHONES[who]);
  await page.getByLabel('Passcode').fill(PIN); // submits on the 4th digit
  await expect(page).not.toHaveURL(/signin|welcome/);
}

export async function openDemo(page: Page) {
  const direct = page.getByRole('button', { name: 'Open demo tools' });
  if (await direct.isVisible()) {
    await direct.click();
  } else {
    // On the group screen (phone) Demo tools sit in the group ⋮ menu.
    await page.getByRole('button', { name: 'Group menu' }).click();
    await page.getByRole('dialog', { name: 'Group menu' }).getByRole('button', { name: /^Demo tools/ }).click();
  }
  return page.getByRole('dialog', { name: 'Demo tools' });
}

/** Demo → Switch person, the way the presenter does it. */
export async function switchTo(page: Page, who: Persona) {
  const demo = await openDemo(page);
  await demo.getByRole('tab', { name: 'Switch person' }).click();
  await demo.getByRole('button', { name: new RegExp(NAMES[who]) }).click();
  await expect(page.getByText(`Signed in as ${NAMES[who]}`).first()).toBeVisible();
  await expect(demo).toBeHidden();
}

export async function advanceClock(page: Page, label: '+1 day' | '+73 hours' | '+31 days' | '+65 days') {
  const demo = await openDemo(page);
  await demo.getByRole('tab', { name: 'Clock & jobs' }).click();
  await demo.getByRole('button', { name: label }).click();
  await expect(page.getByText(/^Moved forward/).first()).toBeVisible();
  await closeSheet(page);
}

export async function closeSheet(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Bottom nav / sidebar → Wallet (SCRUM-104: Money became Wallet). */
export async function openWallet(page: Page) {
  await page.getByRole('link', { name: 'Wallet', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Wallet', exact: true })).toBeVisible();
}

/** Wallet → Wallet details → Loans: loans stay one tap from the Wallet tab (wallet.md WL7). */
export async function openLoans(page: Page) {
  await openWallet(page);
  await page.getByRole('link', { name: /^Loans/ }).click();
  await expect(page.getByRole('heading', { name: 'Loans', exact: true })).toBeVisible();
}

/** The wallet balance the API reports (cents). [API] GET /api/wallet, else today's /api/savings wallet. */
export async function walletBalance(page: Page): Promise<number> {
  const r = await page.request.get('/api/wallet');
  if (r.ok()) return (await r.json()).balance;
  return (await (await page.request.get('/api/savings')).json()).wallet.balance;
}

export async function openGroup(page: Page, name = 'Umoja Women Chama') {
  await page.goto('/groups');
  await page.getByRole('link', { name: new RegExp(name) }).first().click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

/** axe-core WCAG 2.0/2.1 A and AA scan; fails on critical or serious issues (SCRUM-54 / BL-074). */
export async function expectAccessible(page: Page, screen: string) {
  // @axe-core/playwright brings its own playwright-core typings; the runtime Page is the same.
  const results = await new AxeBuilder({ page: page as unknown as ConstructorParameters<typeof AxeBuilder>[0]['page'] }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const blocking = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  expect(
    blocking.map((v) => `${v.id} (${v.impact}): ${v.help} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`),
    `axe violations on ${screen}`,
  ).toEqual([]);
}
