import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { advance, call, ok, one, pool, q, setup, teardown, user, type TestUser } from './helpers.js';
import { buildP2pSchedule, addMonthsIso, expireP2pOffers, runP2pLoanJobs } from '../src/modules/p2p.js';

/** SCRUM-100 P2P lending. The feature is off by default; these tests switch it on. Test users' passcode is 2580. */
before(async () => {
  await setup();
  await q(pool, `update platform_settings set value = 'true' where key = 'p2p_lending_enabled'`);
});
after(async () => { await teardown(); await pool.end(); });

const ledgerSum = async () => Number((await one(pool, `select coalesce(sum(amount),0)::bigint as s from ledger_entries`)).s);
const wallet = async (u: TestUser) => (await ok(u, 'GET', '/api/wallet')).wallet;
let n = 0;
const key = () => `k-${Date.now()}-${++n}`;

async function funded(kes: number, opts: { name?: string } = {}) {
  const u = await user(opts);
  if (kes) await ok(u, 'POST', '/api/demo/bank/credit', { amount: kes });
  return u;
}
const terms = (over: Record<string, unknown> = {}) => ({ amount: 5000, ratePct: 5, termCount: 2, termUnit: 'months', repayment: 'instalments', ...over });
const offer = (lender: TestUser, borrower: TestUser, over: Record<string, unknown> = {}) =>
  call(lender, 'POST', '/api/p2p/offers', { ...terms(), toUserId: borrower.id, passcode: '2580', idempotencyKey: key(), ...over });
const okOffer = async (lender: TestUser, borrower: TestUser, over: Record<string, unknown> = {}) => {
  const r = await offer(lender, borrower, over);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.offer;
};
const accept = (b: TestUser, id: string, over: Record<string, unknown> = {}) => call(b, 'POST', `/api/p2p/offers/${id}/accept`, { consent: true, passcode: '2580', ...over });
const repay = (b: TestUser, loanId: string, amount: number, over: Record<string, unknown> = {}) => call(b, 'POST', `/api/p2p/loans/${loanId}/repay`, { amount, passcode: '2580', idempotencyKey: key(), ...over });

describe('P2P schedule maths', () => {
  test('flat interest for the whole period; equal instalments with the rounding on the last; weeks and months', () => {
    const t = { principal: 500_000, rateBps: 500, termCount: 2, termUnit: 'months' as const, repayment: 'instalments' as const, lateFeeBps: 0 };
    const s = buildP2pSchedule(t, '2026-12-16');
    assert.deepEqual([s.interest, s.total], [25_000, 525_000]);
    assert.deepEqual(s.schedule.map((r) => [r.dueDate, r.amount]), [['2027-01-16', 262_500], ['2027-02-16', 262_500]]);
    const single = buildP2pSchedule({ ...t, repayment: 'single' }, '2026-12-16');
    assert.deepEqual(single.schedule, [{ n: 1, dueDate: '2027-02-16', amount: 525_000 }]);
    const odd = buildP2pSchedule({ ...t, principal: 100_000, rateBps: 333, termCount: 3, termUnit: 'weeks' }, '2026-12-16');
    assert.equal(odd.schedule.reduce((s, r) => s + r.amount, 0), odd.total, 'the instalments always add up to the total');
    assert.deepEqual(odd.schedule.map((r) => r.dueDate), ['2026-12-23', '2026-12-30', '2027-01-06']);
    assert.equal(addMonthsIso('2027-01-31', 1), '2027-02-28', 'month-end clamp');
    assert.equal(buildP2pSchedule({ ...t, rateBps: 0 }, '2026-12-16').interest, 0);
  });
});

