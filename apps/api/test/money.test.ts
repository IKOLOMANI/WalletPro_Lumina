import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeGroup, advance, call, completePayout, contribute, ok, one, pool, q, setup, simulateCustomer, teardown, user, walletBalance } from './helpers.js';
import { handleStkCallback, stkCallbackBody } from '../src/mpesa.js';
import { runJobs } from '../src/jobs.js';

before(async () => { await setup(); });
after(async () => { await teardown(); await pool.end(); });

async function payoutRef(requestId: string) {
  return (await one(pool, `select partner_ref from payouts where request_id = $1`, [requestId])).partner_ref as string;
}

async function approveAll(g: Awaited<ReturnType<typeof activeGroup>>, requestId: string) {
  let r: any;
  for (const o of g.officials) r = await ok(o, 'POST', `/api/outflows/${requestId}/decide`, { decision: 'approve' });
  return r;
}

describe('BL-030 M-Pesa contributions', () => {
  test('balance changes only after a confirmed callback, and a repeated callback credits once', async () => {
    const g = await activeGroup(0);
    const r = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 1500 });
    assert.equal(await walletBalance(g.id), 0);
    await simulateCustomer(r.checkout.checkout_request_id, 'success');
    assert.equal(await walletBalance(g.id), 150000);
    const stk = await one(pool, `select * from mpesa_stk_requests where checkout_request_id = $1`, [r.checkout.checkout_request_id]);
    const again = await handleStkCallback(stkCallbackBody(stk.checkout_request_id, true, stk.amount, stk.phone, stk.receipt));
    assert.equal(again.duplicate, true);
    assert.equal(await walletBalance(g.id), 150000);
    assert.equal((await one(pool, `select callback_count from mpesa_stk_requests where id = $1`, [stk.id])).callback_count, 2);
  });

  test('a cancelled prompt credits nothing and tells the payer', async () => {
    const g = await activeGroup(0);
    const r = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 300 });
    await simulateCustomer(r.checkout.checkout_request_id, 'cancelled');
    assert.equal(await walletBalance(g.id), 0);
    assert.equal((await one(pool, `select title from notifications where user_id = $1 order by created_at desc limit 1`, [g.chair.id])).title, 'Payment not completed');
  });

  test('contributions are blocked until the group is active', async () => {
    const u = await user();
    const { id } = await ok(u, 'POST', '/api/groups', { name: 'Pending', purpose: 'x x x', contributionAmount: 100, contributionFrequency: 'weekly' });
    assert.equal((await call(u, 'POST', `/api/groups/${id}/contributions`, { amount: 100 })).body.error.code, 'GROUP_NOT_ACTIVE');
  });
});

describe('BL-032 / BL-034 history and export', () => {
  test('every member sees the same list, and the export matches it', async () => {
    const g = await activeGroup(1);
    await contribute(g.chair, g.id, 1000);
    await contribute(g.members[0], g.id, 2500);
    const a = await ok(g.chair, 'GET', `/api/groups/${g.id}/transactions`);
    const b = await ok(g.members[0], 'GET', `/api/groups/${g.id}/transactions`);
    assert.deepEqual(a.items, b.items);
    assert.equal(a.items.length, 2);
    const today = (await one(pool, `select (app_now() at time zone 'Africa/Nairobi')::date::text as d`)).d;
    const csv = await call(g.chair, 'GET', `/api/groups/${g.id}/transactions/export?format=csv&from=${today}&to=${today}`);
    const rows = String(csv.body).trim().split('\n').slice(1);
    assert.equal(rows.length, a.items.length);
    assert.ok(rows[0].includes('"2500.00"'));
    const pdf = await call(g.chair, 'GET', `/api/groups/${g.id}/transactions/export?format=pdf`);
    assert.equal(pdf.headers['content-type'], 'application/pdf');
  });
});

