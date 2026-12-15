import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { advance, call, ok, one, pool, setup, teardown, user } from './helpers.js';
import { safeEqual } from '../src/security.js';

/**
 * Passcode reset hardening (Lead review of #33, before go-live):
 * a daily cap on reset codes with an SMS warning, constant-time code checks, and a 24-hour hold
 * on withdrawals after a reset.
 */
before(async () => { await setup(); });
after(async () => { await teardown(); await pool.end(); });

async function lastCode(recipient: string) {
  const r = await one(pool, `select body from message_outbox where recipient = $1 and body like '%reset code%' order by created_at desc, id desc limit 1`, [recipient]);
  return r.body.match(/\b(\d{6})\b/)[1] as string;
}

async function resetPasscode(phone: string, pin = '7392') {
  const r = await ok(null, 'POST', '/api/auth/passcode/reset/request', { identifier: phone });
  const { resetToken } = await ok(null, 'POST', '/api/auth/passcode/reset/verify', { challengeId: r.challengeId, code: await lastCode(phone) });
  await ok(null, 'POST', '/api/auth/passcode/reset/complete', { resetToken, pin });
}

describe('daily cap on reset codes', () => {
  test('5 codes a day per phone, then refused for 24 hours with a time, and the member is warned by SMS', async () => {
    const u = await user();
    for (let i = 0; i < 5; i++) {
      await ok(null, 'POST', '/api/auth/passcode/reset/request', { identifier: u.phone });
      await advance(31 / 3600);
    }
    const warn = await one(pool, `select count(*)::int as n from message_outbox where recipient = $1 and body like '%resets are paused for 24 hours%'`, [u.phone]);
    assert.equal(warn.n, 1);
    await advance(2); // past the hourly limit: still capped for the day
    const r = await call(null, 'POST', '/api/auth/passcode/reset/request', { identifier: u.phone });
    assert.equal(r.status, 429);
    assert.equal(r.body.error.code, 'RESET_LIMIT');
    assert.ok(r.body.error.details.retryAt);
    await advance(23);
    assert.equal((await call(null, 'POST', '/api/auth/passcode/reset/request', { identifier: u.phone })).status, 200);
  });

  test('an unknown phone is capped the same way, and nothing is sent', async () => {
    for (let i = 0; i < 5; i++) {
      await ok(null, 'POST', '/api/auth/passcode/reset/request', { identifier: '0799222333' });
      await advance(31 / 3600);
    }
    await advance(2);
    assert.equal((await call(null, 'POST', '/api/auth/passcode/reset/request', { identifier: '+254799222333' })).body.error.code, 'RESET_LIMIT');
    assert.equal((await one(pool, `select count(*)::int as n from message_outbox where recipient = '+254799222333'`)).n, 0);
  });
});

describe('withdrawal hold after a reset', () => {
  test('wallet and savings withdrawals are held for 24 hours after a reset; the member is told by SMS', async () => {
    const u = await user();
    await resetPasscode(u.phone);
    const notice = await one(pool, `select body from message_outbox where recipient = $1 and body like '%passcode was reset%' order by created_at desc limit 1`, [u.phone]);
    assert.match(notice.body, /withdrawals are paused for 24 hours/);

    const login = await call(null, 'POST', '/api/auth/login', { identifier: u.phone, passcode: '7392' });
    assert.equal(login.status, 200);
    const fresh = { ...u, cookie: String(login.headers['set-cookie']).split(';')[0] };
    const w = await call(fresh, 'POST', '/api/wallet/withdraw', { amount: 100 });
    assert.equal(w.status, 403);
    assert.equal(w.body.error.code, 'WITHDRAWAL_HOLD');
    assert.ok(w.body.error.details.holdUntil);
    assert.equal((await call(fresh, 'POST', `/api/savings/${randomUUID()}/withdraw`, { amount: 100 })).body.error.code, 'WITHDRAWAL_HOLD');

    await advance(25);
    const later = await call(null, 'POST', '/api/auth/login', { identifier: u.phone, passcode: '7392' });
    const again = await call({ ...u, cookie: String(later.headers['set-cookie']).split(';')[0] }, 'POST', '/api/wallet/withdraw', { amount: 100 });
    assert.notEqual(again.body.error?.code, 'WITHDRAWAL_HOLD', 'after 24 hours only the usual checks apply');
  });

  test('changing the passcode while signed in does not hold withdrawals', async () => {
    const u = await user();
    await ok(u, 'POST', '/api/me/passcode', { currentPin: '2580', pin: '7392' });
    assert.notEqual((await call(u, 'POST', '/api/wallet/withdraw', { amount: 100 })).body.error?.code, 'WITHDRAWAL_HOLD');
  });
});

describe('constant-time code checks', () => {
  test('safeEqual matches equal hashes only, and handles different lengths and missing values', () => {
    assert.equal(safeEqual('abc123', 'abc123'), true);
    assert.equal(safeEqual('abc123', 'abc124'), false);
    assert.equal(safeEqual('abc', 'abc123'), false);
    assert.equal(safeEqual(null, 'abc'), false);
    assert.equal(safeEqual(undefined, undefined), false);
  });
});
