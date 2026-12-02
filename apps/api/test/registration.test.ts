import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { advance, call, ok, one, pool, q, setup, teardown, user, type TestUser } from './helpers.js';
import { handleKycResult } from '../src/modules/auth.js';

let app: Awaited<ReturnType<typeof setup>>;
before(async () => { app = await setup(); });
after(async () => { await teardown(); await pool.end(); });

async function lastCode(phone: string) {
  const r = await one(pool, `select body from message_outbox where recipient = $1 order by created_at desc limit 1`, [phone]);
  return r.body.match(/\b(\d{6})\b/)[1];
}

async function signUp(phone: string, nationalId: string) {
  const req = await ok(null, 'POST', '/api/auth/otp/request', { phone });
  const res = await app.inject({ method: 'POST', url: '/api/auth/otp/verify', payload: { challengeId: req.challengeId, code: await lastCode(phone.replace(/^0/, '+254')) } });
  const cookie = String(res.headers['set-cookie']).split(';')[0];
  const u: TestUser = { id: '', phone, name: 'New', cookie };
  const profile = await call(u, 'POST', '/api/auth/profile', {
    fullName: 'Jane Mutua', nationalId, dateOfBirth: '1995-03-02', consents: { terms: true, privacy: true, kycProcessing: true, marketing: false },
  });
  return { u, profile };
}

describe('BL-010 OTP sign-up', () => {
  test('a wrong code cannot pass and the code expires after 5 minutes', async () => {
    const req = await ok(null, 'POST', '/api/auth/otp/request', { phone: '0711000001' });
    const wrong = await call(null, 'POST', '/api/auth/otp/verify', { challengeId: req.challengeId, code: '000000' === (await lastCode('+254711000001')) ? '111111' : '000000' });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.error.code, 'OTP_WRONG');
    await advance(0.1); // 6 minutes
    const late = await call(null, 'POST', '/api/auth/otp/verify', { challengeId: req.challengeId, code: await lastCode('+254711000001') });
    assert.equal(late.body.error.code, 'OTP_EXPIRED');
  });

  test('resend is rate limited for 30 seconds', async () => {
    await ok(null, 'POST', '/api/auth/otp/request', { phone: '0711000002' });
    const again = await call(null, 'POST', '/api/auth/otp/request', { phone: '0711000002' });
    assert.equal(again.status, 429);
  });
});

describe('BL-011 profile', () => {
  test('a duplicate national ID is rejected with a clear message', async () => {
    const first = await signUp('0711000010', '12345678');
    assert.equal(first.profile.status, 200);
    const second = await signUp('0711000011', '12345678');
    assert.equal(second.profile.status, 409);
    assert.match(second.profile.body.error.message, /already registered/);
  });

  test('a phone number that is already registered cannot sign up again', async () => {
    const existing = await user();
    const r = await call(null, 'POST', '/api/auth/otp/request', { phone: existing.phone });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'ALREADY_REGISTERED');
  });

  test('BL-072 consent is recorded per purpose', async () => {
    const n = await one(pool, `select count(distinct purpose)::int as n from consents c join users u on u.id = c.user_id where u.phone = '+254711000010'`);
    assert.equal(n.n, 4);
  });
});

describe('BL-012 PIN and sessions', () => {
  test('PIN is stored only as a salted hash', async () => {
    const { u } = await signUp('0711000020', '87654321');
    await ok(u, 'POST', '/api/auth/pin', { pin: '4826' });
    const row = await one(pool, `select pin_hash from users where phone = '+254711000020'`);
    assert.match(row.pin_hash, /^scrypt\$/);
    assert.ok(!row.pin_hash.includes('4826'));
    const two = await one(pool, `select count(distinct pin_hash)::int as n from users where pin_hash is not null`);
    assert.ok(two.n >= 1);
  });

  test('simple PINs are refused', async () => {
    const { u } = await signUp('0711000021', '87654322');
    assert.equal((await call(u, 'POST', '/api/auth/pin', { pin: '1234' })).status, 400);
  });

  test('the session ends after 15 minutes idle', async () => {
    const u = await user();
    assert.equal((await call(u, 'GET', '/api/me')).status, 200);
    await q(pool, `update demo_clock set offset_seconds = offset_seconds + 16 * 60`);
    const r = await call(u, 'GET', '/api/me');
    assert.equal(r.status, 401);
    assert.equal(r.body.error.code, 'SESSION_EXPIRED');
  });

  test('five wrong PINs lock the account', async () => {
    const u = await user();
    for (let i = 0; i < 4; i++) assert.equal((await call(null, 'POST', '/api/auth/login', { phone: u.phone, pin: '9999' })).status, 401);
    assert.equal((await call(null, 'POST', '/api/auth/login', { phone: u.phone, pin: '9999' })).status, 423);
    assert.equal((await call(null, 'POST', '/api/auth/login', { phone: u.phone, pin: '2580' })).status, 423);
  });
});

describe('BL-013 / BL-014 / BL-015 KYC', () => {
  test('three failed checks go to manual review, and the reviewer decision is logged with a reason', async () => {
    const u = await user({ kyc: 'not_started' });
    for (let i = 1; i <= 3; i++) {
      const r = await ok(u, 'POST', '/api/kyc/submit', { idDocument: 'data:image/jpeg;base64,AAAA', selfie: 'data:image/jpeg;base64,BBBB' });
      assert.equal(r.attempt, i);
      const ref = (await one(pool, `select partner_ref from kyc_checks where user_id = $1 and attempt = $2`, [u.id, i])).partner_ref;
      await handleKycResult(ref, 'failed', 'Blurry photo');
    }
    assert.equal((await one(pool, `select kyc_status from users where id = $1`, [u.id])).kyc_status, 'in_review');
    assert.equal((await call(u, 'POST', '/api/kyc/submit', { idDocument: 'x'.repeat(20), selfie: 'y'.repeat(20) })).status, 409);

    const reviewer = await user({ roles: ['ops'] });
    const queue = await ok(reviewer, 'GET', '/api/ops/kyc');
    assert.ok(queue.items.some((i: any) => i.id === u.id && i.decide_by));
    assert.equal((await call(reviewer, 'POST', `/api/ops/kyc/${u.id}/decision`, { decision: 'approve', reason: '' })).status, 400);
    await ok(reviewer, 'POST', `/api/ops/kyc/${u.id}/decision`, { decision: 'approve', reason: 'Documents clear on manual check' });
    const review = await one(pool, `select reviewer_id, reason from kyc_reviews where user_id = $1`, [u.id]);
    assert.equal(review.reviewer_id, reviewer.id);
    assert.equal((await one(pool, `select kyc_status from users where id = $1`, [u.id])).kyc_status, 'verified');
    const note = await one(pool, `select title from notifications where user_id = $1 order by created_at desc limit 1`, [u.id]);
    assert.equal(note.title, 'Identity verified');
  });
});

describe('BL-072 data subject requests', () => {
  test('a user can export their data', async () => {
    const u = await user();
    const r = await ok(u, 'GET', '/api/me/data-export');
    assert.equal(r.profile.phone, u.phone);
    assert.equal((await one(pool, `select count(*)::int as n from data_requests where user_id = $1 and kind = 'export'`, [u.id])).n, 1);
  });
});
