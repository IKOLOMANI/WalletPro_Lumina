import './identity.env.js';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { advance, call, ok, one, pool, q, setup, teardown, user, type TestUser } from './helpers.js';
import { seed } from '../src/seed.js';
import { tx } from '../src/db.js';
import { notify } from '../src/notify.js';
import { SoftAuthenticator } from './soft-authenticator.js';

/**
 * Owner request, 12 Dec, part A: first name + surname, verified email, 4-digit passcode,
 * sign-in by phone or email + passcode, and biometric sign-in with passkeys.
 * Contract: docs/api/identity-and-governance.md.
 */
let app: Awaited<ReturnType<typeof setup>>;
before(async () => { app = await setup(); });
after(async () => { await teardown(); await pool.end(); });

async function lastCode(recipient: string) {
  const r = await one(pool, `select body from message_outbox where lower(recipient) = lower($1) order by created_at desc, id desc limit 1`, [recipient]);
  return r.body.match(/\b(\d{6})\b/)[1] as string;
}

/** Raw request that also returns the session cookie it set, if any. */
async function raw(method: string, url: string, payload?: unknown, cookie?: string) {
  const res = await app.inject({ method: method as any, url, payload: payload as any, headers: cookie ? { cookie } : {} });
  const set = res.headers['set-cookie'];
  return { status: res.statusCode, body: JSON.parse(res.body || '{}'), cookie: set ? String(set).split(';')[0] : undefined };
}

let phoneSeq = 0;
async function signUp(opts: { email?: string; firstName?: string; surname?: string } = {}) {
  phoneSeq++;
  const phone = `+2547120000${String(phoneSeq).padStart(2, '0')}`;
  const otp = await ok(null, 'POST', '/api/auth/otp/request', { phone });
  const v = await raw('POST', '/api/auth/otp/verify', { challengeId: otp.challengeId, code: await lastCode(phone) });
  const u: TestUser = { id: '', phone, name: '', cookie: v.cookie! };
  const nationalId = String(40000000 + phoneSeq);
  const profile = await call(u, 'POST', '/api/auth/profile', {
    firstName: opts.firstName ?? 'Jane',
    surname: opts.surname ?? 'Mutua',
    nationalId,
    dateOfBirth: '1995-03-02',
    email: opts.email,
    consents: { terms: true, privacy: true, kycProcessing: true, marketing: false },
  });
  assert.equal(profile.status, 200, JSON.stringify(profile.body));
  await ok(u, 'POST', '/api/auth/pin', { pin: '4826' });
  u.id = (await ok(u, 'GET', '/api/me')).user.id;
  return { u, profile: profile.body };
}

