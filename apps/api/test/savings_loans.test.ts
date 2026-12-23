import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeGroup, advance, call, completePayout, contribute, ok, one, pool, q, setup, simulateCustomer, teardown, user, walletBalance } from './helpers.js';
import { accrueInterest, creditMonthlyInterest } from '../src/modules/savings.js';
import { applyPenalties, buildSchedule, overdueAndOffset, sendLoanReminders } from '../src/modules/loans.js';
import { runJobs } from '../src/jobs.js';
import { reconcile } from '../src/modules/ops.js';

let admin: Awaited<ReturnType<typeof user>>;
before(async () => {
  await setup();
  admin = await user({ roles: ['admin', 'ops'] });
  await pool.query(`update platform_settings set value = 'true' where key = 'interest_crediting_enabled'`);
  // SCRUM-104: member savings are off by default (owner decision 13 Dec). These tests keep the
  // savings and offset code paths working for group savings, so they switch it on.
  await pool.query(`update platform_settings set value = 'true' where key = 'member_savings_enabled'`);
});
after(async () => { await teardown(); await pool.end(); });

const todayStr = async () => (await one(pool, `select (app_now() at time zone 'Africa/Nairobi')::date::text as d`)).d as string;

describe('BL-051 / BL-093 savings products', () => {
  test('new products default to 7% a year; a rate change applies from its effective date only and is logged', async () => {
    const { id } = await ok(admin, 'POST', '/api/admin/products', { name: 'Test Save', minBalance: 0, lockDays: 0 });
    let p = (await ok(admin, 'GET', '/api/admin/products')).products.find((x: any) => x.id === id);
    assert.equal(p.current_rate_bps, 700);
    const d = await todayStr();
    assert.equal((await call(admin, 'POST', `/api/admin/products/${id}/rates`, { annualRatePct: 9, effectiveFrom: '2020-01-01' })).body.error.code, 'BACKDATED');
    const future = (await one(pool, `select ($1::date + 10)::text as d`, [d])).d;
    await ok(admin, 'POST', `/api/admin/products/${id}/rates`, { annualRatePct: 9, effectiveFrom: future });
    p = (await ok(admin, 'GET', '/api/admin/products')).products.find((x: any) => x.id === id);
    assert.equal(p.current_rate_bps, 700);
    assert.ok((await one(pool, `select count(*)::int as n from audit_log where entity_type = 'savings_product_rates'`)).n >= 2);
  });
});

describe('BL-050 / BL-052 / BL-053 savings', () => {
  test('deposit, daily accrual rounded to cents, monthly credit balanced with withholding tax, and withdrawal with no approvals', async () => {
    const u = await user();
    const products = (await ok(u, 'GET', '/api/savings')).products;
    const flexi = products.find((p: any) => p.name === 'Test Save');
    const { id } = await ok(u, 'POST', '/api/savings/open', { productId: flexi.id });
    const dep = await ok(u, 'POST', `/api/savings/${id}/deposit`, { amount: 100000 });
    await simulateCustomer(dep.checkout.checkout_request_id, 'success');

    await advance(24 * 45); // 45 days on
    await accrueInterest();
    const acc = await q(pool, `select * from interest_accruals where savings_account_id = $1 order by accrual_date`, [id]);
    assert.ok(acc.length >= 44);
    // KES 100,000 at 7% = KES 19.18 a day = 1918 cents (rounded to 2 decimals).
    assert.equal(acc[0].amount, 1918);
    assert.ok(acc.every((a: any) => Number.isInteger(a.amount)));

    const n = await creditMonthlyInterest();
    assert.ok(n >= 1);
    const credit = await one(pool, `select * from interest_credits where savings_account_id = $1 order by period_month limit 1`, [id]);
    assert.equal(credit.tax, Math.round(credit.gross * 0.15));
    assert.equal(credit.net + credit.tax, credit.gross);
    const sum = await one(pool, `select sum(amount)::bigint as s from ledger_entries where transaction_id = $1`, [credit.ledger_txn_id]);
    assert.equal(sum.s, 0);

    const month = credit.period_month.slice(0, 7);
    const st = await ok(u, 'GET', `/api/savings/${id}/statement?month=${month}`);
    assert.equal(st.interest.tax, credit.tax);

    const w = await ok(u, 'POST', `/api/savings/${id}/withdraw`, { amount: 500 });
    assert.match(w.message, /on its way/);
    assert.equal((await one(pool, `select count(*)::int as n from outflow_requests`)).n, 0); // no approval request involved
  });

  test('a locked account cannot be withdrawn from before the lock ends', async () => {
    const { id: pid } = await ok(admin, 'POST', '/api/admin/products', { name: 'Lock 30', minBalance: 0, lockDays: 30 });
    const u = await user();
    const { id } = await ok(u, 'POST', '/api/savings/open', { productId: pid });
    const dep = await ok(u, 'POST', `/api/savings/${id}/deposit`, { amount: 1000 });
    await simulateCustomer(dep.checkout.checkout_request_id, 'success');
    assert.equal((await call(u, 'POST', `/api/savings/${id}/withdraw`, { amount: 100 })).body.error.code, 'LOCKED');
  });
});

