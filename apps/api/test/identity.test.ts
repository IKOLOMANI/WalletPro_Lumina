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
  await ok(u, 'POST', '/api/auth/pin', { pin: '2580' });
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
    assert.equal((await raw('POST', '/api/auth/login', { identifier: local, pin: '2580' })).status, 200);
    assert.equal((await raw('POST', '/api/auth/login', { phone: u.phone, pin: '2580' })).status, 200, 'old body still works');
    const unverified = await raw('POST', '/api/auth/login', { identifier: 'signin@example.com', pin: '2580' });
    assert.equal(unverified.status, 401);
    assert.equal(unverified.body.error.code, 'BAD_CREDENTIALS');

    await ok(u, 'POST', '/api/me/email/verify', { code: await lastCode('signin@example.com') });
    const byEmail = await raw('POST', '/api/auth/login', { identifier: 'SignIn@Example.com', pin: '2580' });
    assert.equal(byEmail.status, 200);
    assert.equal(byEmail.body.step, 'kyc');
    assert.ok(byEmail.cookie);
  });

  test('wrong passcodes give the same error as an unknown account, and lock after 5', async () => {
    const { u } = await signUp();
    const unknown = await raw('POST', '/api/auth/login', { identifier: 'nobody@example.com', pin: '2580' });
    const wrong = await raw('POST', '/api/auth/login', { identifier: u.phone, pin: '9753' });
    assert.equal(unknown.body.error.message, wrong.body.error.message);
    for (let i = 0; i < 4; i++) await raw('POST', '/api/auth/login', { identifier: u.phone, pin: '9753' });
    assert.equal((await raw('POST', '/api/auth/login', { identifier: u.phone, pin: '2580' })).status, 423);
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