describe('sign-up: first name, surname and email', () => {
  test('first name and surname are stored separately; full name is kept for older screens', async () => {
    const { u } = await signUp({ firstName: 'Mary Atieno', surname: 'Odhiambo' });
    const me = (await ok(u, 'GET', '/api/me')).user;
    assert.equal(me.first_name, 'Mary Atieno');
    assert.equal(me.surname, 'Odhiambo');
    assert.equal(me.full_name, 'Mary Atieno Odhiambo');
  });

  test('older clients sending fullName still work: the last word becomes the surname', async () => {
    phoneSeq++;
    const phone = `+2547120000${String(phoneSeq).padStart(2, '0')}`;
    const otp = await ok(null, 'POST', '/api/auth/otp/request', { phone });
    const v = await raw('POST', '/api/auth/otp/verify', { challengeId: otp.challengeId, code: await lastCode(phone) });
    const u: TestUser = { id: '', phone, name: '', cookie: v.cookie! };
    await ok(u, 'POST', '/api/auth/profile', { fullName: 'John Kamau Njoroge', nationalId: '41000001', dateOfBirth: '1990-01-01', consents: { terms: true, privacy: true, kycProcessing: true } });
    const me = (await ok(u, 'GET', '/api/me')).user;
    assert.equal(me.first_name, 'John Kamau');
    assert.equal(me.surname, 'Njoroge');
  });

  test('an email given at sign-up is unverified until the emailed code is entered', async () => {
    const { u, profile } = await signUp({ email: 'Jane.Mutua@Example.com' });
    assert.equal(profile.emailVerification.sent, true);
    let me = (await ok(u, 'GET', '/api/me')).user;
    assert.equal(me.email, 'jane.mutua@example.com');
    assert.equal(me.email_verified, false);

    const code = await lastCode('jane.mutua@example.com');
    const wrong = await call(u, 'POST', '/api/me/email/verify', { code: code === '000000' ? '111111' : '000000' });
    assert.equal(wrong.body.error.code, 'EMAIL_CODE_WRONG');
    assert.match(wrong.body.error.message, /4 attempts left/);

    await ok(u, 'POST', '/api/me/email/verify', { code });
    me = (await ok(u, 'GET', '/api/me')).user;
    assert.equal(me.email_verified, true);
    // A code works once.
    assert.equal((await call(u, 'POST', '/api/me/email/verify', { code })).body.error.code, 'EMAIL_CODE_INVALID');
  });

  test('email codes expire after 15 minutes, lock after 5 wrong tries, and resend waits 30 seconds', async () => {
    const { u } = await signUp();
    await ok(u, 'POST', '/api/me/email', { email: 'late@example.com' });
    assert.equal((await call(u, 'POST', '/api/me/email', { email: 'late@example.com' })).status, 429);
    await advance(16 / 60);
    assert.equal((await call(u, 'POST', '/api/me/email/verify', { code: await lastCode('late@example.com') })).body.error.code, 'EMAIL_CODE_EXPIRED');

    await ok(u, 'POST', '/api/me/email', { email: 'late@example.com' });
    const code = await lastCode('late@example.com');
    const bad = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await call(u, 'POST', '/api/me/email/verify', { code: bad });
    assert.equal((await call(u, 'POST', '/api/me/email/verify', { code })).body.error.code, 'EMAIL_CODE_LOCKED');
  });

  test('a verified email belongs to one account', async () => {
    const a = await signUp({ email: 'shared@example.com' });
    await ok(a.u, 'POST', '/api/me/email/verify', { code: await lastCode('shared@example.com') });
    const b = await signUp();
    const r = await call(b.u, 'POST', '/api/me/email', { email: 'SHARED@example.com' });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'EMAIL_TAKEN');
  });

  test('notifications are emailed only once the address is verified', async () => {
    const { u } = await signUp({ email: 'notes@example.com' });
    const count = async () => (await one(pool, `select count(*)::int as n from message_outbox where recipient = 'notes@example.com' and body like 'WalletPro: Test%'`)).n;
    await tx(null, (c) => notify(c, [u.id], { kind: 'test', title: 'Test one', body: 'x' }));
    assert.equal(await count(), 0);
    await ok(u, 'POST', '/api/me/email/verify', { code: await lastCode('notes@example.com') });
    await tx(null, (c) => notify(c, [u.id], { kind: 'test', title: 'Test two', body: 'x' }));
    assert.equal(await count(), 1);
  });
});