describe('BL-060..068 loans', () => {
  test('schedules show principal and interest for each instalment (flat and reducing)', () => {
    const flat = buildSchedule(1200000, 1200, 12, 'flat', '2026-01-31');
    assert.equal(flat.length, 12);
    assert.equal(flat.reduce((s, i) => s + i.principal_due, 0), 1200000);
    assert.equal(flat[0].interest_due, 12000);
    assert.equal(flat[0].due_date, '2026-02-28');
    const red = buildSchedule(1200000, 1200, 12, 'reducing', '2026-01-15');
    assert.equal(red.reduce((s, i) => s + i.principal_due, 0), 1200000);
    assert.ok(red[0].interest_due > red[11].interest_due);
  });

  test('rules outside the platform caps are rejected', async () => {
    const g = await activeGroup(0);
    const r = await call(g.chair, 'PUT', `/api/groups/${g.id}/loan-rules`, { annualRatePct: 60, method: 'flat', maxTermMonths: 36, penaltyMonthlyPct: 2 });
    assert.equal(r.body.error.code, 'OUTSIDE_PLATFORM_CAPS');
    await ok(g.chair, 'PUT', `/api/groups/${g.id}/loan-rules`, { annualRatePct: 18, method: 'flat', maxTermMonths: 6, penaltyMonthlyPct: 3 });
  });

  test('full loan journey: eligibility, vote, release by three officials, repayment allocation, overdue flag and consented offset', async () => {
    const g = await activeGroup(2);
    const [borrower, other] = g.members;
    for (const m of [g.chair, g.treasurer, g.secretary, borrower, other]) await contribute(m, g.id, 2000);
    assert.equal(await walletBalance(g.id), 1000000);

    // 50% of free balance = KES 5,000. Ineligible applications show the rule that failed.
    const tooMuch = await call(borrower, 'POST', `/api/groups/${g.id}/loans`, { amount: 6000, termMonths: 3, purpose: 'Stock', offsetConsent: true });
    assert.equal(tooMuch.body.error.code, 'NOT_ELIGIBLE');
    assert.equal(tooMuch.body.error.details[0].rule, 'WITHIN_50_PERCENT_OF_FREE_BALANCE');
    const quote = await ok(borrower, 'GET', `/api/groups/${g.id}/loans/quote?amount=3000&term=3`);
    assert.equal(quote.eligible, true);

    // Borrower saves too, and consents to a savings offset.
    const products = (await ok(borrower, 'GET', '/api/savings')).products;
    const sa = await ok(borrower, 'POST', '/api/savings/open', { productId: products.find((p: any) => p.lock_days === 0).id });
    const dep = await ok(borrower, 'POST', `/api/savings/${sa.id}/deposit`, { amount: 5000 });
    await simulateCustomer(dep.checkout.checkout_request_id, 'success');

    const { id: loanId } = await ok(borrower, 'POST', `/api/groups/${g.id}/loans`, { amount: 3000, termMonths: 3, purpose: 'Stock for my shop', offsetConsent: true });
    const loan0 = await ok(borrower, 'GET', `/api/loans/${loanId}`);
    assert.equal(loan0.loan.status, 'voting');
    const pid = loan0.loan.proposal_id;
    assert.equal((await call(borrower, 'POST', `/api/proposals/${pid}/vote`, { inFavour: true })).status, 403);
    // A second application while one is in progress is refused.
    assert.equal((await call(borrower, 'POST', `/api/groups/${g.id}/loans`, { amount: 100, termMonths: 1, purpose: 'More', offsetConsent: false })).body.error.details.some((d: any) => d.rule === 'ONE_LOAN_PER_GROUP'), true);

    // 4 eligible voters: quorum 2, simple majority.
    await ok(g.chair, 'POST', `/api/proposals/${pid}/vote`, { inFavour: true });
    await ok(g.treasurer, 'POST', `/api/proposals/${pid}/vote`, { inFavour: true });
    const v = await ok(g.secretary, 'POST', `/api/proposals/${pid}/vote`, { inFavour: true });
    assert.equal(v.status, 'passed');
    const loan1 = await ok(borrower, 'GET', `/api/loans/${loanId}`);
    assert.equal(loan1.loan.status, 'awaiting_release');
    assert.equal(await walletBalance(g.id), 1000000); // nothing moves until all three officials release

    const reqId = loan1.loan.outflow_request_id;
    for (const o of g.officials) await ok(o, 'POST', `/api/outflows/${reqId}/decide`, { decision: 'approve' });
    const loan2 = await ok(borrower, 'GET', `/api/loans/${loanId}`);
    assert.equal(loan2.loan.status, 'active');
    assert.equal(loan2.schedule.length, 3);
    assert.ok(loan2.schedule.every((i: any) => i.principal_due > 0 && i.interest_due >= 0));
    assert.equal(await walletBalance(g.id), 700000);

    // Pay part of the first instalment: interest is paid before principal.
    const firstInterest = loan2.schedule[0].interest_due;
    const pay = await ok(borrower, 'POST', `/api/loans/${loanId}/repay`, { amount: 100 });
    await simulateCustomer(pay.checkout.checkout_request_id, 'success');
    const rep = await one(pool, `select * from loan_repayments where loan_id = $1`, [loanId]);
    assert.equal(rep.interest_part, firstInterest);
    assert.equal(rep.principal_part, 10000 - firstInterest);
    assert.equal(rep.penalty_part, 0);

    // Let it go overdue: reminders, penalties, then the 30-day flag blocks new loans.
    await advance(24 * 33);
    await sendLoanReminders();
    const rem = await q(pool, `select dedupe_key from notifications where user_id = $1 and kind = 'loan_reminder'`, [borrower.id]);
    assert.ok(rem.length >= 1);
    await advance(24 * 31);
    await applyPenalties();
    const pen = await one(pool, `select penalty_due from loan_installments where loan_id = $1 and n = 1`, [loanId]);
    assert.ok(pen.penalty_due > 0);

    // A borrower without consent would not be offset; this one consented, so arrears come out of savings.
    const savingsBefore = (await one(pool, `select a.balance from savings_accounts s join accounts a on a.id = s.account_id where s.id = $1`, [sa.id])).balance;
    const r = await overdueAndOffset();
    assert.ok(r.offsets >= 1);
    const savingsAfter = (await one(pool, `select a.balance from savings_accounts s join accounts a on a.id = s.account_id where s.id = $1`, [sa.id])).balance;
    assert.ok(savingsAfter < savingsBefore);
    const off = await one(pool, `select * from loan_repayments where loan_id = $1 and source = 'savings_offset' limit 1`, [loanId]);
    assert.ok(off.penalty_part > 0, 'penalties are paid first');
    assert.ok(off.ledger_txn_id);
    const after = await ok(borrower, 'GET', `/api/loans/${loanId}`);
    assert.equal(after.totals.arrears, 0);
    assert.equal(after.loan.overdue_flag, false);
  });

  test('the overdue flag blocks new loans and needs consent for an offset', async () => {
    const g = await activeGroup(1);
    const b = g.members[0];
    for (const m of [g.chair, g.treasurer, g.secretary]) await contribute(m, g.id, 5000);
    const { id: loanId } = await ok(b, 'POST', `/api/groups/${g.id}/loans`, { amount: 1000, termMonths: 1, purpose: 'No consent', offsetConsent: false });
    const pid = (await ok(b, 'GET', `/api/loans/${loanId}`)).loan.proposal_id;
    for (const o of g.officials) await ok(o, 'POST', `/api/proposals/${pid}/vote`, { inFavour: true }).catch(() => {});
    const reqId = (await ok(b, 'GET', `/api/loans/${loanId}`)).loan.outflow_request_id;
    for (const o of g.officials) await ok(o, 'POST', `/api/outflows/${reqId}/decide`, { decision: 'approve' });
    await advance(24 * 65);
    const res = await overdueAndOffset();
    assert.equal((await one(pool, `select overdue_flag from loans where id = $1`, [loanId])).overdue_flag, true);
    assert.equal((await one(pool, `select count(*)::int as n from loan_repayments where loan_id = $1`, [loanId])).n, 0);
    void res;
    const again = await call(b, 'POST', `/api/groups/${g.id}/loans`, { amount: 100, termMonths: 1, purpose: 'Again', offsetConsent: false });
    assert.ok(again.body.error.details.some((d: any) => d.rule === 'NO_OVERDUE_LOANS'));
    const officialsNotified = await one(pool, `select count(*)::int as n from notifications where kind = 'loan_overdue' and user_id = $1`, [g.chair.id]);
    assert.ok(officialsNotified.n >= 1);
  });
});

