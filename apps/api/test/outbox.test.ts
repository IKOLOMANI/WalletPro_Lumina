import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { advance, ok, one, pool, q, setup, teardown, user } from './helpers.js';
import { atConfig, backoffSeconds, sendOutbox, setMessagingFetch } from '../src/messaging.js';
import { sms } from '../src/notify.js';
import { buildServer } from '../src/server.js';

let app: FastifyInstance;
before(async () => { app = await setup(); });
after(async () => { setMessagingFetch(null); await teardown(); await pool.end(); });

// Tests run in DEMO_MODE, which only allows the AT sandbox account.
const ENV = { AT_USERNAME: 'sandbox', AT_API_KEY: 'at-key-test', AT_SENDER_ID: 'WALLETPRO', AT_DLR_KEY: 'dlr-key-test-1234' };

type Seen = { url: string; headers: Record<string, string>; form: URLSearchParams };
let seen: Seen[] = [];
let reply: (form: URLSearchParams, n: number) => { status: number; body: any } | 'network';
let msgN = 0;

/** Recorded Africa's Talking SMS API responses. */
const accepted = (form: URLSearchParams) => ({
  status: 201,
  body: { SMSMessageData: { Message: 'Sent to 1/1 Total Cost: KES 0.8000', Recipients: [{ statusCode: 101, number: form.get('to'), status: 'Success', cost: 'KES 0.8000', messageId: `ATXid_test_${++msgN}` }] } },
});
const recipientStatus = (code: number, status: string) => (form: URLSearchParams) => ({
  status: 201,
  body: { SMSMessageData: { Message: 'Sent to 0/1 Total Cost: 0', Recipients: [{ statusCode: code, number: form.get('to'), status, cost: '0', messageId: 'None' }] } },
});

function enable() {
  Object.assign(process.env, ENV);
  seen = [];
  reply = accepted;
  setMessagingFetch(async (input, init) => {
    const form = new URLSearchParams(String(init?.body ?? ''));
    seen.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string>, form });
    const r = reply(form, seen.length);
    if (r === 'network') throw new DOMException('timeout', 'TimeoutError');
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  });
}
function disable() {
  for (const k of Object.keys(ENV)) delete process.env[k];
  setMessagingFetch(null);
}

let phoneN = 0;
const phone = () => `+2547990${String(++phoneN).padStart(5, '0')}`;
const row = (recipient: string) => one(pool, `select * from message_outbox where recipient = $1 order by created_at desc limit 1`, [recipient]);

async function drain() {
  // Leave earlier tests' rows alone: only this test's messages matter, but the worker sends whatever is due.
  return sendOutbox(500) as Promise<{ sent: number; retrying: number; failed: number; expired: number }>;
}

describe('SCRUM-29 outbox without a provider (simulator)', () => {
  test('messages are recorded as sent exactly as before, and the worker leaves them alone', async () => {
    const p = phone();
    await sms(pool, p, 'Hello from the simulator');
    const r = await row(p);
    assert.equal(r.status, 'sent');
    assert.equal(r.provider, 'simulator');
    await drain();
    assert.equal((await row(p)).attempts, 0);
  });

  test('the demo SMS inbox still shows OTP codes', async () => {
    const p = '0799111222';
    await ok(null, 'POST', '/api/auth/otp/request', { phone: p });
    const inbox = await ok(null, 'GET', `/api/demo/sms?phone=${p}`);
    assert.match(inbox.items[0].body, /verification code is \d{6}/);
  });
});