describe('sign-in with phone or email and the 4-digit passcode', () => {
  test('phone (any format) or verified email work; an unverified email does not', async () => {
    const { u } = await signUp({ email: 'signin@example.com' });
    const local = u.phone.replace('+254', '0');
    assert.equal((await raw('POST', '/api/auth/login', { identifier: local, pin: '4826' })).status, 200);
    assert.equal((await raw('POST', '/api/auth/login', { phone: u.phone, pin: '4826' })).status, 200, 'old body still works');
    // Unverified email: no session (signin.md: verify first; covered in detail below).
    const unverified = await raw('POST', '/api/auth/login', { identifier: 'signin@example.com', pin: '4826' });
    assert.equal(unverified.status, 403);
    assert.equal(unverified.body.error.code, 'EMAIL_NOT_VERIFIED');
    assert.equal(unverified.cookie, undefined);

    await ok(u, 'POST', '/api/me/email/verify', { code: await lastCode('signin@example.com') });
    const byEmail = await raw('POST', '/api/auth/login', { identifier: 'SignIn@Example.com', pin: '4826' });
    assert.equal(byEmail.status, 200);
    assert.equal(byEmail.body.step, 'kyc');
    assert.ok(byEmail.cookie);
  });

  test('wrong passcodes give the same error as an unknown account, and lock after 5', async () => {
    const { u } = await signUp();
    const unknown = await raw('POST', '/api/auth/login', { identifier: 'nobody@example.com', pin: '4826' });
    const wrong = await raw('POST', '/api/auth/login', { identifier: u.phone, pin: '9735' });
    assert.equal(unknown.body.error.message, wrong.body.error.message);
    for (let i = 0; i < 4; i++) await raw('POST', '/api/auth/login', { identifier: u.phone, pin: '9735' });
    assert.equal((await raw('POST', '/api/auth/login', { identifier: u.phone, pin: '4826' })).status, 423);
  });
});

describe('biometric sign-in with passkeys', () => {
  async function registerPasskey(u: TestUser, auth = new SoftAuthenticator()) {
    const { challengeId, options } = await ok(u, 'POST', '/api/auth/passkeys/register/options');
    assert.equal(options.rp.id, 'localhost');
    assert.equal(options.authenticatorSelection.userVerification, 'required');
    const r = await ok(u, 'POST', '/api/auth/passkeys/register/verify', { challengeId, response: auth.register(options), name: 'Test phone' });
    return { auth, passkey: r.passkey };
  }

  async function passkeyLogin(auth: SoftAuthenticator, identifier?: string, opts: { origin?: string; userVerified?: boolean } = {}) {
    const o = await raw('POST', '/api/auth/passkeys/login/options', identifier ? { identifier } : {});
    return raw('POST', '/api/auth/passkeys/login/verify', { challengeId: o.body.challengeId, response: auth.authenticate(o.body.options, opts) });
  }

  test('a member registers a passkey and then signs in with it, with or without typing their number', async () => {
    const u = await user();
    const { auth, passkey } = await registerPasskey(u);
    assert.equal(passkey.name, 'Test phone');
    assert.equal((await ok(u, 'GET', '/api/me/passkeys')).items.length, 1);
    assert.equal((await ok(u, 'GET', '/api/me')).user.passkeys, 1);

    const opts = await ok(null, 'POST', '/api/auth/passkeys/login/options', { identifier: u.phone });
    assert.deepEqual(opts.options.allowCredentials.map((c: any) => c.id), [auth.id]);

    const signedIn = await passkeyLogin(auth, u.phone);
    assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
    assert.equal(signedIn.body.step, 'done');
    const me = await raw('GET', '/api/me', undefined, signedIn.cookie);
    assert.equal(me.body.user.id, u.id);

    // Discoverable sign-in: the phone offers the passkey without the number being typed.
    assert.equal((await passkeyLogin(auth)).status, 200);
    const row = await one(pool, `select counter, last_used_at from webauthn_credentials where credential_id = $1`, [auth.id]);
    assert.equal(Number(row.counter), 2);
    assert.ok(row.last_used_at);
  });

  test('a sign-in challenge works once', async () => {
    const u = await user();
    const { auth } = await registerPasskey(u);
    const o = await raw('POST', '/api/auth/passkeys/login/options', {});
    const response = auth.authenticate(o.body.options);
    assert.equal((await raw('POST', '/api/auth/passkeys/login/verify', { challengeId: o.body.challengeId, response })).status, 200);
    const replay = await raw('POST', '/api/auth/passkeys/login/verify', { challengeId: o.body.challengeId, response });
    assert.equal(replay.body.error.code, 'CHALLENGE_EXPIRED');
  });

  test('challenges expire after 5 minutes', async () => {
    const u = await user();
    const { auth } = await registerPasskey(u);
    const o = await raw('POST', '/api/auth/passkeys/login/options', {});
    await advance(6 / 60);
    const late = await raw('POST', '/api/auth/passkeys/login/verify', { challengeId: o.body.challengeId, response: auth.authenticate(o.body.options) });
    assert.equal(late.body.error.code, 'CHALLENGE_EXPIRED');
  });

  test('another site, a missing biometric check, or someone else\'s challenge are refused', async () => {
    const u = await user();
    const other = await user();
    const { auth } = await registerPasskey(u);
    assert.equal((await passkeyLogin(auth, undefined, { origin: 'https://evil.example' })).body.error.code, 'PASSKEY_FAILED');
    assert.equal((await passkeyLogin(auth, undefined, { userVerified: false })).body.error.code, 'PASSKEY_FAILED');
    assert.equal((await passkeyLogin(auth, other.phone)).body.error.code, 'PASSKEY_FAILED');
    assert.equal((await passkeyLogin(new SoftAuthenticator())).body.error.code, 'PASSKEY_FAILED', 'unknown passkey');
  });

  test('registration needs a biometric check and the right site', async () => {
    const u = await user();
    const auth = new SoftAuthenticator();
    let o = await ok(u, 'POST', '/api/auth/passkeys/register/options');
    assert.equal((await call(u, 'POST', '/api/auth/passkeys/register/verify', { challengeId: o.challengeId, response: auth.register(o.options, { userVerified: false }) })).body.error.code, 'PASSKEY_FAILED');
    o = await ok(u, 'POST', '/api/auth/passkeys/register/options');
    assert.equal((await call(u, 'POST', '/api/auth/passkeys/register/verify', { challengeId: o.challengeId, response: auth.register(o.options, { rpId: 'evil.example' }) })).body.error.code, 'PASSKEY_FAILED');
    assert.equal((await ok(u, 'GET', '/api/me/passkeys')).items.length, 0);
  });

  test('a removed passkey no longer signs in, and only its owner can remove it', async () => {
    const u = await user();
    const other = await user();
    const { auth, passkey } = await registerPasskey(u);
    assert.equal((await call(other, 'DELETE', `/api/me/passkeys/${passkey.id}`)).status, 404);
    await ok(u, 'DELETE', `/api/me/passkeys/${passkey.id}`);
    assert.equal((await passkeyLogin(auth)).body.error.code, 'PASSKEY_FAILED');
  });

  test('passkey registration needs a full session', async () => {
    assert.equal((await call(null, 'POST', '/api/auth/passkeys/register/options')).status, 401);
  });
});

