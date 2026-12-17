import { test, expect, type Page } from '@playwright/test';
import { advanceClock, closeSheet, expectAccessible, openDemo, openGroup, openLoans, openWallet, signIn, walletBalance, switchTo } from './helpers';

/**
 * docs/DEMO.md, step by step, at phone and desktop sizes. Steps depend on each other
 * (they move money and the demo clock), so they run in order on one page.
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(60_000);

let page: Page;
test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext();
  page = await context.newPage();
});
test.afterAll(async () => {
  await page.context().close();
});

const availableKes = async (p: Page) => {
  const txt = await p.getByText('Available', { exact: true }).locator('xpath=following-sibling::*[1]').innerText();
  return Number(txt.replace(/[^0-9]/g, ''));
};

test('1. The group: home, wallet, contribute KES 5,000 through simulated M-Pesa', async () => {
  await signIn(page, 'wanjiku');
  await expect(page.getByText('Umoja Women Chama').first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'My wallet' })).toBeVisible(); // the wallet card, not savings (SCRUM-104)
  await expectAccessible(page, 'Home');

  await openGroup(page);
  for (const label of ['Available', 'On hold']) await expect(page.getByText(label, { exact: true })).toBeVisible();
  await expect(page.getByText(/lent to members/)).toBeVisible();
  await expect(page.getByRole('tab', { name: /Activity/ })).toHaveAttribute('aria-selected', 'true');
  await expectAccessible(page, 'Group');
  const before = await availableKes(page);

  await page.getByRole('button', { name: 'Contribute' }).click();
  const sheet = page.getByRole('dialog', { name: 'Contribute' });
  await expect(sheet.getByLabel('Amount')).toHaveValue('5,000'); // prefilled with the agreed contribution, formatted
  await sheet.getByLabel('Amount').fill('5000');
  await sheet.getByRole('radio', { name: /^M-Pesa/ }).click(); // the sheet defaults to My wallet when it covers the amount
  await sheet.getByRole('button', { name: 'Pay KES 5,000 with M-Pesa' }).click();

  const stk = page.getByRole('dialog', { name: 'Contribute with M-Pesa' });
  await expect(stk.getByText(/Do you want to pay KES 5,000/)).toBeVisible();
  // The balance must not move until M-Pesa confirms.
  expect(await availableKes(page)).toBe(before);
  await stk.getByLabel('Enter M-PESA PIN').fill('1234');
  await stk.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Payment confirmed')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect.poll(() => availableKes(page)).toBe(before + 5000);
  // Activity row: title is the person, caption "Contribution · 14:33", amount on the right.
  await expect(page.getByRole('button', { name: /Wanjiku Kamau\s*Contribution.*\+KES 5,000/ }).first()).toBeVisible();

  // Every member gets an SMS.
  await switchTo(page, 'grace');
  const demo = await openDemo(page);
  await demo.getByRole('tab', { name: 'SMS inbox' }).click();
  await expect(demo.getByText(/5,000/).first()).toBeVisible();
  await closeSheet(page);
});

test('2. Three-official approvals: welfare payout 1 → 2 → 3 of 3, then Completed', async () => {
  await switchTo(page, 'wanjiku');
  await openGroup(page);
  await page.getByRole('tab', { name: /Requests/ }).click();
  const welfare = page.locator('a').filter({ hasText: 'KES 8,000' }).first();
  await expect(welfare.getByText('Awaiting approvals')).toBeVisible();
  await expect(welfare.getByLabel('Approved')).toHaveCount(1);

  await switchTo(page, 'otieno');
  await page.getByRole('link', { name: 'Approvals' }).first().click();
  await expectAccessible(page, 'Approvals');
  await page.getByRole('button', { name: 'Approve' }).first().click();
  await expect(page.getByText('Approved (2 of 3).')).toBeVisible();

  await switchTo(page, 'amina');
  await page.getByRole('link', { name: 'Approvals' }).first().click();
  await page.getByRole('button', { name: 'Approve' }).first().click();
  await expect(page.getByText('Third approval — the money is on its way.')).toBeVisible();

  await openGroup(page);
  await page.getByRole('tab', { name: /Requests/ }).click();
  await expect(page.locator('a').filter({ hasText: 'KES 8,000' }).first().getByText('Completed')).toBeVisible({ timeout: 20_000 });
});

async function requestPayout(p: Page, amount: string, phone: string, reason: string) {
  await openGroup(p);
  await p.getByRole('button', { name: 'Payout', exact: true }).click();
  const sheet = p.getByRole('dialog', { name: 'Request a payout' });
  await sheet.getByLabel('Amount').fill(amount);
  await sheet.getByLabel('M-Pesa number').fill(phone);
  await sheet.getByLabel('Reason (members will see this)').fill(reason);
  await sheet.getByRole('button', { name: 'Send for approval' }).click();
  await expect(sheet).toBeHidden();
}

test('2.4 Failed payout to 0711 000 999 returns the money and every member sees the reason', async () => {
  await switchTo(page, 'wanjiku');
  await requestPayout(page, '2000', '0711 000 999', 'Demo failure case');
  for (const who of ['wanjiku', 'otieno', 'amina'] as const) {
    await switchTo(page, who);
    await page.getByRole('link', { name: 'Approvals' }).first().click();
    // Screens load on demand, so wait for the list to settle before counting what is in it.
    await expect(page.getByRole('heading', { name: 'Approvals', exact: true })).toBeVisible();
    await expect(page.getByLabel('Loading')).toHaveCount(0);
    const pending = page.getByRole('link', { name: /Demo failure case/ });
    if ((await pending.count()) === 0) continue; // the requester may already have approved
    await page.locator('article', { has: pending }).getByRole('button', { name: /^Approve/ }).click();
    await expect(page.getByText(/Approved \(\d of 3\)\.|Third approval/).first()).toBeVisible();
  }
  await switchTo(page, 'brian');
  await openGroup(page);
  await page.getByRole('tab', { name: /Requests/ }).click();
  const failed = page.getByRole('link', { name: /Demo failure case/ });
  await expect(failed.getByText('Failed — funds returned')).toBeVisible({ timeout: 20_000 });
  await expect(failed.getByText(/The money is back in the group wallet/)).toBeVisible();
});

test('3.1 Loan vote: Wanjiku and Otieno vote For, the vote passes', async () => {
  await switchTo(page, 'wanjiku');
  await openGroup(page);
  await page.getByRole('tab', { name: /Votes/ }).click();
  const loanVote = page.locator('div.p-4', { hasText: /Loan of KES 8,000 to Brian Mwangi/ });
  await expect(loanVote).toBeVisible();
  await loanVote.getByRole('button', { name: 'For' }).click();
  await expect(page.getByText(/^Vote recorded/).first()).toBeVisible();

  await switchTo(page, 'otieno');
  await openGroup(page);
  await page.getByRole('tab', { name: /Votes/ }).click();
  await page.locator('div.p-4', { hasText: /Loan of KES 8,000 to Brian Mwangi/ }).getByRole('button', { name: 'For' }).click();
  await expect(page.getByText('Vote recorded — the proposal passed')).toBeVisible();
});

test('3.2 Loan release: all three officials approve in Approvals', async () => {
  for (const who of ['wanjiku', 'otieno', 'amina'] as const) {
    await switchTo(page, who);
    await page.getByRole('link', { name: 'Approvals' }).first().click();
    const release = page.locator('article', { has: page.getByRole('link', { name: /Brian Mwangi|School fees/ }) });
    await release.getByRole('button', { name: /^Approve/ }).first().click();
    await expect(page.getByText(/Approved \(\d of 3\)\.|Third approval — the money is on its way\./).first()).toBeVisible();
  }
});

test('3.3 Brian sees his schedule and repays with M-Pesa', async () => {
  await switchTo(page, 'brian');
  await openLoans(page);
  const loan = page.getByRole('link', { name: /School fees/ });
  await expect(loan.getByText('Active')).toBeVisible({ timeout: 20_000 });
  await loan.click();
  await expect(page.getByRole('heading', { name: 'Repayment schedule' }).or(page.getByText('Repayment schedule'))).toBeVisible();
  const schedule = page.getByRole('table', { name: 'Repayment schedule' }).or(page.getByRole('list', { name: 'Repayment schedule' }));
  await expect(schedule).toContainText('Principal');
  await expect(schedule.locator('tbody tr, li')).toHaveCount(4);
  await expectAccessible(page, 'Loan detail');
  await page.getByRole('button', { name: 'Repay with M-Pesa' }).click();
  const sheet = page.getByRole('dialog', { name: 'Repay loan' });
  await sheet.getByLabel('Amount').fill('2000');
  await sheet.getByRole('button', { name: /^Pay KES [\d,]+ with M-Pesa$/ }).click();
  const stk = page.getByRole('dialog', { name: 'Repay with M-Pesa' });
  await stk.getByLabel('Enter M-PESA PIN').fill('4321');
  await stk.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Payment confirmed')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Payments', { exact: true })).toBeVisible();
});

test('3.4 Eligibility: KES 200,000 fails the 50%-of-free-balance rule and says why', async () => {
  await openGroup(page);
  await page.getByRole('link', { name: 'Borrow' }).click();
  await expect(page.getByRole('heading', { name: /^Borrow from/ })).toBeVisible();
  await page.getByRole('textbox', { name: 'Amount' }).fill('200000');
  await page.getByLabel('What is it for?').fill('Big plans');
  await expect(page.getByLabel('Failed').first()).toBeVisible();
  await expect(page.getByText(/50%/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send to members for a vote' })).toBeDisabled();
  await expectAccessible(page, 'Borrow');
});

test('4.1 A payout left waiting (2.5 no longer fast-forwards: it would close the loan vote)', async () => {
  await switchTo(page, 'wanjiku');
  await requestPayout(page, '1500', '0722 000 111', 'Expiry demo');
  await page.getByRole('tab', { name: /Requests/ }).click();
  await expect(page.getByRole('link', { name: /Expiry demo/ }).getByText('Awaiting approvals')).toBeVisible();
});

test('4.2–4.3 +31 days: request Expired; +65 days: Grace overdue, penalties, wallet offset', async () => {
  await advanceClock(page, '+31 days');
  await openGroup(page);
  await page.getByRole('tab', { name: /Requests/ }).click();
  await expect(page.getByRole('link', { name: /Expiry demo/ }).getByText('Expired')).toBeVisible({ timeout: 20_000 });
  await advanceClock(page, '+65 days');

  await switchTo(page, 'grace');
  await openLoans(page);
  const loan = page.getByRole('link', { name: /vegetable stall/i });
  await expect(loan.getByText('30+ days overdue')).toBeVisible();
  await loan.click();
  await expect(page.getByText(/More than 30 days overdue/)).toBeVisible();
  // Penalties were charged on the overdue instalments…
  const schedule = page.getByRole('table', { name: 'Repayment schedule' }).or(page.getByRole('list', { name: 'Repayment schedule' }));
  const overdueRow = schedule.locator('tbody tr, li').filter({ hasText: /overdue/i }).first();
  await expect(overdueRow.locator('[data-penalty]')).toContainText(/KES [\d,.]+/);
  // …and the consented offset paid penalties → interest → principal from the wallet.
  await expect(page.getByText(/From your wallet \(consented offset\) · penalties KES [\d,.]+ → interest KES [\d,.]+ → principal/).first()).toBeVisible();
});

/**
 * No savings anywhere on the screen (SCRUM-104 AT1), with the wallet card and its actions present.
 */