describe('BL-071 / BL-073 operations', () => {
  test('reconciliation raises a partner-only line as an exception and notifies operations', async () => {
    await reconcile();
    const before = (await one(pool, `select count(*)::int as n from recon_exceptions`)).n;
    await q(pool, `insert into partner_statement_lines (channel, receipt, amount) values ('mpesa_c2b','TEST000001', 9900)`);
    const r = await reconcile();
    assert.equal(r.newExceptions, 1);
    assert.equal((await one(pool, `select count(*)::int as n from recon_exceptions`)).n, before + 1);
    assert.ok((await one(pool, `select count(*)::int as n from notifications where kind = 'recon' and user_id = $1`, [admin.id])).n >= 1);
  });

  test('monitoring flags large transactions and an STR can be filed and logged', async () => {
    const g = await activeGroup(0);
    await contribute(g.chair, g.id, 120000);
    const alerts = await ok(admin, 'GET', '/api/ops/alerts');
    const a = alerts.items.find((x: any) => x.rule === 'LARGE_TRANSACTION' && x.status === 'open');
    assert.ok(a);
    const str = await ok(admin, 'POST', `/api/ops/alerts/${a.id}/str`, { narrative: 'Unusually large cash contribution for this group profile.' });
    assert.match(str.reference, /^STR-/);
    assert.ok((await one(pool, `select count(*)::int as n from audit_log where entity_type = 'str_reports'`)).n >= 1);
  });

  test('jobs run cleanly and the ledger still balances', async () => {
    const r = await runJobs();
    for (const v of Object.values(r)) assert.ok(!(v as any)?.error, JSON.stringify(v));
    const s = await one(pool, `select coalesce(sum(amount),0)::bigint as s from ledger_entries`);
    assert.equal(s.s, 0);
    void completePayout;
  });
});