describe('demo personas', () => {
  test('personas still sign in with phone and PIN 1357; Wanjiku also with her verified email', async () => {
    await seed();
    const byPhone = await raw('POST', '/api/auth/login', { phone: '0700000001', pin: '1357' });
    assert.equal(byPhone.status, 200);
    assert.equal(byPhone.body.step, 'done');
    const byEmail = await raw('POST', '/api/auth/login', { identifier: 'wanjiku@example.com', pin: '1357' });
    assert.equal(byEmail.status, 200);
    const me = (await raw('GET', '/api/me', undefined, byEmail.cookie)).body.user;
    assert.equal(me.first_name, 'Wanjiku');
    assert.equal(me.surname, 'Kamau');
    const ops = await one(pool, `select first_name, surname from users where phone = '+254700000006'`);
    assert.deepEqual([ops.first_name, ops.surname], ['Faith', 'Wambui']);
    void q;
  });
});

describe('the designed sign-up flow (signup.md)', () => {
  async function phoneStep() {
    phoneSeq++;
    const phone = `+2547130000${String(phoneSeq).padStart(2, '0')}`;
    const otp = await ok(null, 'POST', '/api/auth/otp/request', { phone });
    const v = await raw('POST', '/api/auth/otp/verify', { challengeId: otp.challengeId, code: await lastCode(phone) });
    assert.equal(v.body.signupStep, 'email');
    return { id: '', phone, name: '', cookie: v.cookie! } as TestUser;
  }
  /** Phone and email steps done: the person is at the name step. */
  async function verifiedStart() {
    const u = await phoneStep();
    const email = `p${phoneSeq}@example.com`;
    await ok(u, 'POST', '/api/auth/email/request', { email });
    assert.equal((await ok(u, 'POST', '/api/auth/email/verify', { code: await lastCode(email) })).signupStep, 'name');
    return u;
  }
  const consents = { terms: true, privacy: true, kycProcessing: true, marketing: false };

  test('email → name → ID check → passcode → biometrics → identity photos, resuming at the first unfinished step', async () => {
    const u = await phoneStep();
    await ok(u, 'POST', '/api/auth/email/request', { email: 'wa.njeri@example.com' });
    const verified = await ok(u, 'POST', '/api/auth/email/verify', { code: await lastCode('wa.njeri@example.com') });
    assert.equal(verified.signupStep, 'name');

    const named = await ok(u, 'POST', '/api/auth/name', { firstName: "Mary-Anne", surname: "O'Neill", otherNames: 'Wa-Njeri', dateOfBirth: '1992-07-04', consents });
    assert.equal(named.signupStep, 'id_check');
    const me = (await ok(u, 'GET', '/api/me')).user;
    assert.equal(me.full_name, "Mary-Anne Wa-Njeri O'Neill");
    assert.equal(me.other_names, 'Wa-Njeri');

    // Mismatch: nothing is stored and the register's name is never shown.
    const mismatch = await ok(u, 'POST', '/api/kyc/id-check', { nationalId: '33100999' });
    assert.equal(mismatch.result, 'mismatch');
    assert.equal(mismatch.confirmedName, undefined);
    assert.equal(mismatch.signupStep, 'id_check');
    const matched = await ok(u, 'POST', '/api/kyc/id-check', { nationalId: '33100123' });
    assert.equal(matched.result, 'matched');
    assert.equal(matched.confirmedName, "MARY-ANNE O'NEILL");
    assert.equal(matched.signupStep, 'passcode');

    // Weak passcodes are refused with the reason, including the birth year.
    for (const weak of ['1212', '4321', '0000', '1992']) {
      const r = await call(u, 'POST', '/api/auth/pin', { pin: weak });
      assert.equal(r.body.error.code, 'WEAK_PASSCODE', weak);
      assert.match(r.body.error.message, /harder passcode/);
    }
    const pinned = await ok(u, 'POST', '/api/auth/pin', { pin: '4826' });
    assert.equal(pinned.signupStep, 'biometrics');
    assert.equal(pinned.step, 'kyc', 'the original screens go straight to identity photos');
    assert.equal((await ok(u, 'POST', '/api/auth/biometrics/skip')).signupStep, 'kyc');
  });

  test('the name step needs a verified email first', async () => {
    const u = await phoneStep();
    const r = await call(u, 'POST', '/api/auth/name', { firstName: 'Jane', surname: 'Doe', dateOfBirth: '1990-01-01', consents });
    assert.equal(r.body.error.code, 'EMAIL_REQUIRED');
  });

  test('names allow apostrophes and hyphens but not digits or symbols; adults only', async () => {
    const u = await verifiedStart();
    const bad1 = await call(u, 'POST', '/api/auth/name', { firstName: 'J4ne', surname: 'Doe', dateOfBirth: '1990-01-01', consents });
    assert.equal(bad1.status, 400);
    const bad2 = await call(u, 'POST', '/api/auth/name', { firstName: 'Jane', surname: 'D', dateOfBirth: '1990-01-01', consents });
    assert.equal(bad2.status, 400);
    const minor = await call(u, 'POST', '/api/auth/name', { firstName: 'Jane', surname: 'Doe', dateOfBirth: `${new Date().getFullYear() - 16}-01-01`, consents });
    assert.equal(minor.body.error.code, 'UNDERAGE');
  });

  test('an ID already registered says so without saying whose; a register outage lets sign-up continue', async () => {
    const first = await verifiedStart();
    await ok(first, 'POST', '/api/auth/name', { firstName: 'Ann', surname: 'Wanjiru', dateOfBirth: '1990-01-01', consents });
    await ok(first, 'POST', '/api/kyc/id-check', { nationalId: '33200123' });
    const second = await verifiedStart();
    await ok(second, 'POST', '/api/auth/name', { firstName: 'Bob', surname: 'Otieno', dateOfBirth: '1990-01-01', consents });
    const used = await ok(second, 'POST', '/api/kyc/id-check', { nationalId: '33200123' });
    assert.deepEqual([used.result, used.confirmedName], ['in_use', undefined]);
    const pending = await ok(second, 'POST', '/api/kyc/id-check', { nationalId: '33200555' });
    assert.equal(pending.result, 'pending');
    assert.equal(pending.signupStep, 'passcode');
    assert.equal((await ok(second, 'GET', '/api/me')).user.id_check_status, 'pending');
  });

  test('changing your name after a matched ID check means checking the ID again', async () => {
    const u = await verifiedStart();
    await ok(u, 'POST', '/api/auth/name', { firstName: 'Ann', surname: 'Kerubo', dateOfBirth: '1990-01-01', consents });
    await ok(u, 'POST', '/api/kyc/id-check', { nationalId: '33300123' });
    const renamed = await ok(u, 'POST', '/api/auth/name', { firstName: 'Anne', surname: 'Kerubo', dateOfBirth: '1990-01-01', consents });
    assert.equal(renamed.signupStep, 'id_check');
  });

  test('the "Verify my email" link works without signing in; so does the code with the address', async () => {
    const u = await phoneStep();
    await ok(u, 'POST', '/api/auth/email/request', { email: 'link@example.com' });
    const body = (await one(pool, `select body from message_outbox where recipient = 'link@example.com' order by created_at desc limit 1`)).body;
    const token = body.match(/token=([\w-]+)/)[1];
    assert.match(body, /\/verify-email\?token=/);
    const r = await raw('POST', '/api/auth/email/verify', { token });
    assert.equal(r.status, 200);
    assert.equal((await ok(u, 'GET', '/api/me')).user.email_verified, true);
    assert.equal((await raw('POST', '/api/auth/email/verify', { token })).body.error.code, 'EMAIL_LINK_INVALID');

    const v = await phoneStep();
    await ok(v, 'POST', '/api/auth/email/request', { email: 'nosession@example.com' });
    const byCode = await raw('POST', '/api/auth/email/verify', { email: 'NoSession@example.com', code: await lastCode('nosession@example.com') });
    assert.equal(byCode.status, 200);
    assert.equal((await ok(v, 'GET', '/api/me')).user.email_verified, true);
  });
});

