import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { activeGroup, call, ok, one, pool, q, setup, simulateCustomer, teardown, user, walletBalance, type TestUser } from './helpers.js';
import { BANK_CALLBACK_KEY } from '../src/bank.js';

/** SCRUM-102 multiple personal wallets: AT1–AT6 plus the money rules. Test users' passcode is 2580. */
let app: FastifyInstance;
before(async () => { app = await setup(); });
after(async () => { await teardown(); await pool.end(); });

const wallets = async (u: TestUser) => ok(u, 'GET', '/api/wallets');
const byName = async (u: TestUser, name: string) => (await wallets(u)).wallets.find((w: any) => w.name === name);
const ledgerSum = async () => Number((await one(pool, `select coalesce(sum(amount),0)::bigint as s from ledger_entries`)).s);
const history = async (u: TestUser, walletId?: string) => (await ok(u, 'GET', `/api/wallet/transactions${walletId ? `?walletId=${walletId}` : ''}`)).items;

async function funded(kes: number) {
  const u = await user();
  assert.equal((await ok(u, 'POST', '/api/demo/bank/credit', { amount: kes })).status, 'credited');
  return u;
}

describe('SCRUM-102 wallets', () => {
  test('AT1: a new user has exactly one wallet, Main', async () => {
    const u = await user();
    const r = await wallets(u);
    assert.equal(r.wallets.length, 1);
    assert.deepEqual([r.wallets[0].name, r.wallets[0].isMain, r.wallets[0].balance], ['Main', true, 0]);
    assert.equal(r.total, 0);
    assert.deepEqual(r.limits, { maxExtraWallets: 5 });
    // The SCRUM-104 card is Main by default.
    assert.equal((await ok(u, 'GET', '/api/wallet')).wallet.id, r.wallets[0].id);
  });

  test('AT2: create "School fees"; a duplicate name is refused; the wallet after the limit is refused', async () => {
    const u = await user();
    const r = await ok(u, 'POST', '/api/wallets', { name: 'School fees', colour: 'gold', targetAmount: 30000, targetDate: '2027-01-15' });
    assert.equal(r.wallet.name, 'School fees');
    assert.deepEqual(r.wallet.target, { amount: 3_000_000, date: '2027-01-15' });
    const acc = await one(pool, `select kind, owner_user_id from accounts where id = $1`, [r.wallet.id]);
    assert.deepEqual([acc.kind, acc.owner_user_id], ['personal_wallet', u.id], 'a second ledger account');
    assert.match(r.wallet.number, /^70\d{8}$/);

    for (const dup of ['School fees', 'school FEES', '  School fees ', 'Main']) {
      const d = await call(u, 'POST', '/api/wallets', { name: dup });
      assert.deepEqual([d.status, d.body.error.code], [409, 'NAME_TAKEN'], dup);
    }
    assert.equal((await call(u, 'POST', '/api/wallets', { name: 'X' })).status, 400, 'names are 2–30 characters');
    assert.equal((await call(u, 'POST', '/api/wallets', { name: 'x'.repeat(31) })).status, 400);

    for (const n of ['Rent', 'Travel', 'Emergency', 'Gifts']) await ok(u, 'POST', '/api/wallets', { name: n });
    assert.equal((await wallets(u)).wallets.length, 6, 'Main + 5');
    const sixth = await call(u, 'POST', '/api/wallets', { name: 'One more' });
    assert.deepEqual([sixth.status, sixth.body.error.code], [409, 'WALLET_LIMIT']);
    assert.equal((await wallets(u)).wallets.length, 6);
  });

  test('the limit is configurable', async () => {
    const u = await user();
    process.env.WALLETS_MAX_EXTRA = '1';
    try {
      await ok(u, 'POST', '/api/wallets', { name: 'Rent' });
      assert.equal((await call(u, 'POST', '/api/wallets', { name: 'Fees' })).body.error.code, 'WALLET_LIMIT');
    } finally {
      delete process.env.WALLETS_MAX_EXTRA;
    }
  });

  test('AT3: move KES 1,000 from Main to School fees; the ledger sums to 0 and both histories show it', async () => {
    const u = await funded(5000);
    const fees = (await ok(u, 'POST', '/api/wallets', { name: 'School fees' })).wallet;
    const main = await byName(u, 'Main');
    const r = await ok(u, 'POST', '/api/wallets/transfer', { toWalletId: fees.id, amount: 1000, clientRef: 'mv-1' });
    assert.equal(r.message, 'Moved KES 1,000 to School fees.');
    assert.equal((await byName(u, 'Main')).balance, main.balance - 100_000);
    assert.equal((await byName(u, 'School fees')).balance, 100_000);
    assert.equal((await wallets(u)).total, 500_000, 'the total is unchanged');
    assert.equal(await ledgerSum(), 0);
    const mainLine = (await history(u)).find((l: any) => l.kind === 'wallet_transfer');
    const feesLine = (await history(u, fees.id)).find((l: any) => l.kind === 'wallet_transfer');
    assert.deepEqual([mainLine.amount, feesLine.amount, mainLine.description], [-100_000, 100_000, 'Moved from Main to School fees']);

    const again = await ok(u, 'POST', '/api/wallets/transfer', { toWalletId: fees.id, amount: 1000, clientRef: 'mv-1' });
    assert.equal(again.duplicate, true, 'the same clientRef moves money once');
    assert.equal((await byName(u, 'School fees')).balance, 100_000);
  });

  test('moves are refused above the available balance, to the same wallet, or to another member\'s wallet', async () => {
    const u = await funded(1000);
    const fees = (await ok(u, 'POST', '/api/wallets', { name: 'Fees' })).wallet;
    const over = await call(u, 'POST', '/api/wallets/transfer', { toWalletId: fees.id, amount: 1000.01 });
    assert.deepEqual([over.status, over.body.error.code], [409, 'INSUFFICIENT_FUNDS']);
    assert.match(over.body.error.message, /You have KES 1,000 in Main/);
    // Held money can't be moved.
    await ok(u, 'POST', '/api/wallet/withdraw', { amount: 600, passcode: '2580' });
    assert.equal((await call(u, 'POST', '/api/wallets/transfer', { toWalletId: fees.id, amount: 500 })).body.error.code, 'INSUFFICIENT_FUNDS');
    const main = await byName(u, 'Main');
    assert.equal((await call(u, 'POST', '/api/wallets/transfer', { fromWalletId: main.id, toWalletId: main.id, amount: 1 })).body.error.code, 'SAME_WALLET');
    const other = await funded(100);
    const theirs = (await ok(other, 'POST', '/api/wallets', { name: 'Theirs' })).wallet;
    assert.equal((await call(u, 'POST', '/api/wallets/transfer', { toWalletId: theirs.id, amount: 1 })).status, 404);
    assert.equal((await call(other, 'POST', '/api/wallets/transfer', { fromWalletId: fees.id, toWalletId: theirs.id, amount: 1 })).status, 404);
    assert.equal((await call(other, 'GET', `/api/wallet/transactions?walletId=${fees.id}`)).status, 404);
    assert.equal((await call(other, 'PATCH', `/api/wallets/${fees.id}`, { name: 'Mine now' })).status, 404);
  });

  test('two moves at the same time cannot overdraw a wallet', async () => {
    const u = await funded(1000);
    const a = (await ok(u, 'POST', '/api/wallets', { name: 'Pot A' })).wallet;
    const b = (await ok(u, 'POST', '/api/wallets', { name: 'Pot B' })).wallet;
    const rs = await Promise.all([
      call(u, 'POST', '/api/wallets/transfer', { toWalletId: a.id, amount: 700 }),
      call(u, 'POST', '/api/wallets/transfer', { toWalletId: b.id, amount: 700 }),
    ]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await byName(u, 'Main')).balance, 30_000);
    assert.equal(await ledgerSum(), 0);
  });

  test('AT4: pay a group from School fees: School fees is debited, Main is not', async () => {
    const g = await activeGroup(1);
    const m = g.members[0];
    await ok(m, 'POST', '/api/demo/bank/credit', { amount: 3000 });
    const fees = (await ok(m, 'POST', '/api/wallets', { name: 'School fees' })).wallet;
    await ok(m, 'POST', '/api/wallets/transfer', { toWalletId: fees.id, amount: 2000 });
    const before = await walletBalance(g.id);
    const wrong = await call(m, 'POST', `/api/groups/${g.id}/contributions`, { amount: 500, source: 'wallet', walletId: fees.id, passcode: '1111' });
    assert.equal(wrong.body.error.code, 'WRONG_PASSCODE');
    const r = await ok(m, 'POST', `/api/groups/${g.id}/contributions`, { amount: 500, source: 'wallet', walletId: fees.id, passcode: '2580', clientRef: 'pay-1' });
    assert.equal(r.message, 'KES 500 paid from School fees.');
    assert.equal((await byName(m, 'School fees')).balance, 150_000);
    assert.equal((await byName(m, 'Main')).balance, 100_000, 'Main untouched');
    assert.equal(Number(await walletBalance(g.id)), Number(before) + 50_000);
    const again = await ok(m, 'POST', `/api/groups/${g.id}/contributions`, { amount: 500, source: 'wallet', walletId: fees.id, passcode: '2580', clientRef: 'pay-1' });
    assert.equal(again.duplicate, true);
    assert.equal((await byName(m, 'School fees')).balance, 150_000);
    // Default is Main, and not more than the wallet holds.
    await ok(m, 'POST', `/api/groups/${g.id}/contributions`, { amount: 100, source: 'wallet', passcode: '2580' });
    assert.equal((await byName(m, 'Main')).balance, 90_000);
    assert.equal((await call(m, 'POST', `/api/groups/${g.id}/contributions`, { amount: 2000, source: 'wallet', walletId: fees.id, passcode: '2580' })).body.error.code, 'INSUFFICIENT_FUNDS');
    // A non-member can't, and isn't asked for a passcode.
    const outsider = await funded(1000);
    assert.equal((await call(outsider, 'POST', `/api/groups/${g.id}/contributions`, { amount: 100, source: 'wallet', passcode: '0000' })).status, 404);
    assert.equal((await one(pool, `select pin_failed_attempts from users where id = $1`, [outsider.id])).pin_failed_attempts, 0);
    assert.equal(await ledgerSum(), 0);
  });

  test('AC2: money in lands in Main unless the user picks a wallet', async () => {
    const u = await user();
    const rent = (await ok(u, 'POST', '/api/wallets', { name: 'Rent' })).wallet;
    const a = await ok(u, 'POST', '/api/wallet/deposits/mpesa', { amount: 300 });
    await simulateCustomer(a.checkout.checkout_request_id, 'success');
    const b = await ok(u, 'POST', '/api/wallet/deposits/mpesa', { amount: 200, walletId: rent.id });
    await simulateCustomer(b.checkout.checkout_request_id, 'success');
    assert.equal((await byName(u, 'Main')).balance, 30_000);
    assert.equal((await byName(u, 'Rent')).balance, 20_000);
    // A bank transfer to the Rent wallet's own number lands in Rent.
    const details = await ok(u, 'GET', `/api/wallet/deposits/bank?walletId=${rent.id}`);
    assert.equal(details.reference, rent.number);
    const cb = await app.inject({ method: 'POST', url: `/api/bank/credits/callback?key=${BANK_CALLBACK_KEY()}`, payload: { transactionRef: 'FT-RENT-1', reference: rent.number, amount: 100 } });
    assert.equal(cb.json().status, 'credited');
    assert.equal((await byName(u, 'Rent')).balance, 30_000);
    // Withdraw from a chosen wallet.
    const w = await ok(u, 'POST', '/api/wallet/withdraw', { amount: 50, passcode: '2580', walletId: rent.id });
    assert.equal(w.withdrawal.status, 'processing');
    assert.equal((await byName(u, 'Rent')).held, 5000);
    assert.equal((await byName(u, 'Main')).held, 0);
  });

  test('AT5: closing with a balance or a hold is refused; at 0 it closes and leaves the list', async () => {
    const u = await funded(1000);
    const trip = (await ok(u, 'POST', '/api/wallets', { name: 'Trip' })).wallet;
    await ok(u, 'POST', '/api/wallets/transfer', { toWalletId: trip.id, amount: 400 });
    const full = await call(u, 'POST', `/api/wallets/${trip.id}/close`);
    assert.deepEqual([full.status, full.body.error.code], [409, 'WALLET_NOT_EMPTY']);
    assert.match(full.body.error.message, /Move the KES 400 out of Trip first/);
    await ok(u, 'POST', '/api/wallet/withdraw', { amount: 400, passcode: '2580', walletId: trip.id });
    assert.equal((await call(u, 'POST', `/api/wallets/${trip.id}/close`)).body.error.code, 'WALLET_HAS_HOLDS');
    // The withdrawal goes through (the simulated rail answers after the request), then the wallet is empty.
    const wd = await one(pool, `select ref from wallet_withdrawals where account_id = $1`, [trip.id]);
    const { completeWithdrawal } = await import('../src/modules/mywallet.js');
    await completeWithdrawal(wd.ref, { ok: true, receipt: 'RCPT1' });
    const r = await ok(u, 'POST', `/api/wallets/${trip.id}/close`);
    assert.equal(r.message, 'Trip is closed.');
    assert.equal(await byName(u, 'Trip'), undefined, 'gone from the list');
    assert.equal((await call(u, 'GET', `/api/wallet?walletId=${trip.id}`)).status, 404);
    // The name is free again, and the closed wallet's account keeps its history.
    await ok(u, 'POST', '/api/wallets', { name: 'Trip' });
    assert.ok(Number((await one(pool, `select count(*)::int as n from ledger_entries where account_id = $1`, [trip.id])).n) >= 2);
    // A bank transfer to the closed wallet's number goes to Main.
    const before = (await byName(u, 'Main')).balance;
    await app.inject({ method: 'POST', url: `/api/bank/credits/callback?key=${BANK_CALLBACK_KEY()}`, payload: { transactionRef: 'FT-CLOSED-1', reference: trip.number, amount: 10 } });
    assert.equal((await byName(u, 'Main')).balance, before + 1000);
  });

  test('AT6: Main cannot be closed or deleted, and keeps its name', async () => {
    const u = await user();
    const main = await byName(u, 'Main');
    for (const [m, url] of [['POST', `/api/wallets/${main.id}/close`], ['DELETE', `/api/wallets/${main.id}`]] as const) {
      const r = await call(u, m, url);
      assert.equal(r.status, 403, `${m} ${url}`);
    }
    assert.equal((await call(u, 'PATCH', `/api/wallets/${main.id}`, { name: 'Daily' })).status, 403);
    const recolour = await ok(u, 'PATCH', `/api/wallets/${main.id}`, { colour: 'teal' });
    assert.equal(recolour.wallet.colour, 'teal');
  });

  test('AC5: rename (unique), change the target, and clear it', async () => {
    const u = await user();
    const a = (await ok(u, 'POST', '/api/wallets', { name: 'Rent' })).wallet;
    await ok(u, 'POST', '/api/wallets', { name: 'Fees' });
    assert.equal((await call(u, 'PATCH', `/api/wallets/${a.id}`, { name: 'fees' })).body.error.code, 'NAME_TAKEN');
    const r = await ok(u, 'PATCH', `/api/wallets/${a.id}`, { name: 'House rent', targetAmount: 12000 });
    assert.deepEqual([r.wallet.name, r.wallet.target.amount], ['House rent', 1_200_000]);
    const cleared = await ok(u, 'PATCH', `/api/wallets/${a.id}`, { targetAmount: null, targetDate: null });
    assert.equal(cleared.wallet.target, null);
    assert.equal((await ok(u, 'PATCH', `/api/wallets/${a.id}`, { colour: 'coral' })).wallet.name, 'House rent', 'other fields untouched');
  });

  test('AC6/AT7: each wallet has its own statement; every wallet is its own account and the ledger sums to 0', async () => {
    const u = await funded(2000);
    const fees = (await ok(u, 'POST', '/api/wallets', { name: 'School fees' })).wallet;
    await ok(u, 'POST', '/api/wallets/transfer', { toWalletId: fees.id, amount: 750 });
    const now = await one(pool, `select to_char(app_now() at time zone 'Africa/Nairobi', 'YYYY-MM') as m`);
    const st = await ok(u, 'GET', `/api/wallet/statement?month=${now.m}&walletId=${fees.id}`);
    assert.deepEqual([st.walletName, st.totalIn, st.totalOut, st.closing], ['School fees', 75_000, 0, 75_000]);
    const main = await ok(u, 'GET', `/api/wallet/statement?month=${now.m}`);
    assert.deepEqual([main.walletName, main.totalOut], ['Main', 75_000]);
    const accounts = await q(pool, `select count(distinct account_id)::int as n from user_wallets where user_id = $1`, [u.id]);
    assert.equal(accounts[0].n, 2);
    assert.equal(await ledgerSum(), 0);
    const mismatch = await one(pool, `select count(*)::int as n from accounts a where a.balance <> (select coalesce(sum(amount),0) from ledger_entries e where e.account_id = a.id)`);
    assert.equal(mismatch.n, 0);
  });
});