describe('SCRUM-100 the feature is switched off until the owner and legal turn it on', () => {
  test('off: offers and accepting are refused; the UI is told', async () => {
    await q(pool, `update platform_settings set value = 'false' where key = 'p2p_lending_enabled'`);
    try {
      const [a, b] = [await funded(10_000), await funded(0)];
      const r = await offer(a, b);
      assert.deepEqual([r.status, r.body.error.code], [403, 'P2P_LENDING_OFF']);
      assert.equal((await ok(a, 'GET', '/api/p2p/config')).enabled, false);
      assert.equal((await wallet(a)).held, 0);
    } finally {
      await q(pool, `update platform_settings set value = 'true' where key = 'p2p_lending_enabled'`);
    }
    assert.equal((await ok(await user(), 'GET', '/api/p2p/config')).enabled, true);
  });

  test('the config endpoint shows the limits the UI must use, marked not final', async () => {
    const c = await ok(await user(), 'GET', '/api/p2p/config');
    assert.deepEqual([c.limits.maxRatePct, c.limits.maxTermMonths, c.limits.minAmount, c.limits.maxAmount, c.limits.offerExpiryHours], [10, 6, 10_000, 5_000_000, 72]);
    assert.deepEqual([c.lateFeesAllowed, c.final], [false, false]);
  });
});

describe('SCRUM-100 offer', () => {
  test('AT1: KES 5,000 at 5% for 2 months → a KES 5,000 hold; the borrower sees KES 5,250 and the schedule', async () => {
    const a = await funded(10_000);
    const b = await funded(0, { name: 'Wanjiku Kamau' });
    const o = await okOffer(a, b, { note: 'For the shop' });
    assert.equal(o.status, 'offered');
    assert.deepEqual([(await wallet(a)).held, (await wallet(a)).available, (await wallet(a)).balance], [500_000, 500_000, 1_000_000]);
    assert.equal(await ledgerSum(), 0);
    const seen = (await ok(b, 'GET', `/api/p2p/offers/${o.id}`)).offer;
    assert.equal(seen.role, 'borrower');
    assert.equal(seen.lender.name, a.name);
    assert.deepEqual([seen.disclosure.totalInterest, seen.disclosure.totalToRepay], [25_000, 525_000]);
    assert.equal(seen.disclosure.schedule.length, 2);
    assert.equal(seen.disclosure.schedule[0].amount, 262_500);
    assert.match(seen.terms.inWords, /^5% for the whole 2 months, repaid in 2 monthly instalments$/);
    assert.equal(seen.disclosure.lateFee, null, 'no fee shown when none is configured');
    assert.ok(seen.disclosure.effectiveAnnualPct > 0);
    const nt = await one(pool, `select title, body from notifications where user_id = $1 and kind = 'p2p'`, [b.id]);
    assert.match(nt.title, /offered you a KES 5,000 loan/);
    assert.match(nt.body, /repay KES 5,250 in total/);
    const sms = await one(pool, `select count(*)::int as n from message_outbox where recipient = $1 and body like '%KES 5,000 loan%'`, [b.phone]);
    assert.equal(Number(sms.n), 1);
    assert.equal(await ledgerSum(), 0);
  });

  test('the quote shows the same total before any offer', async () => {
    const q1 = await ok(await user(), 'POST', '/api/p2p/quote', terms({ repayment: 'single' }));
    assert.deepEqual([q1.totalToRepay, q1.schedule.length, q1.schedule[0].amount], [525_000, 1, 525_000]);
  });

  test('AT2: a rate, term, amount or late fee beyond the config is refused with the limit shown', async () => {
    const [a, b] = [await funded(100_000), await user()];
    const rate = await offer(a, b, { ratePct: 10.5 });
    assert.deepEqual([rate.status, rate.body.error.code], [400, 'RATE_TOO_HIGH']);
    assert.match(rate.body.error.message, /at most 10% for the whole period/);
    assert.deepEqual(rate.body.error.details, { limit: 10 });
    const term = await offer(a, b, { termCount: 7 });
    assert.equal(term.body.error.code, 'TERM_TOO_LONG');
    assert.match(term.body.error.message, /at most 6 months/);
    assert.equal((await offer(a, b, { termCount: 27, termUnit: 'weeks' })).body.error.code, 'TERM_TOO_LONG');
    assert.equal((await offer(a, b, { amount: 50_000.01 })).body.error.code, 'AMOUNT_TOO_HIGH');
    assert.equal((await offer(a, b, { amount: 99 })).body.error.code, 'AMOUNT_TOO_LOW');
    const fee = await offer(a, b, { lateFeePct: 5 });
    assert.deepEqual([fee.status, fee.body.error.code], [400, 'LATE_FEE_NOT_ALLOWED']);
    assert.equal((await wallet(a)).held, 0, 'nothing was held');
    // The caps are config.
    process.env.P2P_MAX_RATE_PCT = '20';
    process.env.P2P_MAX_LATE_FEE_PCT = '5';
    try {
      assert.equal((await offer(a, b, { ratePct: 15, lateFeePct: 5 })).status, 200);
      assert.equal((await offer(a, b, { lateFeePct: 5.5 })).body.error.code, 'LATE_FEE_NOT_ALLOWED');
    } finally {
      delete process.env.P2P_MAX_RATE_PCT;
      delete process.env.P2P_MAX_LATE_FEE_PCT;
    }
  });

  test('AT7/AC7: yourself, an unverified borrower and an unverified lender are refused; so are a wrong passcode and too little money', async () => {
    const a = await funded(10_000);
    const pending = await user({ kyc: 'pending' });
    assert.deepEqual([(await offer(a, a)).status, (await offer(a, a)).body.error.code], [400, 'SELF_LOAN']);
    assert.equal((await offer(a, pending)).body.error.code, 'BORROWER_NOT_VERIFIED');
    assert.equal((await offer(pending, a)).body.error.code, 'KYC_REQUIRED');
    assert.equal((await offer(a, { id: '00000000-0000-4000-8000-000000000000' } as TestUser)).status, 404);
    const b = await user();
    assert.equal((await offer(a, b, { passcode: '1111' })).body.error.code, 'WRONG_PASSCODE');
    const poor = await funded(1000);
    assert.equal((await offer(poor, b)).body.error.code, 'INSUFFICIENT_FUNDS');
    assert.equal((await wallet(a)).held, 0);
  });

  test('a double tap with one key makes one offer and one hold', async () => {
    const [a, b] = [await funded(10_000), await user()];
    const body = { ...terms(), toUserId: b.id, passcode: '2580', idempotencyKey: 'offer-once-1' };
    const [x, y] = await Promise.all([call(a, 'POST', '/api/p2p/offers', body), call(a, 'POST', '/api/p2p/offers', body)]);
    assert.deepEqual([x.status, y.status], [200, 200]);
    assert.equal(x.body.offer.id, y.body.offer.id);
    assert.equal((await wallet(a)).held, 500_000);
  });

  test('the same money cannot be offered twice', async () => {
    const [a, b] = [await funded(6000), await user()];
    await okOffer(a, b);
    assert.equal((await offer(a, b)).body.error.code, 'INSUFFICIENT_FUNDS');
  });
});