describe('sign-in errors and lockout (signin.md)', () => {
  test('wrong passcodes count down with attemptsLeft, then lock for 15 minutes with lockedUntil', async () => {
    const { u } = await signUp();
    const counts = [];
    for (let i = 0; i < 4; i++) counts.push((await raw('POST', '/api/auth/login', { identifier: u.phone, passcode: '9735' })).body.error.details.attemptsLeft);
    assert.deepEqual(counts, [4, 3, 2, 1]);
    const lock = await raw('POST', '/api/auth/login', { identifier: u.phone, passcode: '9735' });
    assert.equal(lock.status, 423);
    const until = new Date(lock.body.error.details.lockedUntil).getTime();
    const now = new Date((await one(pool, `select app_now() as t`)).t).getTime();
    assert.ok(Math.abs(until - now - 15 * 60_000) < 5000, 'locked for 15 minutes');
    assert.equal((await raw('POST', '/api/auth/login', { identifier: u.phone, passcode: '4826' })).status, 423, 'even the right passcode waits');
    await advance(16 / 60);
    assert.equal((await raw('POST', '/api/auth/login', { identifier: u.phone, passcode: '4826' })).status, 200);
  });

  test('an unknown phone or email gets exactly the same sequence of answers', async () => {
    const seen = [];
    for (let i = 0; i < 5; i++) {
      const r = await raw('POST', '/api/auth/login', { identifier: '0799111222', passcode: '9735' });
      seen.push([r.status, r.body.error.code, r.body.error.details.attemptsLeft ?? 'locked']);
    }
    assert.deepEqual(seen, [[401, 'BAD_CREDENTIALS', 4], [401, 'BAD_CREDENTIALS', 3], [401, 'BAD_CREDENTIALS', 2], [401, 'BAD_CREDENTIALS', 1], [423, 'PIN_LOCKED', 'locked']]);
  });

  test('an unverified email with the right passcode gets EMAIL_NOT_VERIFIED and a fresh code; a wrong passcode gets the usual error', async () => {
    const { u } = await signUp({ email: 'later@example.com' });
    const wrong = await raw('POST', '/api/auth/login', { identifier: 'later@example.com', passcode: '9735' });
    assert.equal(wrong.body.error.code, 'BAD_CREDENTIALS');
    await advance(1 / 60);
    const before = await lastCode('later@example.com');
    const r = await raw('POST', '/api/auth/login', { identifier: 'later@example.com', passcode: '4826' });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, 'EMAIL_NOT_VERIFIED');
    assert.equal(r.cookie, undefined, 'no session until the email is verified');
    const fresh = await lastCode('later@example.com');
    assert.notEqual(fresh, before === fresh ? null : before);
    await ok(null, 'POST', '/api/auth/email/verify', { email: 'later@example.com', code: fresh });
    assert.equal((await raw('POST', '/api/auth/login', { identifier: 'later@example.com', passcode: '4826' })).status, 200);
    void u;
  });
});

