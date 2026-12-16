import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { advance, call, ok, one, pool, q, setup, simulateCustomer, teardown, user, type TestUser } from './helpers.js';
import { handleStkCallback, stkCallbackBody } from '../src/mpesa.js';
import { BANK_CALLBACK_KEY } from '../src/bank.js';
import { config } from '../src/config.js';
import { completeWithdrawal } from '../src/modules/mywallet.js';
import { seed } from '../src/seed.js';
import { runJobs } from '../src/jobs.js';

/** SCRUM-104 My wallet: AT2–AT7 plus the money rules in the ticket. Test users' passcode is 2580. */
let app: FastifyInstance;
before(async () => { app = await setup(); });
after(async () => { await teardown(); await pool.end(); });

const wallet = async (u: TestUser) => (await ok(u, 'GET', '/api/wallet')).wallet;
const ledgerSum = async () => Number((await one(pool, `select coalesce(sum(amount),0)::bigint as s from ledger_entries`)).s);

async function funded(kes: number) {
  const u = await user();
  const r = await ok(u, 'POST', '/api/demo/bank/credit', { amount: kes });
  assert.equal(r.status, 'credited');
  return u;
}

const luhnOk = (n: string) =>
  [...n].reverse().reduce((s, ch, i) => { let d = Number(ch); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } return s + d; }, 0) % 10 === 0;

describe('SCRUM-104 wallet card data', () => {
  test('GET /api/wallet returns balance, held, available, a stable masked number and the holder name', async () => {
    const u = await user({ name: 'Achieng Otieno' });
    const a = await wallet(u);
    const b = await wallet(u);
    assert.match(a.number, /^70\d{8}$/);
    assert.ok(luhnOk(a.number), 'wallet number carries a Luhn check digit');
    assert.equal(a.number, b.number, 'stable');
    assert.equal(a.maskedNumber, `•••• ${a.number.slice(-4)}`);
    assert.equal(a.holderName, 'Achieng Otieno');
    assert.deepEqual([a.balance, a.held, a.available, a.currency], [0, 0, 0, 'KES']);
    const r = await ok(u, 'GET', '/api/wallet');
    assert.deepEqual(r.limits, { minWithdrawal: 1000, maxWithdrawal: 15_000_000, maxWithdrawalPerDay: 30_000_000, withdrawnToday: 0 });
    assert.equal((await call(null, 'GET', '/api/wallet')).status, 401);
  });

  test('money actions need KYC', async () => {
    const u = await user({ kyc: 'pending' });
    assert.equal((await call(u, 'POST', '/api/wallet/deposits/mpesa', { amount: 500 })).body.error.code, 'KYC_REQUIRED');
    assert.equal((await call(u, 'POST', '/api/wallet/withdraw', { amount: 100, passcode: '2580' })).body.error.code, 'KYC_REQUIRED');
  });
});