describe('BL-040..045 outflows', () => {
  test('blocked when the group is not active or the amount is over the limit', async () => {
    const g = await activeGroup(0);
    await pool.query(`update groups set per_txn_limit = 50000 where id = $1`, [g.id]);
    await contribute(g.chair, g.id, 5000);
    const over = await call(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 600, reason: 'Too big', recipientPhone: '0711000555' });
    assert.equal(over.body.error.code, 'OVER_LIMIT');
    const member = await call(g.members[0] ?? (await user()), 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 100, reason: 'x x x', recipientPhone: '0711000555' });
    assert.ok([403, 404].includes(member.status));
  });

  test('released only when all three officials approve; money leaves; payout success recorded', async () => {
    const g = await activeGroup(0);
    await contribute(g.chair, g.id, 5000);
    const { id } = await ok(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 1200, reason: 'Welfare', recipientPhone: '0711000555' });
    assert.equal((await ok(g.officials[0], 'POST', `/api/outflows/${id}/decide`, { decision: 'approve' })).status, 'pending');
    assert.equal((await call(g.officials[0], 'POST', `/api/outflows/${id}/decide`, { decision: 'approve' })).body.error.code, 'ALREADY_DECIDED');
    assert.equal(await walletBalance(g.id), 500000);
    await ok(g.officials[1], 'POST', `/api/outflows/${id}/decide`, { decision: 'approve' });
    const last = await ok(g.officials[2], 'POST', `/api/outflows/${id}/decide`, { decision: 'approve' });
    assert.equal(last.status, 'processing');
    assert.equal(await walletBalance(g.id), 380000);
    await completePayout(await payoutRef(id), true, null);
    assert.equal((await one(pool, `select status from outflow_requests where id = $1`, [id])).status, 'paid');
  });

  test('a rejection (with a reason) closes the request and releases the hold', async () => {
    const g = await activeGroup(0);
    await contribute(g.chair, g.id, 1000);
    const { id } = await ok(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 800, reason: 'Party', recipientPhone: '0711000555' });
    assert.equal((await call(g.treasurer, 'POST', `/api/outflows/${id}/decide`, { decision: 'reject' })).body.error.code, 'REASON_REQUIRED');
    assert.equal((await ok(g.treasurer, 'POST', `/api/outflows/${id}/decide`, { decision: 'reject', reason: 'Not agreed at the meeting' })).status, 'rejected');
    assert.equal((await call(g.secretary, 'POST', `/api/outflows/${id}/decide`, { decision: 'approve' })).body.error.code, 'NOT_PENDING');
    assert.equal((await one(pool, `select available from account_availability a join groups g on g.wallet_account_id = a.id where g.id = $1`, [g.id])).available, 100000);
  });

  test('BL-044 pending requests cannot spend the same balance twice', async () => {
    const g = await activeGroup(0);
    await contribute(g.chair, g.id, 1000);
    await ok(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 700, reason: 'First', recipientPhone: '0711000555' });
    const second = await call(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 700, reason: 'Second', recipientPhone: '0711000555' });
    assert.equal(second.body.error.code, 'INSUFFICIENT_FUNDS');
  });

  test('BL-042 a request expires after 72 hours and cannot then be approved', async () => {
    const g = await activeGroup(0);
    await contribute(g.chair, g.id, 1000);
    const { id } = await ok(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 500, reason: 'Slow', recipientPhone: '0711000555' });
    await ok(g.officials[0], 'POST', `/api/outflows/${id}/decide`, { decision: 'approve' });
    await advance(73);
    const r = await call(g.officials[1], 'POST', `/api/outflows/${id}/decide`, { decision: 'approve' });
    assert.equal(r.body.error.code, 'REQUEST_EXPIRED');
    assert.equal((await one(pool, `select status from outflow_requests where id = $1`, [id])).status, 'expired');
    assert.equal((await one(pool, `select available from account_availability a join groups g on g.wallet_account_id = a.id where g.id = $1`, [g.id])).available, 100000);
  });

  test('BL-043 a failed payout returns the funds, linked to the original, with the reason shown', async () => {
    const g = await activeGroup(1);
    await contribute(g.chair, g.id, 2000);
    const { id } = await ok(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 1000, reason: 'Bad number', recipientPhone: '0711000999' });
    await approveAll(g, id);
    assert.equal(await walletBalance(g.id), 100000);
    await completePayout(await payoutRef(id), false, 'Recipient number is not registered for M-Pesa');
    assert.equal(await walletBalance(g.id), 200000);
    const r = await ok(g.members[0], 'GET', `/api/outflows/${id}`);
    assert.equal(r.request.status, 'failed');
    assert.match(r.request.failure_reason, /not registered/);
    const hist = await ok(g.members[0], 'GET', `/api/groups/${g.id}/transactions`);
    const reversal = hist.items.find((i: any) => i.kind === 'reversal');
    assert.ok(reversal?.reverses_id);
    assert.ok(hist.items.find((i: any) => i.id === reversal.reverses_id)?.reversed_by);
    const note = await one(pool, `select body from notifications where user_id = $1 and kind = 'payout_failed'`, [g.members[0].id]);
    assert.match(note.body, /not registered/);
  });

  test('BL-045 send to a member wallet shows in their history and notifies them', async () => {
    const g = await activeGroup(1);
    await contribute(g.chair, g.id, 3000);
    const m = g.members[0];
    const { id } = await ok(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'member_transfer', amount: 750, reason: 'Merry-go-round payout', recipientUserId: m.id });
    assert.equal((await approveAll(g, id)).status, 'paid');
    const mine = await ok(m, 'GET', '/api/wallet/transactions');
    assert.equal(mine.items[0].amount, 75000);
    assert.equal((await one(pool, `select title from notifications where user_id = $1 and kind = 'funds_received'`, [m.id])).title, 'KES 750 received');
  });

  test('BL-054 pot withdrawals need all three approvals', async () => {
    const g = await activeGroup(0);
    const deadline = (await one(pool, `select ((app_now() at time zone 'Africa/Nairobi')::date + 60)::text as d`)).d;
    const pot = await ok(g.chair, 'POST', `/api/groups/${g.id}/pots`, { name: 'December party', targetAmount: 10000, deadline });
    const r = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 2000, potId: pot.id });
    await simulateCustomer(r.checkout.checkout_request_id, 'success');
    assert.equal(await walletBalance(g.id), 0);
    const { id } = await ok(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 500, reason: 'Venue deposit', recipientPhone: '0711000555', potId: pot.id });
    await ok(g.officials[0], 'POST', `/api/outflows/${id}/decide`, { decision: 'approve' });
    await ok(g.officials[1], 'POST', `/api/outflows/${id}/decide`, { decision: 'approve' });
    assert.equal((await one(pool, `select balance from accounts a join group_pots p on p.account_id = a.id where p.id = $1`, [pot.id])).balance, 200000);
    await ok(g.officials[2], 'POST', `/api/outflows/${id}/decide`, { decision: 'approve' });
    assert.equal((await one(pool, `select balance from accounts a join group_pots p on p.account_id = a.id where p.id = $1`, [pot.id])).balance, 150000);
  });

  test('BL-035 members are notified of contributions, requests, approvals, rejections and completions', async () => {
    const kinds = (await q(pool, `select distinct kind from notifications`)).map((r) => r.kind);
    for (const k of ['contribution', 'approval_needed', 'approval', 'request_rejected', 'request_completed', 'payout_failed']) assert.ok(kinds.includes(k), k);
    assert.ok((await one(pool, `select count(*)::int as n from message_outbox where channel = 'sms' and body like 'WalletPro:%'`)).n > 0);
  });

  test('the ledger still balances after all of this', async () => {
    await runJobs();
    const r = await one(pool, `select coalesce(sum(amount),0)::bigint as s, (select count(*)::int from accounts a where a.balance <> (select coalesce(sum(amount),0) from ledger_entries e where e.account_id = a.id)) as bad from ledger_entries`);
    assert.equal(r.s, 0);
    assert.equal(r.bad, 0);
  });
});