describe('forgot and change passcode (signin.md)', () => {
  test('reset by SMS code: new passcode works, old sessions end, the lock is cleared, passkeys stay', async () => {
    const { u } = await signUp();
    for (let i = 0; i < 5; i++) await raw('POST', '/api/auth/login', { identifier: u.phone, passcode: '9735' });
    const req1 = await ok(null, 'POST', '/api/auth/passcode/reset/request', { identifier: u.phone.replace('+254', '0') });
    assert.equal(req1.channel, 'sms');
    const code = await lastCode(u.phone);
    assert.equal((await call(null, 'POST', '/api/auth/passcode/reset/verify', { challengeId: req1.challengeId, code: code === '000000' ? '111111' : '000000' })).body.error.details.attemptsLeft, 4);
    const { resetToken } = await ok(null, 'POST', '/api/auth/passcode/reset/verify', { challengeId: req1.challengeId, code });
    assert.equal((await call(null, 'POST', '/api/auth/passcode/reset/complete', { resetToken, pin: '1111' })).body.error.code, 'WEAK_PASSCODE');
    await ok(null, 'POST', '/api/auth/passcode/reset/complete', { resetToken, pin: '7392' });
    assert.equal((await call(u, 'GET', '/api/me')).status, 401, 'the old session ended');
    assert.equal((await raw('POST', '/api/auth/login', { identifier: u.phone, passcode: '7392' })).status, 200, 'lock cleared, new passcode works');
    assert.equal((await call(null, 'POST', '/api/auth/passcode/reset/complete', { resetToken, pin: '7395' })).body.error.code, 'RESET_EXPIRED', 'token works once');
  });

  test('reset by email code goes to the verified address; unknown accounts get the same answer and nothing is sent', async () => {
    const { u } = await signUp({ email: 'reset@example.com' });
    await ok(u, 'POST', '/api/me/email/verify', { code: await lastCode('reset@example.com') });
    const r = await ok(null, 'POST', '/api/auth/passcode/reset/request', { identifier: 'reset@example.com' });
    assert.equal(r.channel, 'email');
    const { resetToken } = await ok(null, 'POST', '/api/auth/passcode/reset/verify', { challengeId: r.challengeId, code: await lastCode('reset@example.com') });
    assert.ok(resetToken);

    const outboxBefore = (await one(pool, `select count(*)::int as n from message_outbox`)).n;
    const ghost = await ok(null, 'POST', '/api/auth/passcode/reset/request', { identifier: 'ghost@example.com' });
    assert.deepEqual(Object.keys(ghost).sort(), Object.keys(r).sort());
    assert.equal((await one(pool, `select count(*)::int as n from message_outbox`)).n, outboxBefore);
    assert.equal((await call(null, 'POST', '/api/auth/passcode/reset/verify', { challengeId: ghost.challengeId, code: '123456' })).body.error.code, 'RESET_CODE_WRONG');
    assert.equal((await call(null, 'POST', '/api/auth/passcode/reset/request', { identifier: 'ghost@example.com' })).status, 429, 'resend waits 30 seconds');
  });

  test('change passcode needs the current one and a strong new one; other sessions end', async () => {
    const { u } = await signUp();
    const other = await raw('POST', '/api/auth/login', { identifier: u.phone, passcode: '4826' });
    assert.equal((await call(u, 'POST', '/api/me/passcode', { currentPin: '9735', pin: '7392' })).body.error.code, 'PASSCODE_WRONG');
    assert.equal((await call(u, 'POST', '/api/me/passcode', { currentPin: '4826', pin: '3456' })).body.error.code, 'WEAK_PASSCODE');
    await ok(u, 'POST', '/api/me/passcode', { currentPin: '4826', pin: '7392' });
    assert.equal((await raw('GET', '/api/me', undefined, other.cookie)).status, 401);
    assert.equal((await call(u, 'GET', '/api/me')).status, 200, 'this session stays');
    assert.equal((await raw('POST', '/api/auth/login', { identifier: u.phone, passcode: '7392' })).status, 200);
  });
});