describe('SCRUM-104 add money', () => {
  test('AT2: KES 500 via M-Pesa credits exactly 50,000 cents only after the callback; a duplicate callback changes nothing', async () => {
    const u = await user();
    const r = await ok(u, 'POST', '/api/wallet/deposits/mpesa', { amount: 500 });
    assert.equal(r.checkout.status, 'pending');
    assert.equal((await wallet(u)).balance, 0, 'unchanged before the callback');
    await simulateCustomer(r.checkout.checkout_request_id, 'success');
    assert.equal((await wallet(u)).balance, 50000);
    const stk = await one(pool, `select * from mpesa_stk_requests where checkout_request_id = $1`, [r.checkout.checkout_request_id]);
    const again = await handleStkCallback(stkCallbackBody(stk.checkout_request_id, true, stk.amount, stk.phone, stk.receipt));
    assert.equal(again.duplicate, true);
    assert.equal((await wallet(u)).balance, 50000);
    const status = await ok(u, 'GET', `/api/mpesa/stk/${r.checkout.checkout_request_id}`);
    assert.equal(status.stk.status, 'succeeded');
    const tx = (await ok(u, 'GET', '/api/wallet/transactions')).items[0];
    assert.deepEqual([tx.kind, tx.amount, tx.direction, tx.external_ref], ['wallet_deposit', 50000, 'in', stk.receipt]);
  });

  test('AT3: a cancelled STK leaves the balance unchanged and says no money was taken', async () => {
    const u = await user();
    const r = await ok(u, 'POST', '/api/wallet/deposits/mpesa', { amount: 300 });
    await simulateCustomer(r.checkout.checkout_request_id, 'cancelled');
    assert.equal((await wallet(u)).balance, 0);
    assert.equal((await ok(u, 'GET', `/api/mpesa/stk/${r.checkout.checkout_request_id}`)).stk.status, 'failed');
    const note = await one(pool, `select title, body from notifications where user_id = $1 order by created_at desc limit 1`, [u.id]);
    assert.equal(note.title, 'Payment not completed');
    assert.match(note.body, /No money was taken/);
  });

  test('M-Pesa top-ups are whole shillings, KES 10 to 250,000, and can go to another number', async () => {
    const u = await user();
    assert.equal((await call(u, 'POST', '/api/wallet/deposits/mpesa', { amount: 100.5 })).status, 400);
    assert.equal((await call(u, 'POST', '/api/wallet/deposits/mpesa', { amount: 5 })).status, 400);
    assert.equal((await call(u, 'POST', '/api/wallet/deposits/mpesa', { amount: 250_001 })).status, 400);
    const r = await ok(u, 'POST', '/api/wallet/deposits/mpesa', { amount: 100, phone: '0722 111 222' });
    assert.equal(r.checkout.phone, '+254722111222');
  });

  test('bank pay-in details use the wallet number as the reference', async () => {
    const u = await user();
    const d = await ok(u, 'GET', '/api/wallet/deposits/bank');
    assert.equal(d.reference, (await wallet(u)).number);
    for (const k of ['bankName', 'accountName', 'accountNumber', 'note']) assert.ok(d[k], k);
  });

  describe('bank pay-in details never default to a real bank', () => {
    const KEYS = ['BANK_PAYIN_BANK_NAME', 'BANK_PAYIN_ACCOUNT_NAME', 'BANK_PAYIN_ACCOUNT_NUMBER', 'BANK_PAYIN_BRANCH', 'BANK_PAYIN_SWIFT'];
    const saved: Record<string, string | undefined> = {};
    let demo = true;
    before(() => { demo = config.demoMode; for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; } });
    after(() => { (config as any).demoMode = demo; for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
    const cb = (number: string) => app.inject({ method: 'POST', url: `/api/bank/credits/callback?key=${BANK_CALLBACK_KEY()}`, payload: { transactionRef: `FT-${number}-${Math.random()}`, reference: number, amount: 100 } });

    test('not configured and demo off: unavailable, the callback refuses, nothing is credited', async () => {
      (config as any).demoMode = false;
      const u = await user();
      const n = (await wallet(u)).number;
      const r = await call(u, 'GET', '/api/wallet/deposits/bank');
      assert.deepEqual([r.status, r.body.error.code], [503, 'bank_deposits_unavailable']);
      assert.match(r.body.error.message, /Add money with M-Pesa/);
      const c = await cb(n);
      assert.equal(c.statusCode, 503);
      assert.equal(c.json().error.code, 'bank_deposits_unavailable');
      assert.equal((await wallet(u)).balance, 0);
      assert.equal(Number((await one(pool, `select count(*)::int as n from bank_credits where reference = $1`, [n])).n), 0);
      // A partly set configuration is still "off".
      process.env.BANK_PAYIN_BANK_NAME = 'Some Bank';
      assert.equal((await call(u, 'GET', '/api/wallet/deposits/bank')).body.error.code, 'bank_deposits_unavailable');
      delete process.env.BANK_PAYIN_BANK_NAME;
      // The startup warning says so.
      const { bankPayInWarning } = await import('../src/bank.js');
      assert.match(bankPayInWarning()!, /Bank deposits are OFF/);
    });

    test('demo mode: obviously fake details', async () => {
      (config as any).demoMode = true;
      const u = await user();
      const d = await ok(u, 'GET', '/api/wallet/deposits/bank');
      assert.equal(d.bankName, 'Demo Bank (not real)');
      assert.match(d.accountName, /not real/i);
      assert.match(d.accountNumber, /^DEMO/);
      assert.equal(d.reference, (await wallet(u)).number);
      assert.equal((await cb(d.reference)).statusCode, 200);
    });

    test('configured: the env values are returned (any mode), with optional branch and SWIFT', async () => {
      (config as any).demoMode = false;
      process.env.BANK_PAYIN_BANK_NAME = 'Example Bank';
      process.env.BANK_PAYIN_ACCOUNT_NAME = 'Example Client Funds';
      process.env.BANK_PAYIN_ACCOUNT_NUMBER = '1234567890';
      const u = await user();
      let d = await ok(u, 'GET', '/api/wallet/deposits/bank');
      assert.deepEqual([d.bankName, d.accountName, d.accountNumber, d.branch, d.swift], ['Example Bank', 'Example Client Funds', '1234567890', null, null]);
      process.env.BANK_PAYIN_BRANCH = 'Main';
      process.env.BANK_PAYIN_SWIFT = 'EXAMPLEXX';
      d = await ok(u, 'GET', '/api/wallet/deposits/bank');
      assert.deepEqual([d.branch, d.swift], ['Main', 'EXAMPLEXX']);
      assert.equal((await cb(d.reference)).statusCode, 200);
      assert.equal((await wallet(u)).balance, 10_000, 'the callback credits when configured');
    });

    test('no real bank details are left anywhere in the code or docs', async () => {
      const { execSync } = await import('node:child_process');
      const hits = execSync(`grep -rIl -e 0180290000000 -e EQBLKENA -e "Upper Hill" -e "Client Funds" ../../apps ../../docs ../../README.md --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=test-results || true`, { encoding: 'utf8', cwd: import.meta.dirname }).split('\n').filter((f) => f && !f.endsWith('mywallet.test.ts'));
      assert.deepEqual(hits, []);
    });
  });

  test('AT4: a simulated bank deposit of KES 2,000 credits once; the partner callback is keyed and idempotent', async () => {
    const u = await user();
    const r = await ok(u, 'POST', '/api/demo/bank/credit', { amount: 2000 });
    assert.equal(r.status, 'credited');
    assert.equal((await wallet(u)).balance, 200000);
    const number = (await wallet(u)).number;
    const body = { transactionRef: r.transactionRef, reference: number, amount: 2000 };
    const replay = await app.inject({ method: 'POST', url: `/api/bank/credits/callback?key=${BANK_CALLBACK_KEY()}`, payload: body });
    assert.equal(JSON.parse(replay.body).duplicate, true);
    assert.equal((await wallet(u)).balance, 200000, 'credited once');

    const bad = await app.inject({ method: 'POST', url: `/api/bank/credits/callback?key=wrong-key-wrong-key-xxxx`, payload: { ...body, transactionRef: 'BNKNEW000001' } });
    assert.equal(bad.statusCode, 401);

    const real = await app.inject({ method: 'POST', url: `/api/bank/credits/callback?key=${BANK_CALLBACK_KEY()}`, payload: { transactionRef: 'EQB2026121300001', reference: number, amount: 150.5, payerName: 'Test Payer' } });
    assert.equal(JSON.parse(real.body).status, 'credited');
    assert.equal((await wallet(u)).balance, 215050);

    const stray = await app.inject({ method: 'POST', url: `/api/bank/credits/callback?key=${BANK_CALLBACK_KEY()}`, payload: { transactionRef: 'EQB2026121300002', reference: '7000000000', amount: 999 } });
    assert.equal(JSON.parse(stray.body).status, 'unmatched');
    assert.equal((await one(pool, `select status, ledger_txn_id from bank_credits where transaction_ref = 'EQB2026121300002'`)).ledger_txn_id, null);
  });
});

describe('SCRUM-104 withdraw', () => {
  test('AT5 (M-Pesa success): the available balance drops at once, then the hold becomes the debit and the receipt shows', async () => {
    const u = await funded(1000);
    const r = await ok(u, 'POST', '/api/wallet/withdraw', { amount: 300, passcode: '2580', method: 'mpesa' });
    assert.equal(r.withdrawal.status, 'processing');
    assert.equal(r.withdrawal.amount, 30000);
    let w = await wallet(u);
    assert.deepEqual([w.balance, w.held, w.available], [100000, 30000, 70000], 'held, not yet debited');
    assert.equal((await ok(u, 'GET', '/api/wallet')).pending.length, 1);

    const done = await completeWithdrawal(r.withdrawal.ref, { ok: true, receipt: 'TLB0000AT5', reason: null });
    assert.equal(done!.status, 'succeeded');
    assert.equal(done!.receipt, 'TLB0000AT5');
    w = await wallet(u);
    assert.deepEqual([w.balance, w.held, w.available], [70000, 0, 70000]);
    const view = await ok(u, 'GET', `/api/wallet/withdrawals/${r.withdrawal.id}`);
    assert.equal(view.withdrawal.receipt, 'TLB0000AT5');
    // A repeated result changes nothing.
    await completeWithdrawal(r.withdrawal.ref, { ok: true, receipt: 'TLB0000AT5', reason: null });
    assert.equal((await wallet(u)).balance, 70000);
    const out = (await ok(u, 'GET', '/api/wallet/transactions?direction=out')).items;
    assert.deepEqual([out.length, out[0].kind, out[0].amount, out[0].external_ref], [1, 'wallet_withdrawal', -30000, 'TLB0000AT5']);
  });

  test('AT5 (failure): the money comes back and the reason is shown', async () => {
    const u = await funded(1000);
    const r = await ok(u, 'POST', '/api/wallet/withdraw', { amount: 300, passcode: '2580' });
    const done = await completeWithdrawal(r.withdrawal.ref, { ok: false, receipt: null, reason: 'Recipient number is not registered for M-Pesa' });
    assert.equal(done!.status, 'failed');
    assert.equal(done!.failureReason, 'Recipient number is not registered for M-Pesa');
    const w = await wallet(u);
    assert.deepEqual([w.balance, w.held, w.available], [100000, 0, 100000]);
    const note = await one(pool, `select title, body from notifications where user_id = $1 order by created_at desc limit 1`, [u.id]);
    assert.equal(note.title, 'Withdrawal failed: money returned');
    assert.equal((await ok(u, 'GET', '/api/wallet/transactions?direction=out')).items.length, 0, 'no ledger movement for a failed withdrawal');
  });

  test('bank withdrawal through the simulated rail: account numbers ending 000 are rejected and the money returns', async () => {
    const u = await funded(5000);
    const before = process.env.PAYOUT_SIM_DELAY_MS;
    process.env.PAYOUT_SIM_DELAY_MS = '20';
    try {
      const okW = await ok(u, 'POST', '/api/wallet/withdraw', { amount: 1200.5, passcode: '2580', method: 'bank', bank: { bankCode: '68', accountName: 'Test User', accountNumber: '0123456789' } });
      const badW = await ok(u, 'POST', '/api/wallet/withdraw', { amount: 800, passcode: '2580', method: 'bank', bank: { bankCode: '01', accountName: 'Test User', accountNumber: '1234567000' } });
      assert.equal(okW.withdrawal.destination, '•••• 6789');
      const until = async (id: string) => {
        for (let i = 0; i < 100; i++) {
          const v = (await ok(u, 'GET', `/api/wallet/withdrawals/${id}`)).withdrawal;
          if (v.status !== 'processing') return v;
          await new Promise((r) => setTimeout(r, 20));
        }
        throw new Error('still processing');
      };
      const a = await until(okW.withdrawal.id);
      const b = await until(badW.withdrawal.id);
      assert.equal(a.status, 'succeeded');
      assert.match(a.receipt, /^BT/);
      assert.equal(b.status, 'failed');
      assert.equal(b.failureReason, 'Bank rejected: account number not found');
      const w = await wallet(u);
      assert.deepEqual([w.balance, w.held], [500000 - 120050, 0]);
    } finally {
      process.env.PAYOUT_SIM_DELAY_MS = before;
    }
  });

  test('AT6: above the balance, below the minimum, above the per-transaction or daily limit, or missing bank details are refused clearly', async () => {
    const u = await funded(2000);
    const over = await call(u, 'POST', '/api/wallet/withdraw', { amount: 2500, passcode: '2580' });
    assert.deepEqual([over.status, over.body.error.code], [409, 'INSUFFICIENT_FUNDS']);
    assert.match(over.body.error.message, /KES 2,000/);
    assert.equal((await call(u, 'POST', '/api/wallet/withdraw', { amount: 5, passcode: '2580' })).status, 400);
    assert.equal((await call(u, 'POST', '/api/wallet/withdraw', { amount: 100.5, passcode: '2580', method: 'mpesa' })).body.error.code, 'WHOLE_SHILLINGS');
    assert.equal((await call(u, 'POST', '/api/wallet/withdraw', { amount: 100, passcode: '2580', method: 'bank' })).body.error.code, 'VALIDATION');

    process.env.WALLET_WITHDRAW_MAX_KES = '1000';
    process.env.WALLET_WITHDRAW_DAILY_MAX_KES = '1500';
    try {
      const big = await call(u, 'POST', '/api/wallet/withdraw', { amount: 1200, passcode: '2580' });
      assert.deepEqual([big.status, big.body.error.code], [400, 'LIMIT_EXCEEDED']);
      await ok(u, 'POST', '/api/wallet/withdraw', { amount: 1000, passcode: '2580' });
      const day = await call(u, 'POST', '/api/wallet/withdraw', { amount: 600, passcode: '2580' });
      assert.deepEqual([day.status, day.body.error.code], [409, 'DAILY_LIMIT']);
      assert.match(day.body.error.message, /KES 500 is left today/);
    } finally {
      delete process.env.WALLET_WITHDRAW_MAX_KES;
      delete process.env.WALLET_WITHDRAW_DAILY_MAX_KES;
    }
  });

  test('AT6: a wrong passcode is refused, counts towards the sign-in lock, and the right one resets the count', async () => {
    const u = await funded(1000);
    const w1 = await call(u, 'POST', '/api/wallet/withdraw', { amount: 100, passcode: '1111' });
    assert.deepEqual([w1.status, w1.body.error.code], [403, 'WRONG_PASSCODE']);
    assert.match(w1.body.error.message, /4 tries left/);
    assert.equal((await wallet(u)).held, 0, 'nothing held on a wrong passcode');
    await ok(u, 'POST', '/api/wallet/withdraw', { amount: 100, passcode: '2580' });
    assert.equal((await one(pool, `select pin_failed_attempts from users where id = $1`, [u.id])).pin_failed_attempts, 0);
    for (let i = 0; i < 4; i++) await call(u, 'POST', '/api/wallet/withdraw', { amount: 100, passcode: '1111' });
    const locked = await call(u, 'POST', '/api/wallet/withdraw', { amount: 100, passcode: '1111' });
    assert.deepEqual([locked.status, locked.body.error.code], [423, 'PASSCODE_LOCKED']);
    assert.equal((await call(u, 'POST', '/api/wallet/withdraw', { amount: 100, passcode: '2580' })).status, 423, 'locked even with the right passcode');
    assert.equal((await call(null, 'POST', '/api/auth/login', { phone: u.phone, pin: '2580' })).status, 423, 'same lock as sign-in');
  });

  test('a retry with the same clientRef returns the original withdrawal and holds once', async () => {
    const u = await funded(1000);
    const a = await ok(u, 'POST', '/api/wallet/withdraw', { amount: 200, passcode: '2580', clientRef: 'tap-123' });
    const b = await ok(u, 'POST', '/api/wallet/withdraw', { amount: 200, passcode: '2580', clientRef: 'tap-123' });
    assert.equal(a.withdrawal.id, b.withdrawal.id);
    assert.equal(b.duplicate, true);
    assert.equal((await wallet(u)).held, 20000);
  });

  test('two simultaneous retries with the same clientRef make one withdrawal and one hold', async () => {
    const u = await funded(1000);
    const body = { amount: 150, passcode: '2580', clientRef: 'double-tap' };
    const [a, b] = await Promise.all([call(u, 'POST', '/api/wallet/withdraw', body), call(u, 'POST', '/api/wallet/withdraw', body)]);
    assert.deepEqual([a.status, b.status], [200, 200]);
    assert.equal(a.body.withdrawal.id, b.body.withdrawal.id);
    assert.equal([a.body.duplicate, b.body.duplicate].filter(Boolean).length, 1);
    assert.equal((await wallet(u)).held, 15000);
  });

  test('no withdrawal for 24 hours after a passcode reset, and nothing is held', async () => {
    const u = await funded(1000);
    await q(pool, `update users set passcode_reset_at = app_now() where id = $1`, [u.id]);
    const r = await call(u, 'POST', '/api/wallet/withdraw', { amount: 100, passcode: '2580' });
    assert.deepEqual([r.status, r.body.error.code], [403, 'WITHDRAWAL_HOLD']);
    assert.equal((await wallet(u)).held, 0);
    await advance(25);
    assert.equal((await call(u, 'POST', '/api/wallet/withdraw', { amount: 100, passcode: '2580' })).status, 200);
  });

  test('a member cannot read someone else\'s withdrawal', async () => {
    const u = await funded(500);
    const r = await ok(u, 'POST', '/api/wallet/withdraw', { amount: 100, passcode: '2580' });
    const other = await user();
    assert.equal((await call(other, 'GET', `/api/wallet/withdrawals/${r.withdrawal.id}`)).status, 404);
  });
});

describe('SCRUM-104 history and statement', () => {
  test('transactions filter by direction and month; the statement totals match and downloads as CSV and PDF', async () => {
    const u = await funded(3000);
    const r = await ok(u, 'POST', '/api/wallet/withdraw', { amount: 500, passcode: '2580' });
    await completeWithdrawal(r.withdrawal.ref, { ok: true, receipt: 'TLBSTMT001', reason: null });
    const all = (await ok(u, 'GET', '/api/wallet/transactions')).items;
    assert.equal(all.length, 2);
    assert.deepEqual((await ok(u, 'GET', '/api/wallet/transactions?direction=in')).items.map((i: any) => i.direction), ['in']);
    const month = (await one(pool, `select to_char(app_now() at time zone 'Africa/Nairobi', 'YYYY-MM') as m`)).m;
    assert.equal((await ok(u, 'GET', `/api/wallet/transactions?month=${month}`)).items.length, 2);
    assert.equal((await ok(u, 'GET', `/api/wallet/transactions?month=2001-01`)).items.length, 0);
    assert.equal((await call(u, 'GET', `/api/wallet/transactions?month=2026-13`)).status, 400);

    const s = await ok(u, 'GET', `/api/wallet/statement?month=${month}`);
    assert.deepEqual([s.opening, s.totalIn, s.totalOut, s.closing], [0, 300000, 50000, 250000]);
    assert.equal(s.closing, (await wallet(u)).balance);
    const csv = await call(u, 'GET', `/api/wallet/statement?month=${month}&format=csv`);
    assert.match(String(csv.headers['content-type']), /text\/csv/);
    assert.match(String(csv.body), /Added from bank transfer/);
    assert.match(String(csv.body), /Closing balance.*2500\.00/);
    const pdf = await app.inject({ method: 'GET', url: `/api/wallet/statement?month=${month}&format=pdf`, headers: { cookie: u.cookie } });
    assert.equal(pdf.headers['content-type'], 'application/pdf');
    assert.equal(pdf.rawPayload.subarray(0, 4).toString(), '%PDF');
  });
});

describe('SCRUM-104 no personal savings for members', () => {
  test('opening personal savings is refused and no savings product is listed', async () => {
    const u = await user();
    const r = await call(u, 'POST', '/api/savings/open', { productId: '00000000-0000-0000-0000-000000000000' });
    assert.deepEqual([r.status, r.body.error.code], [403, 'SAVINGS_UNAVAILABLE']);
    assert.deepEqual((await ok(u, 'GET', '/api/savings')).products, []);
  });
});

describe('SCRUM-104 demo seed and AT7', () => {
  test('personas hold wallet balances, not personal savings; a consented loan offset draws on the wallet; the ledger sums to 0', async () => {
    await seed();
    assert.equal((await one(pool, `select count(*)::int as n from savings_accounts`)).n, 0);
    const bal = async (name: string) => Number((await one(pool, `select a.balance from accounts a join users u on u.id = a.owner_user_id where u.full_name = $1 and a.kind = 'personal_wallet'`, [name])).balance);
    assert.equal(await bal('Wanjiku Kamau'), 2_000_000);
    assert.equal(await bal('Grace Njeri'), 300_000, 'KES 10,000 loan, KES 7,000 taken out to M-Pesa');
    // Wallet numbers are set on seeded wallets too.
    assert.equal((await one(pool, `select count(*)::int as n from accounts where kind = 'personal_wallet' and wallet_number is null`)).n, 0);
    // DEMO 4.3: +65 days, Grace's loan is overdue and the consented offset takes the arrears from her wallet.
    await advance(65 * 24);
    await runJobs();
    const offset = await q(pool, `select t.description from ledger_transactions t join users u on u.id = t.user_id where t.kind = 'savings_offset' and u.full_name = 'Grace Njeri'`);
    assert.ok(offset.length >= 1, 'offset ran');
    assert.equal(offset[0].description, 'Wallet offset for overdue loan (consented at application)');
    assert.equal(await bal('Grace Njeri'), 0, 'the offset took what was in her wallet');
    const loan = await one(pool, `select overdue_flag from loans l join users u on u.id = l.borrower_id where u.full_name = 'Grace Njeri' and l.status = 'active'`);
    assert.equal(loan.overdue_flag, true, 'partial offset: still overdue, as in DEMO §4.3');
    // AT7: after everything in this file, the ledger sums to 0 and every cached balance matches its entries.
    assert.equal(await ledgerSum(), 0);
    const mismatched = await one(pool, `select count(*)::int as n from accounts a where a.balance <> (select coalesce(sum(amount),0) from ledger_entries e where e.account_id = a.id)`);
    assert.equal(mismatched.n, 0);
  });
});