describe('SCRUM-100 accept, decline, withdraw, expire', () => {
  test('AT4: accepting moves KES 5,000 lender → borrower in one posting, consumes the hold, creates the loan and schedule', async () => {
    const [a, b] = [await funded(10_000), await user()];
    const o = await okOffer(a, b);
    assert.equal((await accept(b, o.id, { passcode: '1111' })).body.error.code, 'WRONG_PASSCODE');
    assert.equal((await call(b, 'POST', `/api/p2p/offers/${o.id}/accept`, { passcode: '2580' })).status, 400, 'consent is required');
    assert.equal((await call(a, 'POST', `/api/p2p/offers/${o.id}/accept`, { consent: true, passcode: '2580' })).status, 403, 'the lender cannot accept their own offer');
    const r = await accept(b, o.id);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.message, 'KES 5,000 is in your wallet.');
    assert.deepEqual([(await wallet(a)).balance, (await wallet(a)).held], [500_000, 0]);
    assert.equal((await wallet(b)).balance, 500_000);
    assert.equal(await ledgerSum(), 0);
    const loan = r.body.loan;
    assert.deepEqual([loan.status, loan.displayStatus, loan.totalToRepay, loan.remaining, loan.schedule.length], ['active', 'Active', 525_000, 525_000, 2]);
    assert.equal(loan.counterparty.id, a.id);
    const asLender = (await ok(a, 'GET', `/api/p2p/loans/${loan.id}`)).loan;
    assert.deepEqual([asLender.role, asLender.counterparty.id, asLender.schedule], ['lender', b.id, loan.schedule], 'both sides see the same schedule');
    assert.equal(Number((await one(pool, `select count(*)::int as n from reservations where status = 'active' and account_id = (select id from accounts where id = $1)`, [(await one(pool, `select from_account_id as id from p2p_offers where id = $1`, [o.id])).id])).n), 0);
    assert.equal((await call(b, 'POST', `/api/p2p/offers/${o.id}/accept`, { consent: true, passcode: '2580' })).body.error.code, 'OFFER_CLOSED', 'accepting twice');
    assert.equal((await ok(a, 'GET', '/api/p2p/loans?role=given')).loans.length, 1);
    assert.equal((await ok(b, 'GET', '/api/p2p/loans?role=taken')).loans.length, 1);
    assert.equal((await ok(b, 'GET', '/api/p2p/loans?role=given')).loans.length, 0);
    assert.equal((await call(await user(), 'GET', `/api/p2p/loans/${loan.id}`)).status, 404, 'a stranger sees nothing');
    assert.equal((await call(await user(), 'GET', `/api/p2p/offers/${o.id}`)).status, 404);
  });

  test('accepting twice at the same moment pays once', async () => {
    const [a, b] = [await funded(10_000), await user()];
    const o = await okOffer(a, b);
    const rs = await Promise.all([accept(b, o.id), accept(b, o.id)]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await wallet(b)).balance, 500_000);
    assert.equal(await ledgerSum(), 0);
  });

  test('AT3: declining releases the hold; the lender is told with the reason', async () => {
    const [a, b] = [await funded(10_000), await user()];
    const o = await okOffer(a, b);
    assert.equal((await wallet(a)).available, 500_000);
    assert.equal((await call(a, 'POST', `/api/p2p/offers/${o.id}/decline`, {})).status, 403, 'only the borrower can decline');
    const r = await ok(b, 'POST', `/api/p2p/offers/${o.id}/decline`, { reason: 'Rate is too high' });
    assert.equal(r.offer.status, 'declined');
    assert.deepEqual([(await wallet(a)).held, (await wallet(a)).available], [0, 1_000_000]);
    assert.match((await one(pool, `select body from notifications where user_id = $1 and title = 'Loan offer declined'`, [a.id])).body, /Rate is too high/);
    assert.equal((await call(b, 'POST', `/api/p2p/offers/${o.id}/accept`, { consent: true, passcode: '2580' })).body.error.code, 'OFFER_CLOSED');
    assert.equal(await ledgerSum(), 0);
  });

  test('withdrawing an offer releases the hold; only the lender can', async () => {
    const [a, b] = [await funded(10_000), await user()];
    const o = await okOffer(a, b);
    assert.equal((await call(b, 'POST', `/api/p2p/offers/${o.id}/withdraw`)).status, 403);
    assert.equal((await ok(a, 'POST', `/api/p2p/offers/${o.id}/withdraw`)).offer.status, 'withdrawn');
    assert.equal((await wallet(a)).held, 0);
    assert.equal((await call(a, 'POST', `/api/p2p/offers/${o.id}/withdraw`)).body.error.code, 'OFFER_CLOSED');
  });

  test('AT3: after 72 hours the offer expires, the hold is released, and accepting is refused', async () => {
    const [a, b] = [await funded(10_000), await user()];
    const o = await okOffer(a, b);
    await advance(71);
    assert.equal(await expireP2pOffers(), 0, 'not yet');
    assert.equal((await wallet(a)).held, 500_000);
    await advance(2);
    const lateAccept = await accept(b, o.id);
    assert.deepEqual([lateAccept.status, lateAccept.body.error.code], [409, 'OFFER_EXPIRED']);
    assert.deepEqual([(await wallet(a)).held, (await wallet(a)).available], [0, 1_000_000]);
    assert.equal((await ok(a, 'GET', `/api/p2p/offers/${o.id}`)).offer.status, 'expired');
    assert.equal(await expireP2pOffers(), 0, 'the job is idempotent');
    assert.equal((await wallet(b)).balance, 0);
  });
});