async function noSavingsUi(page: Page) {
  const savings = /savings|\bsave\b|% a year/i;
  for (const role of ['heading', 'tab', 'navigation'] as const) await expect(page.getByRole(role, { name: savings })).toHaveCount(0);
  await expect(page.getByRole('navigation').first()).not.toContainText(savings);
  await expect(page.getByRole('region', { name: 'My wallet' })).not.toContainText(savings);
  await expect(page.getByText(savings)).toHaveCount(0); // anywhere on the page (AT1), now that the seed has no personal savings
  await expect(page.getByRole('button', { name: 'Add money' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Withdraw' }).first()).toBeVisible();
}

test('4.4 Wanjiku: My wallet card matches the API; no personal savings anywhere (SCRUM-104 AT1)', async () => {
  await switchTo(page, 'wanjiku');
  const kes = (c: number) => `KES ${(c / 100).toLocaleString('en-KE', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
  const balance = await walletBalance(page);
  await page.goto('/');
  const card = page.getByRole('region', { name: 'My wallet' });
  await expect(card).toContainText(kes(balance));
  await noSavingsUi(page);
  await openWallet(page);
  await expect(page.getByRole('region', { name: 'My wallet' })).toContainText(kes(balance));
  await noSavingsUi(page);
  await expectAccessible(page, 'Wallet');
});

test('5. Operations console as David: overview, KYC review, STR, reconciliation, audit log', async () => {
  await switchTo(page, 'david');
  await expect(page).toHaveURL(/\/ops/);
  await expect(page.getByText('Ledger balanced')).toBeVisible();
  await expectAccessible(page, 'Ops overview');

  await page.getByRole('tab', { name: 'KYC review' }).click();
  const peter = page.locator('div.p-4', { hasText: 'Peter Kariuki' }).first();
  await peter.getByRole('button', { name: 'Approve' }).click();
  const confirm = page.getByRole('dialog', { name: 'Approve Peter Kariuki' });
  await confirm.getByLabel('Reason (recorded in the audit log)').fill('Documents checked manually');
  await confirm.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('Peter Kariuki verified — the user has been notified.')).toBeVisible();
  await expectAccessible(page, 'Ops KYC review');

  await page.getByRole('tab', { name: 'Monitoring' }).click();
  const alert = page.locator('div.p-4', { hasText: /120,000/ }).filter({ has: page.getByRole('button', { name: 'File STR' }) }).first();
  await expect(alert).toBeVisible();
  await alert.getByRole('button', { name: 'File STR' }).click();
  const str = page.getByRole('dialog', { name: 'File a suspicious transaction report' });
  await str.getByLabel('Narrative for the Financial Reporting Centre').fill('Contribution far above the group norm from a new account.');
  await str.getByRole('button', { name: 'File report' }).click();
  await expect(str).toBeHidden();
  await expect(page.getByText(/^STR \S+/).first()).toBeVisible();
  await expectAccessible(page, 'Ops monitoring');

  const demo = await openDemo(page);
  await demo.getByRole('tab', { name: 'Clock & jobs' }).click();
  await demo.getByRole('button', { name: 'Add an unmatched M-Pesa statement line' }).click();
  await expect(page.getByText('Unmatched partner line added')).toBeVisible();
  await closeSheet(page);
  await page.getByRole('tab', { name: 'Reconciliation' }).click();
  await expect(page.getByRole('button', { name: 'Resolve' }).first()).toBeVisible();
  await expectAccessible(page, 'Ops reconciliation');

  await page.getByRole('tab', { name: 'Audit log' }).click();
  await expect(page.getByText(/kyc|outflow|ledger/i).first()).toBeVisible();
  await expectAccessible(page, 'Ops audit log');
});

// A 1×1 PNG: enough for the browser to decode and downscale like a real photo.
const PHOTO = {
  name: 'photo.png',
  mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
};

test('6. Sign up live: OTP from the on-screen SMS inbox → profile → passcode → KYC verified', async () => {
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/welcome|signin/);
  await page.goto('/welcome');
  await expectAccessible(page, 'Welcome');
  await page.getByRole('link', { name: 'Create an account' }).or(page.getByRole('button', { name: 'Create an account' })).first().click();

  await page.getByLabel('Phone number').fill('0712 555 010');
  await page.getByRole('button', { name: 'Send code' }).click();
  const sms = page.getByText(/\b\d{6}\b/).filter({ hasText: /code/i }).first();
  await expect(sms).toBeVisible();
  const code = (await sms.innerText()).match(/\b(\d{6})\b/)![1];
  await page.getByLabel('6-digit code').fill(code);
  await page.getByRole('button', { name: 'Verify' }).click();

  // Step 2: email, confirmed with a code from the demo inbox (spec S3).
  await expect(page.getByRole('heading', { name: "What's your email?" })).toBeVisible();
  await page.getByLabel('Email').fill('akinyi.otieno@example.com');
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const mail = page.locator('li').filter({ hasText: /\b\d{6}\b/ }).first();
  await expect(mail).toBeVisible();
  const emailCode = (await mail.innerText()).match(/\b(\d{6})\b/)![1];
  await page.getByLabel('6-digit code').fill(emailCode); // submits on the 6th digit

  await expect(page.getByRole('heading', { name: "What's your name?" })).toBeVisible();
  await expectAccessible(page, 'Profile step');
  await page.getByLabel('First name').fill('Akinyi');
  await page.getByLabel('Surname').fill("O'Tieno-Wa"); // apostrophes and hyphens are allowed
  await page.getByLabel('National ID number').fill('31415926');
  await page.getByLabel('Date of birth').fill('17/05/1994'); // dd/mm/yyyy, never US order
  await page.getByRole('checkbox', { name: /Terms of Service/ }).check();
  await page.getByRole('checkbox', { name: /Privacy Notice/ }).check();
  await page.getByRole('checkbox', { name: /identity checks/ }).check();
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { name: 'Create a passcode' })).toBeVisible();
  // An easy code is refused with the reason, and a mismatched confirmation fails.
  await page.getByLabel('New passcode').fill('1234');
  await page.getByLabel('Confirm passcode').fill('1234');
  await page.getByRole('button', { name: 'Set passcode' }).click();
  await expect(page.getByText('Choose a harder passcode.', { exact: false })).toBeVisible();
  // The birth year (born 1994) is refused too: first as typed on the profile step, then from
  // /api/me after a reload, which is what someone resuming sign-up later would hit.
  for (const reload of [false, true]) {
    if (reload) {
      await page.evaluate(() => sessionStorage.clear());
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Create a passcode' })).toBeVisible();
    }
    await page.getByLabel('New passcode').fill('1994');
    await page.getByLabel('Confirm passcode').fill('1994');
    await page.getByRole('button', { name: 'Set passcode' }).click();
    await expect(page.getByText('Choose a harder passcode.', { exact: false })).toBeVisible();
  }
  await page.getByLabel('New passcode').fill('4826');
  await page.getByLabel('Confirm passcode').fill('4862');
  await page.getByRole('button', { name: 'Set passcode' }).click();
  await expect(page.getByText("The passcodes don't match. Try again.")).toBeVisible();
  await page.getByLabel('Confirm passcode').fill('4826');
  await page.getByRole('button', { name: 'Set passcode' }).click();
  // Wait for the passcode to be saved (the app routes away from this step) before navigating,
  // otherwise /verify can load first and bounce back to an empty passcode form.
  await expect(page.getByRole('heading', { name: 'Create a passcode' })).toBeHidden();
  expect(await page.evaluate(() => sessionStorage.getItem('walletpro.signup.birthYear'))).toBeNull(); // forgotten once set
  // Headless Chromium has no platform authenticator, so the biometrics step is skipped (spec S6)
  // and the success screen lists what's done and what's pending (spec S7).
  await expect(page.getByRole('heading', { name: "You're all set, Akinyi" })).toBeVisible();
  await expect(page.getByText('Email verified')).toBeVisible();
  await expect(page.getByText('Biometrics off, turn on in Profile')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Finish verifying your identity' })).toBeVisible();
  await expectAccessible(page, 'Sign-up success');

  await page.goto('/verify');
  await expect(page.getByRole('heading', { name: 'Verify your identity' })).toBeVisible();
  await expectAccessible(page, 'KYC capture');
  const files = page.locator('input[type=file]');
  await files.nth(0).setInputFiles(PHOTO);
  await files.nth(1).setInputFiles(PHOTO);
  await page.getByRole('button', { name: 'Submit for verification' }).click();
  await expect(page.getByText("You're verified")).toBeVisible({ timeout: 20_000 });
});
