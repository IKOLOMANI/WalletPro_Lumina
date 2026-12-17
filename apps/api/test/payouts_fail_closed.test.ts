import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeGroup, call, ok, one, pool, setup, teardown, user, type TestUser } from './helpers.js';
import { config } from '../src/config.js';
import { payoutRailAvailable, payoutRailWarnings, registerRealRail } from '../src/rails.js';

/** Payouts fail closed: with no real rail and not in demo mode, no money is held, debited or reported sent. */
let demo = true;
before(async () => { await setup(); demo = config.demoMode; });
after(async () => { (config as any).demoMode = demo; await teardown(); await pool.end(); });

const wallet = async (u: TestUser) => (await ok(u, 'GET', '/api/wallet')).wallet;
const rows = async (table: string) => Number((await one(pool, `select count(*)::int as n from ${table}`)).n);
const ledgerSum = async () => Number((await one(pool, `select coalesce(sum(amount),0)::bigint as s from ledger_entries`)).s);

describe('payouts fail closed outside demo mode', () => {
  test('wallet withdrawal to M-Pesa or a bank: refused with a clear message before the passcode, a hold or a debit', async () => {
    const u = await user();
    await ok(u, 'POST', '/api/demo/bank/credit', { amount: 1000 });
    (config as any).demoMode = false;
    try {
      const withdrawals = await rows('wallet_withdrawals');
      for (const [method, extra] of [['mpesa', {}], ['bank', { bank: { bankCode: 'KCB', accountName: 'Test', accountNumber: '1234567890' } }]] as const) {
        const r = await call(u, 'POST', '/api/wallet/withdraw', { amount: 100, passcode: '1111', method, ...extra });
        assert.deepEqual([r.status, r.body.error.code], [503, 'payouts_unavailable'], method);
        assert.match(r.body.error.message, /aren't available yet\. No money was taken\./);
      }
      assert.equal((await one(pool, `select pin_failed_attempts from users where id = $1`, [u.id])).pin_failed_attempts, 0, 'no passcode try used');
      assert.equal(await rows('wallet_withdrawals'), withdrawals);
      const w = await wallet(u);
      assert.deepEqual([w.balance, w.held], [100_000, 0]);
      assert.equal(await ledgerSum(), 0);
    } finally {
      (config as any).demoMode = demo;
    }
    // Demo mode still works as before.
    assert.equal((await call(u, 'POST', '/api/wallet/withdraw', { amount: 100, passcode: '2580' })).status, 200);
  });

  test('a group M-Pesa or bank payout request is refused up front, so officials never approve something that cannot be sent', async () => {
    const g = await activeGroup(1);
    (config as any).demoMode = false;
    try {
      const before = await rows('outflow_requests');
      const r = await call(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 100, reason: 'Hall hire', recipientPhone: '0712345678' });
      assert.deepEqual([r.status, r.body.error.code], [503, 'payouts_unavailable']);
      const b = await call(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_bank', amount: 100, reason: 'Hall hire', bank: { bankName: 'KCB', accountNumber: '1234567890', accountName: 'Hall' } });
      assert.equal(b.body.error.code, 'payouts_unavailable');
      assert.equal(await rows('outflow_requests'), before);
    } finally {
      (config as any).demoMode = demo;
    }
  });

  test('a real adapter that registers itself opens only its own rail', () => {
    (config as any).demoMode = false;
    try {
      assert.deepEqual([payoutRailAvailable('mpesa_b2c'), payoutRailAvailable('bank')], [false, false]);
      assert.equal(payoutRailWarnings().length, 2);
      registerRealRail('mpesa_b2c');
      assert.deepEqual([payoutRailAvailable('mpesa_b2c'), payoutRailAvailable('bank')], [true, false]);
      assert.equal(payoutRailWarnings().length, 1);
    } finally {
      (config as any).demoMode = demo;
    }
    assert.deepEqual([payoutRailAvailable('mpesa_b2c'), payoutRailAvailable('bank')], [true, true], 'demo mode allows both');
  });
});