describe('SCRUM-100 repay, reminders and overdue', () => {
  async function activeLoan(over: Record<string, unknown> = {}) {
    const [a, b] = [await funded(10_000), await funded(1000)];
    const o = await okOffer(a, b, over);
    const r = await accept(b, o.id);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return { a, b, loan: r.body.loan };
  }

  test('AT5: an instalment is paid → the borrower is debited, the lender credited, the schedule row says Paid; the loan closes when repaid', async () => {
    const { a, b, loan } = await activeLoan();
    const lenderBefore = (await wallet(a)).balance;
    const borrowerBefore = (await wallet(b)).balance;
    const r = await repay(b, loan.id, 2625);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await wallet(b)).balance, borrowerBefore - 262_500);
    assert.equal((await wallet(a)).balance, lenderBefore + 262_500);
    assert.equal(r.body.loan.schedule[0].status, 'paid');
    assert.equal(r.body.loan.schedule[1].status, 'upcoming');
    assert.equal(r.body.loan.remaining, 262_500);
    assert.equal(r.body.loan.payments.length, 1);
    assert.equal(await ledgerSum(), 0);
    // A part payment goes to the oldest unpaid instalment first.
    const part = await repay(b, loan.id, 1000);
    assert.deepEqual([part.body.loan.schedule[1].paid, part.body.loan.remaining], [100_000, 162_500]);
    assert.match(part.body.message, /KES 1,000 paid\. KES 1,625 to go/);
    const last = await repay(b, loan.id, 1625);
    assert.equal(last.body.loan.status, 'repaid');
    assert.equal(last.body.loan.displayStatus, 'Repaid');
    assert.equal(last.body.message, 'Loan fully repaid.');
    assert.equal((await wallet(a)).balance, lenderBefore + 525_000);
    assert.equal((await repay(b, loan.id, 10)).body.error.code, 'LOAN_REPAID');
    assert.equal(await ledgerSum(), 0);
    assert.match((await one(pool, `select body from notifications where user_id = $1 and title = 'Loan repaid'`, [b.id])).body, /fully repaid/);
  });

  test('repaying: a double tap pays once; more than owed, more than the wallet holds, a wrong passcode and the lender repaying are refused', async () => {
    const { a, b, loan } = await activeLoan();
    const body = { amount: 500, passcode: '2580', idempotencyKey: 'repay-once-1' };
    const [x, y] = await Promise.all([call(b, 'POST', `/api/p2p/loans/${loan.id}/repay`, body), call(b, 'POST', `/api/p2p/loans/${loan.id}/repay`, body)]);
    assert.deepEqual([x.status, y.status], [200, 200]);
    assert.equal([x.body.duplicate, y.body.duplicate].filter(Boolean).length, 1);
    assert.equal((await ok(b, 'GET', `/api/p2p/loans/${loan.id}`)).loan.payments.length, 1);
    assert.equal((await repay(b, loan.id, 6000)).body.error.code, 'OVERPAYMENT');
    const empty = (await ok(b, 'POST', '/api/wallets', { name: 'Empty' })).wallet;
    assert.equal((await repay(b, loan.id, 100, { fromWalletId: empty.id })).body.error.code, 'INSUFFICIENT_FUNDS', 'that wallet has nothing');
    assert.equal((await repay(b, loan.id, 100, { passcode: '1111' })).body.error.code, 'WRONG_PASSCODE');
    assert.equal((await repay(a, loan.id, 100)).status, 403);
  });

  test('AC6: reminders two days before and on the due date; once each, to the borrower', async () => {
    const { b, loan } = await activeLoan();
    const due = loan.schedule[0].dueDate as string;
    const todayStr = (await one(pool, `select to_char((app_now() at time zone 'Africa/Nairobi')::date,'YYYY-MM-DD') as d`)).d as string;
    const toDue = Math.round((new Date(`${due}T00:00:00Z`).getTime() - new Date(`${todayStr}T00:00:00Z`).getTime()) / 86_400_000);
    await advance((toDue - 2) * 24);
    await runP2pLoanJobs();
    await runP2pLoanJobs();
    const soon = Number((await one(pool, `select count(*)::int as n from notifications where user_id = $1 and title = 'Loan payment due soon'`, [b.id])).n);
    assert.equal(soon, 1);
    await advance(48);
    await runP2pLoanJobs();
    await runP2pLoanJobs();
    assert.equal(Number((await one(pool, `select count(*)::int as n from notifications where user_id = $1 and title = 'Loan payment due today'`, [b.id])).n), 1);
  });

  test('AT6: a missed instalment → Overdue, both are notified once, and no penalty is charged because the terms had none', async () => {
    const { a, b, loan } = await activeLoan();
    const due = loan.schedule[0].dueDate as string;
    const todayStr = (await one(pool, `select to_char((app_now() at time zone 'Africa/Nairobi')::date,'YYYY-MM-DD') as d`)).d as string;
    const toDue = Math.round((new Date(`${due}T00:00:00Z`).getTime() - new Date(`${todayStr}T00:00:00Z`).getTime()) / 86_400_000);
    await advance((toDue + 3) * 24);
    await runP2pLoanJobs();
    await runP2pLoanJobs();
    const l = (await ok(b, 'GET', `/api/p2p/loans/${loan.id}`)).loan;
    assert.deepEqual([l.displayStatus, l.overdueSince, l.owedNow, l.schedule[0].lateFee], ['Overdue', due, 262_500, 0]);
    assert.equal((await one(pool, `select overdue_flag from p2p_loans where id = $1`, [loan.id])).overdue_flag, true);
    for (const u of [a, b]) assert.equal(Number((await one(pool, `select count(*)::int as n from notifications where user_id = $1 and title = 'Loan payment overdue'`, [u.id])).n), 1);
    // Paying the overdue instalment clears the flag.
    const r = await repay(b, loan.id, 2625);
    assert.equal(r.body.loan.displayStatus === 'Overdue', false);
    assert.equal((await one(pool, `select overdue_flag from p2p_loans where id = $1`, [loan.id])).overdue_flag, false);
  });

  test('a late fee is charged once, only when the lender\'s terms had one and the config allowed it', async () => {
    process.env.P2P_MAX_LATE_FEE_PCT = '5';
    let ctx: Awaited<ReturnType<typeof activeLoan>>;
    try {
      ctx = await activeLoan({ lateFeePct: 4 });
    } finally {
      delete process.env.P2P_MAX_LATE_FEE_PCT;
    }
    const { b, loan } = ctx;
    assert.equal((await ok(b, 'GET', `/api/p2p/offers/${(await one(pool, `select offer_id as id from p2p_loans where id = $1`, [loan.id])).id}`)).offer.disclosure.lateFee.includes('4%'), true, 'the borrower is told in full');
    const due = loan.schedule[0].dueDate as string;
    const todayStr = (await one(pool, `select to_char((app_now() at time zone 'Africa/Nairobi')::date,'YYYY-MM-DD') as d`)).d as string;
    await advance((Math.round((new Date(`${due}T00:00:00Z`).getTime() - new Date(`${todayStr}T00:00:00Z`).getTime()) / 86_400_000) + 2) * 24);
    await runP2pLoanJobs();
    await runP2pLoanJobs();
    const l = (await ok(b, 'GET', `/api/p2p/loans/${loan.id}`)).loan;
    assert.equal(l.schedule[0].lateFee, 10_500, '4% of KES 2,625, once');
    assert.equal(l.owedNow, 262_500 + 10_500);
    assert.equal(l.remaining, 525_000 + 10_500);
  });

  test('the lender can send one reminder a day', async () => {
    const { a, b, loan } = await activeLoan();
    assert.equal((await call(b, 'POST', `/api/p2p/loans/${loan.id}/remind`)).status, 403);
    assert.equal((await ok(a, 'POST', `/api/p2p/loans/${loan.id}/remind`)).sent, true);
    assert.equal((await call(a, 'POST', `/api/p2p/loans/${loan.id}/remind`)).body.error.code, 'ALREADY_REMINDED');
    assert.match((await one(pool, `select body from notifications where user_id = $1 and title = 'A reminder about your loan'`, [b.id])).body, /friendly reminder/);
    await advance(25);
    assert.equal((await ok(a, 'POST', `/api/p2p/loans/${loan.id}/remind`)).sent, true);
  });
});