describe("SCRUM-11 / SCRUM-29 Africa's Talking SMS sender", () => {
  beforeEach(enable);
  afterEach(disable);

  test('partial configuration fails naming the missing variable, never the value', () => {
    assert.throws(() => atConfig({ AT_API_KEY: 'very-secret' }), (e: Error) => /AT_USERNAME/.test(e.message) && !/very-secret/.test(e.message));
    assert.equal(atConfig({}), null);
    assert.equal(atConfig({ AT_USERNAME: 'sandbox', AT_API_KEY: 'k' })?.baseUrl, 'https://api.sandbox.africastalking.com');
    assert.equal(atConfig({ AT_USERNAME: 'walletpro', AT_API_KEY: 'k' }, false)?.baseUrl, 'https://api.africastalking.com');
  });

  test('DEMO_MODE refuses a live Africa\'s Talking account, at start-up', async () => {
    assert.throws(() => atConfig({ AT_USERNAME: 'walletpro', AT_API_KEY: 'k' }, true), /DEMO_MODE.*sandbox/);
    assert.ok(atConfig({ AT_USERNAME: 'sandbox', AT_API_KEY: 'k' }, true));
    process.env.AT_USERNAME = 'walletpro';
    try {
      await assert.rejects(buildServer(), /DEMO_MODE.*sandbox/);
    } finally {
      process.env.AT_USERNAME = ENV.AT_USERNAME;
    }
  });

  test('only the delivery-report route accepts form-encoded bodies', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/otp/request', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'phone=0799000111' });
    assert.notEqual(res.statusCode, 200, 'refused (Fastify 415; the generic error handler reports it as 500)');
    assert.equal((await q(pool, `select 1 from otp_challenges where phone = '+254799000111'`)).length, 0);
  });

  test('queues, sends through the AT API and records the provider message id', async () => {
    const p = phone();
    await sms(pool, p, 'Your test message');
    assert.equal((await row(p)).status, 'queued');
    await drain();
    const r = await row(p);
    assert.equal(r.status, 'sent');
    assert.equal(r.provider, 'africastalking');
    assert.match(r.provider_message_id, /^ATXid_test_/);
    assert.ok(r.sent_at);
    const req = seen.find((s) => s.form.get('to') === p)!;
    assert.equal(req.url, 'https://api.sandbox.africastalking.com/version1/messaging');
    assert.equal(req.headers.apiKey, 'at-key-test');
    assert.equal(req.headers.Accept, 'application/json');
    assert.equal(req.form.get('username'), 'sandbox');
    assert.equal(req.form.get('from'), 'WALLETPRO');
    assert.equal(req.form.get('message'), 'Your test message');
  });

  test('a registration OTP goes out through the provider', async () => {
    const p = '0799333444';
    await ok(null, 'POST', '/api/auth/otp/request', { phone: p });
    await drain();
    const r = await row('+254799333444');
    assert.equal(r.status, 'sent');
    assert.ok(r.expires_at, 'OTP messages carry an expiry');
  });

  test('notifications to members are queued for the provider too', async () => {
    const u = await user();
    await q(pool, `delete from message_outbox where recipient = $1`, [u.phone]);
    const { notify } = await import('../src/notify.js');
    const { tx } = await import('../src/db.js');
    await tx(null, (c) => notify(c, [u.id], { kind: 'test', title: 'Test', body: 'Body' }));
    assert.equal((await row(u.phone)).status, 'queued');
    await drain();
    assert.equal((await row(u.phone)).status, 'sent');
  });

  test('transient failures retry with backoff, then give up', async () => {
    const p = phone();
    let calls = 0;
    reply = (form) => (form.get('to') === p ? (++calls, { status: 500, body: { error: 'Internal' } }) : accepted(form));
    await sms(pool, p, 'Retry me');
    await drain();
    let r = await row(p);
    assert.equal(r.status, 'queued');
    assert.equal(r.attempts, 1);
    assert.match(r.last_error, /HTTP 500/);
    await drain();
    assert.equal(calls, 1, 'not retried before the backoff');
    for (let i = 0; i < 10; i++) {
      await advance(1);
      await drain();
    }
    r = await row(p);
    assert.equal(r.status, 'failed');
    assert.equal(r.attempts, 6);
    assert.equal(calls, 6);
    assert.deepEqual([1, 2, 3, 7, 20].map(backoffSeconds), [60, 120, 240, 3600, 3600]);
  });

  test('a retry succeeds once the provider recovers', async () => {
    const p = phone();
    reply = (form) => (form.get('to') === p ? 'network' : accepted(form));
    await sms(pool, p, 'Eventually');
    await drain();
    assert.equal((await row(p)).status, 'queued');
    reply = accepted;
    await advance(1);
    await drain();
    const r = await row(p);
    assert.equal(r.status, 'sent');
    assert.equal(r.attempts, 2);
  });

  test('a permanent rejection fails at once', async () => {
    const p = phone();
    reply = recipientStatus(403, 'InvalidPhoneNumber');
    await sms(pool, p, 'Bad number');
    await drain();
    const r = await row(p);
    assert.equal(r.status, 'failed');
    assert.equal(r.attempts, 1);
    assert.equal(r.last_error, '403 InvalidPhoneNumber');
  });

  test('an OTP that could not go out in time expires instead of arriving late', async () => {
    const p = phone();
    reply = (form) => (form.get('to') === p ? 'network' : accepted(form));
    await sms(pool, p, 'Your WalletPro verification code is 123456.', null, { ttlMinutes: 5 });
    await drain();
    reply = accepted;
    await advance(1);
    await drain();
    assert.equal((await row(p)).status, 'expired');
    assert.equal(seen.filter((s) => s.form.get('to') === p).length, 1);
  });

  test('message bodies (OTP codes) never reach the logs', async () => {
    const p = phone();
    reply = recipientStatus(403, 'InvalidPhoneNumber');
    const logged: string[] = [];
    const orig = { warn: console.warn, error: console.error, log: console.log };
    console.warn = console.error = console.log = (...a: unknown[]) => void logged.push(a.map(String).join(' '));
    try {
      await sms(pool, p, 'Your WalletPro verification code is 987654.');
      await drain();
    } finally {
      Object.assign(console, orig);
    }
    assert.ok(logged.length > 0);
    assert.ok(logged.every((l) => !l.includes('987654')));
  });

  test('delivery reports mark messages delivered or failed, need the key and never go backwards', async () => {
    const p1 = phone();
    const p2 = phone();
    await sms(pool, p1, 'One');
    await sms(pool, p2, 'Two');
    await drain();
    const [m1, m2] = [await row(p1), await row(p2)];
    const dlr = (key: string, fields: Record<string, string>) =>
      app.inject({ method: 'POST', url: `/api/sms/delivery?key=${key}`, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams(fields).toString() });

    assert.equal((await dlr('wrong', { id: m1.provider_message_id, status: 'Success' })).statusCode, 401);
    assert.equal((await row(p1)).status, 'sent');

    const res = await dlr(ENV.AT_DLR_KEY, { id: m1.provider_message_id, status: 'Success', phoneNumber: p1, networkCode: '63902', retryCount: '0' });
    assert.equal(res.statusCode, 200);
    assert.equal((await row(p1)).status, 'delivered');
    await dlr(ENV.AT_DLR_KEY, { id: m1.provider_message_id, status: 'Failed', failureReason: 'UserInBlacklist' });
    assert.equal((await row(p1)).status, 'delivered');

    await dlr(ENV.AT_DLR_KEY, { id: m2.provider_message_id, status: 'Buffered' });
    assert.equal((await row(p2)).status, 'sent');
    await dlr(ENV.AT_DLR_KEY, { id: m2.provider_message_id, status: 'Failed', failureReason: 'AbsentSubscriber' });
    const r2 = await row(p2);
    assert.equal(r2.status, 'failed');
    assert.equal(r2.last_error, 'Failed: AbsentSubscriber');

    const unknown = JSON.parse((await dlr(ENV.AT_DLR_KEY, { id: 'ATXid_nope', status: 'Success' })).body);
    assert.equal(unknown.matched, false);
  });

  test('ops can see delivery status, with codes masked', async () => {
    const opsUser = await user({ roles: ['ops'] });
    const r = await ok(opsUser, 'GET', '/api/ops/messages');
    const m = r.items.find((i: any) => i.status === 'delivered');
    assert.ok(m);
    assert.equal(m.provider, 'africastalking');
    assert.ok(r.items.every((i: any) => !/\b\d{6}\b/.test(i.body)));
  });
});