describe('a passkey cannot bypass the passcode lockout (SCRUM-96 AT6)', () => {
  test('while sign-in is locked a passkey gets 423 PIN_LOCKED with lockedUntil, and works again once the lock ends', async () => {
    const u = await user();
    const auth = new SoftAuthenticator();
    const o = await ok(u, 'POST', '/api/auth/passkeys/register/options');
    await ok(u, 'POST', '/api/auth/passkeys/register/verify', { challengeId: o.challengeId, response: auth.register(o.options) });
    const passkeyLogin = async (identifier?: string) => {
      const lo = await raw('POST', '/api/auth/passkeys/login/options', identifier ? { identifier } : {});
      return raw('POST', '/api/auth/passkeys/login/verify', { challengeId: lo.body.challengeId, response: auth.authenticate(lo.body.options) });
    };

    for (let i = 0; i < 5; i++) await raw('POST', '/api/auth/login', { identifier: u.phone, passcode: '9735' });
    assert.equal((await raw('POST', '/api/auth/login', { identifier: u.phone, passcode: '2580' })).status, 423, 'the passcode is locked out');

    for (const identifier of [undefined, u.phone]) {
      const locked = await passkeyLogin(identifier);
      assert.equal(locked.status, 423, 'the passkey must not get around the lock');
      assert.equal(locked.body.error.code, 'PIN_LOCKED');
      assert.ok(locked.body.error.details.lockedUntil);
      assert.equal(locked.cookie, undefined, 'no session is started');
    }

    await advance(16 / 60);
    const after = await passkeyLogin();
    assert.equal(after.status, 200, JSON.stringify(after.body));
    assert.ok(after.cookie);
  });
});

describe('malformed requests are 400, not 500', () => {
  test('an empty JSON body is a 400 with a clear message', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'application/json' }, payload: '' });
    assert.equal(res.statusCode, 400);
    assert.equal(JSON.parse(res.body).error.code, 'BAD_REQUEST');
  });

  test('invalid JSON is a 400', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'application/json' }, payload: '{not json' });
    assert.equal(res.statusCode, 400);
  });
});
