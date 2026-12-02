import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, privateDecrypt, constants } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { activeGroup, advance, call, ok, one, pool, q, setup, teardown, user, walletBalance } from './helpers.js';
import { tx } from '../src/db.js';
import { darajaConfig, darajaTimestamp, securityCredential, setDarajaFetch } from '../src/daraja.js';
import { CALLBACK_KEY, dispatchQueuedPayouts, initiateStk, resolveStuckStk, stkCallbackBody } from '../src/mpesa.js';

let app: FastifyInstance;
before(async () => { app = await setup(); });
after(async () => { setDarajaFetch(null); await teardown(); await pool.end(); });

const ENV = {
  MPESA_ENV: 'sandbox',
  MPESA_CONSUMER_KEY: 'ck-test',
  MPESA_CONSUMER_SECRET: 'cs-test',
  MPESA_SHORTCODE: '174379',
  MPESA_PASSKEY: 'passkey-test',
  PUBLIC_BASE_URL: 'https://walletpro.example',
  MPESA_B2C_SHORTCODE: '600999',
  MPESA_B2C_INITIATOR_NAME: 'testapi',
  MPESA_B2C_SECURITY_CREDENTIAL: 'cred-test',
};

type Seen = { url: string; method: string; headers: Record<string, string>; body: any };
let seen: Seen[] = [];
let routes: Record<string, (body: any, n: number) => { status: number; body: any } | 'network'> = {};

function json(status: number, body: any) {
  return { status, body };
}

/** Recorded Daraja responses (shapes from the Daraja API docs). */
function defaultRoutes() {
  let n = 0;
  routes = {
    '/oauth/v1/generate': () => json(200, { access_token: `tok-${++n}`, expires_in: '3599' }),
    '/mpesa/stkpush/v1/processrequest': (_b, i) =>
      json(200, { MerchantRequestID: `29115-${i}`, CheckoutRequestID: `ws_CO_TEST_${Date.now()}_${i}`, ResponseCode: '0', ResponseDescription: 'Success. Request accepted for processing', CustomerMessage: 'Success. Request accepted for processing' }),
    '/mpesa/stkpushquery/v1/query': () => json(500, { requestId: 'q1', errorCode: '500.001.1001', errorMessage: 'The transaction is being processed' }),
    '/mpesa/b2c/v3/paymentrequest': (b) => json(200, { ConversationID: `AG_TEST_${b.OriginatorConversationID}`, OriginatorConversationID: b.OriginatorConversationID, ResponseCode: '0', ResponseDescription: 'Accept the service request successfully.' }),
  };
}

const counts: Record<string, number> = {};
function install() {
  setDarajaFetch(async (input, init) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    seen.push({ url: String(input), method: init?.method ?? 'GET', headers: (init?.headers ?? {}) as Record<string, string>, body });
    counts[url.pathname] = (counts[url.pathname] ?? 0) + 1;
    const r = routes[url.pathname]?.(body, counts[url.pathname]);
    if (!r) return new Response('{}', { status: 404 });
    if (r === 'network') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  });
}

const calls = (path: string) => seen.filter((s) => s.url.includes(path));

async function until(fn: () => Promise<boolean>, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out waiting');
}

function enable() {
  Object.assign(process.env, ENV);
  for (const k of Object.keys(counts)) delete counts[k];
  seen = [];
  defaultRoutes();
  install();
}
function disable() {
  for (const k of [...Object.keys(ENV), 'MPESA_CALLBACK_IPS']) delete process.env[k];
  setDarajaFetch(null);
}

async function stkCallback(body: unknown, key = CALLBACK_KEY(), remoteAddress = '127.0.0.1') {
  const res = await app.inject({ method: 'POST', url: `/api/mpesa/stk/callback?key=${key}`, payload: body as any, remoteAddress });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}
async function b2cCallback(path: 'result' | 'timeout', body: unknown) {
  const res = await app.inject({ method: 'POST', url: `/api/mpesa/b2c/${path}?key=${CALLBACK_KEY()}`, payload: body as any });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

describe('SCRUM-24 Daraja configuration', () => {
  test('no MPESA_* variables keeps the simulator', () => {
    assert.equal(darajaConfig({}), null);
  });

  test('partial configuration fails naming the missing variables, never the values', () => {
    assert.throws(() => darajaConfig({ MPESA_CONSUMER_KEY: 'super-secret-value' }), (e: Error) => {
      assert.match(e.message, /MPESA_CONSUMER_SECRET/);
      assert.match(e.message, /MPESA_PASSKEY/);
      assert.doesNotMatch(e.message, /super-secret-value/);
      return true;
    });
  });

  test('production refuses demo mode, plain http and a missing B2C setup', () => {
    const prod = { ...ENV, MPESA_ENV: 'production' };
    assert.throws(() => darajaConfig(prod, true), /DEMO_MODE/);
    assert.throws(() => darajaConfig({ ...prod, PUBLIC_BASE_URL: 'http://x.example' }, false), /https/);
    const { MPESA_B2C_SHORTCODE: _a, MPESA_B2C_INITIATOR_NAME: _b, MPESA_B2C_SECURITY_CREDENTIAL: _c, ...noB2c } = prod;
    assert.throws(() => darajaConfig(noB2c, false), /B2C/);
    assert.equal(darajaConfig(prod, false)?.baseUrl, 'https://api.safaricom.co.ke');
    assert.equal(darajaConfig(ENV, true)?.baseUrl, 'https://sandbox.safaricom.co.ke');
  });

  test('B2C security credential is the initiator password encrypted with the Safaricom certificate', () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const cred = securityCredential('Safaricom999!*!', publicKey.export({ type: 'spki', format: 'pem' }).toString());
    const plain = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(cred, 'base64'));
    assert.equal(plain.toString(), 'Safaricom999!*!');
  });

  test('timestamps are Nairobi local time', () => {
    assert.equal(darajaTimestamp(new Date('2026-12-04T06:05:09Z')), '20261204090509');
  });
});

describe('SCRUM-24 Daraja STK push', () => {
  beforeEach(enable);
  afterEach(disable);

  test('sends a signed STK push, caches the OAuth token and stores Daraja\'s CheckoutRequestID', async () => {
    const g = await activeGroup(0);
    const a = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 1500 });
    const b = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 200 });
    assert.equal(calls('/oauth/').length, 1, 'token fetched once and reused');
    assert.match(calls('/oauth/')[0].headers.Authorization, /^Basic /);
    const push = calls('/stkpush/')[0];
    assert.equal(push.headers.Authorization, 'Bearer tok-1');
    assert.equal(push.body.BusinessShortCode, '174379');
    assert.equal(push.body.Password, Buffer.from(`174379passkey-test${push.body.Timestamp}`).toString('base64'));
    assert.equal(push.body.Amount, 1500);
    assert.equal(push.body.PartyA, g.chair.phone.slice(1));
    assert.equal(push.body.PhoneNumber, g.chair.phone.slice(1));
    assert.equal(push.body.TransactionType, 'CustomerPayBillOnline');
    assert.equal(push.body.CallBackURL, `https://walletpro.example/api/mpesa/stk/callback?key=${CALLBACK_KEY()}`);
    assert.ok(push.body.TransactionDesc.length <= 13 && push.body.AccountReference.length <= 12);
    assert.match(a.checkout.checkout_request_id, /^ws_CO_TEST_/);
    assert.notEqual(a.checkout.checkout_request_id, b.checkout.checkout_request_id);
    const row = await one(pool, `select provider, merchant_request_id from mpesa_stk_requests where checkout_request_id = $1`, [a.checkout.checkout_request_id]);
    assert.equal(row.provider, 'daraja');
    assert.equal(row.merchant_request_id, '29115-1');
    assert.equal(await walletBalance(g.id), 0, 'nothing credited before the callback');
  });

  test('an expired token (401) is refreshed once and the call retried', async () => {
    const g = await activeGroup(0);
    await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 100 });
    const push = routes['/mpesa/stkpush/v1/processrequest'];
    let first = true;
    routes['/mpesa/stkpush/v1/processrequest'] = (b, n) => (first ? ((first = false), json(401, { errorCode: '404.001.03', errorMessage: 'Invalid Access Token' })) : push(b, n));
    await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 100 });
    assert.equal(calls('/oauth/').length, 2);
    assert.equal(calls('/stkpush/').at(-1)!.headers.Authorization, 'Bearer tok-2');
  });

  test('a refused push returns a friendly error and leaves nothing pending', async () => {
    const g = await activeGroup(0);
    routes['/mpesa/stkpush/v1/processrequest'] = () => json(400, { requestId: 'x', errorCode: '400.002.02', errorMessage: 'Bad Request - Invalid PhoneNumber' });
    const r = await call(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 100 });
    assert.equal(r.status, 502);
    assert.equal(r.body.error.code, 'MPESA_UNAVAILABLE');
    const rows = await q(pool, `select status, push_state from mpesa_stk_requests where user_id = $1`, [g.chair.id]);
    assert.deepEqual(rows, [{ status: 'failed', push_state: 'refused' }]);
  });

  test('the request row is committed before the push: a transaction that fails afterwards cannot lose the payment', async () => {
    const g = await activeGroup(0);
    let checkout = '';
    await assert.rejects(
      tx(g.chair.id, async (c) => {
        checkout = (await initiateStk(c, { userId: g.chair.id, phone: g.chair.phone, amount: 90000, purpose: 'group_contribution', groupId: g.id })).checkout_request_id;
        throw new Error('something after the push failed');
      }),
      /something after the push failed/,
    );
    const stk = await one(pool, `select * from mpesa_stk_requests where checkout_request_id = $1`, [checkout]);
    assert.equal(stk.push_state, 'sent');
    const r = await stkCallback(stkCallbackBody(checkout, true, stk.amount, stk.phone, 'TLK0000010', undefined, stk.merchant_request_id));
    assert.equal(r.status, 200);
    assert.equal(await walletBalance(g.id), 90000, 'the customer paid, so the group is credited');
  });

  test('a callback that arrives before the CheckoutRequestID is recorded is still credited, once', async () => {
    const g = await activeGroup(0);
    const push = routes['/mpesa/stkpush/v1/processrequest'];
    routes['/mpesa/stkpush/v1/processrequest'] = (b, n) => {
      const res: any = push(b, n);
      raced = stkCallback(stkCallbackBody(res.body.CheckoutRequestID, true, b.Amount * 100, `+${b.PhoneNumber}`, 'TLK0000011', undefined, res.body.MerchantRequestID));
      return res;
    };
    let raced: Promise<{ status: number }> = Promise.resolve({ status: 0 });
    // The mock answers synchronously, so the callback is delivered while initiateStk still waits.
    const r = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 400 });
    assert.equal((await raced).status, 200);
    const stk = await one(pool, `select * from mpesa_stk_requests where id = $1`, [r.checkout.id]);
    assert.equal(stk.checkout_request_id, r.checkout.checkout_request_id);
    assert.equal(stk.status, 'succeeded');
    assert.equal(await walletBalance(g.id), 40000);
  });

  test('a push with no answer can still be credited by its callback, and is parked if none comes', async () => {
    const g = await activeGroup(0);
    routes['/mpesa/stkpush/v1/processrequest'] = () => 'network';
    const r = await call(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 600 });
    assert.equal(r.status, 502);
    assert.equal(r.body.error.code, 'MPESA_UNCONFIRMED');
    const row = await one(pool, `select * from mpesa_stk_requests where user_id = $1 order by created_at desc limit 1`, [g.chair.id]);
    assert.equal(row.push_state, 'sending');
    // Safaricom did send the prompt and the customer paid: the callback names a CheckoutRequestID we never saw.
    const cb = await stkCallback(stkCallbackBody('ws_CO_NEVER_SEEN_1', true, 60000, g.chair.phone, 'TLK0000012', undefined, 'mr-x'));
    assert.equal(cb.status, 200);
    assert.equal(await walletBalance(g.id), 60000);
    assert.equal((await one(pool, `select checkout_request_id from mpesa_stk_requests where id = $1`, [row.id])).checkout_request_id, 'ws_CO_NEVER_SEEN_1');

    await call(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 700 });
    const lost = await one(pool, `select id from mpesa_stk_requests where user_id = $1 and amount = 70000`, [g.chair.id]);
    await advance(1);
    await resolveStuckStk();
    assert.deepEqual(await one(pool, `select status, result_code from mpesa_stk_requests where id = $1`, [lost.id]), { status: 'failed', result_code: -3 });
  });

  test('cents are refused before calling M-Pesa', async () => {
    const g = await activeGroup(0);
    const r = await call(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 100.5 });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'WHOLE_SHILLINGS');
    assert.equal(calls('/stkpush/').length, 0);
  });
});

describe('SCRUM-24 hardened STK callbacks', () => {
  beforeEach(enable);
  afterEach(disable);

  async function pending(amount = 1500) {
    const g = await activeGroup(0);
    const r = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount });
    const stk = await one(pool, `select * from mpesa_stk_requests where checkout_request_id = $1`, [r.checkout.checkout_request_id]);
    return { g, stk };
  }

  test('a confirmed callback credits once; a repeated callback credits once', async () => {
    const { g, stk } = await pending();
    const body = stkCallbackBody(stk.checkout_request_id, true, stk.amount, stk.phone, 'TLK1234567', undefined, stk.merchant_request_id);
    assert.equal((await stkCallback(body)).body.ResultDesc, 'Accepted');
    assert.equal(await walletBalance(g.id), 150000);
    assert.equal((await stkCallback(body)).body.ResultDesc, 'Duplicate ignored');
    assert.equal(await walletBalance(g.id), 150000);
    const row = await one(pool, `select status, receipt, resolved_by, callback_count from mpesa_stk_requests where id = $1`, [stk.id]);
    assert.deepEqual(row, { status: 'succeeded', receipt: 'TLK1234567', resolved_by: 'callback', callback_count: 2 });
    const logged = await q(pool, `select outcome, body from mpesa_callbacks where ref = $1 order by id`, [stk.checkout_request_id]);
    assert.deepEqual(logged.map((l) => l.outcome), ['succeeded', 'duplicate (succeeded)']);
    const stored = JSON.stringify(logged[0].body);
    assert.ok(!stored.includes(stk.phone.slice(1)), 'full payer number is not kept');
    assert.match(stored, /254\d{3}\*\*\*\d{3}/);
  });

  test('a wrong URL key is rejected without touching the payment', async () => {
    const { g, stk } = await pending();
    const r = await stkCallback(stkCallbackBody(stk.checkout_request_id, true, stk.amount, stk.phone, 'TLK0000001', undefined, stk.merchant_request_id), 'wrong-key-wrong-key-xxxx');
    assert.equal(r.status, 401);
    assert.equal(await walletBalance(g.id), 0);
  });

  test('the allowlist uses the address the trusted proxy saw, not a forged X-Forwarded-For', async () => {
    process.env.MPESA_CALLBACK_IPS = 'safaricom';
    const { g, stk } = await pending();
    const body = stkCallbackBody(stk.checkout_request_id, true, stk.amount, stk.phone, 'TLK0000013', undefined, stk.merchant_request_id);
    const send = (xff: string) => app.inject({ method: 'POST', url: `/api/mpesa/stk/callback?key=${CALLBACK_KEY()}`, payload: body, remoteAddress: '10.0.0.1', headers: { 'x-forwarded-for': xff } });
    assert.equal((await send('196.201.214.200, 203.0.113.50')).statusCode, 403, 'forged left-most entry is ignored');
    assert.equal(await walletBalance(g.id), 0);
    assert.equal((await send('203.0.113.50, 196.201.214.200')).statusCode, 200);
    assert.equal(await walletBalance(g.id), 150000);
  });

  test('with MPESA_CALLBACK_IPS set, only Safaricom addresses are accepted', async () => {
    process.env.MPESA_CALLBACK_IPS = 'safaricom';
    const { g, stk } = await pending();
    const body = stkCallbackBody(stk.checkout_request_id, true, stk.amount, stk.phone, 'TLK0000002', undefined, stk.merchant_request_id);
    assert.equal((await stkCallback(body, CALLBACK_KEY(), '203.0.113.9')).status, 403);
    assert.equal(await walletBalance(g.id), 0);
    assert.equal((await stkCallback(body, CALLBACK_KEY(), '196.201.214.200')).status, 200);
    assert.equal(await walletBalance(g.id), 150000);
  });

  test('a different amount or payer is parked, not credited', async () => {
    const a = await pending(1000);
    await stkCallback(stkCallbackBody(a.stk.checkout_request_id, true, 50000, a.stk.phone, 'TLK0000003', undefined, a.stk.merchant_request_id));
    assert.equal(await walletBalance(a.g.id), 0);
    assert.match((await one(pool, `select result_desc from mpesa_stk_requests where id = $1`, [a.stk.id])).result_desc, /Amount mismatch/);

    const b = await pending(1000);
    await stkCallback(stkCallbackBody(b.stk.checkout_request_id, true, b.stk.amount, '+254799999999', 'TLK0000004', undefined, b.stk.merchant_request_id));
    assert.equal(await walletBalance(b.g.id), 0);
    assert.match((await one(pool, `select result_desc from mpesa_stk_requests where id = $1`, [b.stk.id])).result_desc, /Phone mismatch/);
  });

  test('a masked payer number is accepted', async () => {
    const { g, stk } = await pending(1000);
    const body: any = stkCallbackBody(stk.checkout_request_id, true, stk.amount, stk.phone, 'TLK0000005', undefined, stk.merchant_request_id);
    body.Body.stkCallback.CallbackMetadata.Item[2].Value = '2547******123';
    await stkCallback(body);
    assert.equal(await walletBalance(g.id), 100000);
  });

  test('a callback whose MerchantRequestID does not match is rejected', async () => {
    const { g, stk } = await pending();
    const r = await stkCallback(stkCallbackBody(stk.checkout_request_id, true, stk.amount, stk.phone, 'TLK0000006', undefined, 'forged'));
    assert.equal(r.status, 400);
    assert.equal(await walletBalance(g.id), 0);
  });

  test('malformed and unknown callbacks are rejected and logged', async () => {
    assert.equal((await stkCallback({ hello: 'world' })).status, 400);
    const r = await stkCallback(stkCallbackBody('ws_CO_UNKNOWN', true, 100, '+254700000000', 'TLK0000007'));
    assert.equal(r.status, 404);
    const logged = await one(pool, `select outcome from mpesa_callbacks where ref = 'ws_CO_UNKNOWN'`);
    assert.match(logged.outcome, /^rejected/);
  });
});

describe('SCRUM-24 STK status query for stuck requests', () => {
  beforeEach(enable);
  afterEach(disable);

  test('resolves pending requests with no callback, and a late callback does not credit again', async () => {
    const g = await activeGroup(0);
    const paid = (await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 700 })).checkout.checkout_request_id;
    const cancelled = (await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 300 })).checkout.checkout_request_id;
    const open = (await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 200 })).checkout.checkout_request_id;

    // Too fresh to query.
    assert.deepEqual(await resolveStuckStk(), { checked: 0, succeeded: 0, failed: 0, pending: 0 });

    routes['/mpesa/stkpushquery/v1/query'] = (b) =>
      b.CheckoutRequestID === paid ? json(200, { ResponseCode: '0', ResultCode: '0', ResultDesc: 'The service request is processed successfully.' })
      : b.CheckoutRequestID === cancelled ? json(200, { ResponseCode: '0', ResultCode: '1032', ResultDesc: 'Request cancelled by user' })
      : json(500, { errorCode: '500.001.1001', errorMessage: 'The transaction is being processed' });
    await advance(1);
    const r: any = await resolveStuckStk();
    // Earlier tests leave pending rows too; those answer "still processing".
    assert.equal(r.succeeded, 1);
    assert.equal(r.failed, 1);
    assert.equal(r.checked, r.pending + 2);
    const q1 = calls('/stkpushquery/')[0].body;
    assert.equal(q1.Password, Buffer.from(`174379passkey-test${q1.Timestamp}`).toString('base64'));

    assert.equal(await walletBalance(g.id), 70000);
    const st = async (id: string) => one(pool, `select status, resolved_by from mpesa_stk_requests where checkout_request_id = $1`, [id]);
    assert.deepEqual(await st(paid), { status: 'succeeded', resolved_by: 'status_query' });
    assert.deepEqual(await st(cancelled), { status: 'failed', resolved_by: 'status_query' });
    assert.deepEqual(await st(open), { status: 'pending', resolved_by: null });

    // Queried again only after a minute.
    assert.equal((await resolveStuckStk() as any).checked, 0);

    const opsUser = await user({ roles: ['ops'] });
    const stk = await one(pool, `select * from mpesa_stk_requests where checkout_request_id = $1`, [paid]);
    // The late callback disagrees on the amount: nothing more is credited, and operations are told.
    const late = await stkCallback(stkCallbackBody(paid, true, 90000, stk.phone, 'TLK0000008', undefined, stk.merchant_request_id));
    assert.equal(late.body.ResultDesc, 'Duplicate ignored');
    assert.equal(await walletBalance(g.id), 70000);
    assert.equal((await one(pool, `select receipt from mpesa_stk_requests where id = $1`, [stk.id])).receipt, 'TLK0000008');
    await until(async () => (await q(pool, `select 1 from notifications where user_id = $1 and body like '%late callback%'`, [opsUser.id])).length === 1);
  });

  test('does nothing for the simulator', async () => {
    disable();
    assert.deepEqual(await resolveStuckStk(), { skipped: 'simulator' });
  });
});

describe('SCRUM-33 Daraja B2C payouts', () => {
  beforeEach(enable);
  afterEach(disable);

  async function fundedGroup() {
    const g = await activeGroup(0);
    const { checkout } = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 5000 });
    const stk = await one(pool, `select * from mpesa_stk_requests where checkout_request_id = $1`, [checkout.checkout_request_id]);
    await stkCallback(stkCallbackBody(stk.checkout_request_id, true, stk.amount, stk.phone, `TLK${Date.now().toString().slice(-7)}`, undefined, stk.merchant_request_id));
    assert.equal(await walletBalance(g.id), 500000);
    return g;
  }

  async function approvedPayout(g: Awaited<ReturnType<typeof activeGroup>>, amount = 1200, phone = '0711000555') {
    const { id } = await ok(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount, reason: 'Welfare', recipientPhone: phone });
    for (const o of g.officials) await ok(o, 'POST', `/api/outflows/${id}/decide`, { decision: 'approve' });
    return one(pool, `select * from payouts where request_id = $1`, [id]);
  }

  const sendState = (ref: string) => one(pool, `select send_state, status, conversation_id, mpesa_receipt, timed_out_at from payouts where partner_ref = $1`, [ref]);

  test('sends B2C after the approval commits, and a success result settles it once', async () => {
    const g = await fundedGroup();
    const p = await approvedPayout(g);
    assert.equal(p.provider, 'daraja');
    await until(async () => (await sendState(p.partner_ref)).send_state === 'sent');
    const req = calls('/b2c/')[0].body;
    assert.equal(req.OriginatorConversationID, p.partner_ref);
    assert.equal(req.InitiatorName, 'testapi');
    assert.equal(req.SecurityCredential, 'cred-test');
    assert.equal(req.CommandID, 'BusinessPayment');
    assert.equal(req.Amount, 1200);
    assert.equal(req.PartyA, '600999');
    assert.equal(req.PartyB, '254711000555');
    assert.equal(req.ResultURL, `https://walletpro.example/api/mpesa/b2c/result?key=${CALLBACK_KEY()}`);
    assert.equal(req.QueueTimeOutURL, `https://walletpro.example/api/mpesa/b2c/timeout?key=${CALLBACK_KEY()}`);
    assert.equal(await walletBalance(g.id), 380000, 'debited when sent');

    const result = {
      Result: {
        ResultType: 0, ResultCode: 0, ResultDesc: 'The service request is processed successfully.',
        OriginatorConversationID: p.partner_ref, ConversationID: `AG_TEST_${p.partner_ref}`, TransactionID: 'TLB7654321',
        ResultParameters: { ResultParameter: [{ Key: 'TransactionAmount', Value: 1200 }, { Key: 'TransactionReceipt', Value: 'TLB7654321' }, { Key: 'ReceiverPartyPublicName', Value: '254711000555 - Test' }] },
        ReferenceData: { ReferenceItem: { Key: 'QueueTimeoutURL', Value: 'https://internalsandbox.safaricom.co.ke/mpesa/b2cresults/v1/submit' } },
      },
    };
    assert.equal((await b2cCallback('result', result)).body.ResultDesc, 'Accepted');
    assert.equal((await b2cCallback('result', result)).body.ResultDesc, 'Duplicate ignored');
    const s = await sendState(p.partner_ref);
    assert.equal(s.status, 'succeeded');
    assert.equal(s.mpesa_receipt, 'TLB7654321');
    assert.equal(await walletBalance(g.id), 380000);
    const r = await one(pool, `select status from outflow_requests where id = $1`, [p.request_id]);
    assert.equal(r.status, 'paid');
    assert.equal((await one(pool, `select count(*)::int as n from partner_statement_lines where receipt = $1`, [p.partner_ref])).n, 0, 'real statements are imported, not invented');
  });

  test('a failed result returns the money', async () => {
    const g = await fundedGroup();
    const p = await approvedPayout(g, 1000, '0711000777');
    await until(async () => (await sendState(p.partner_ref)).send_state === 'sent');
    await b2cCallback('result', { Result: { ResultType: 0, ResultCode: 2040, ResultDesc: 'Credit Party customer type (Unregistered or Registered Customer) can\'t be supported by the service.', OriginatorConversationID: p.partner_ref, ConversationID: `AG_TEST_${p.partner_ref}`, TransactionID: 'TLB0000000' } });
    assert.equal((await sendState(p.partner_ref)).status, 'failed');
    assert.equal(await walletBalance(g.id), 500000);
    assert.equal((await one(pool, `select status from outflow_requests where id = $1`, [p.request_id])).status, 'failed');
  });

  test('a refused send returns the money straight away', async () => {
    const g = await fundedGroup();
    routes['/mpesa/b2c/v3/paymentrequest'] = () => json(400, { requestId: 'x', errorCode: '400.002.02', errorMessage: 'Bad Request - Invalid PartyB' });
    const p = await approvedPayout(g, 900);
    await until(async () => (await sendState(p.partner_ref)).status === 'failed');
    assert.equal(await walletBalance(g.id), 500000);
  });

  test('a send with no answer is never resent, and a timeout callback keeps the money held for operations', async () => {
    const g = await fundedGroup();
    routes['/mpesa/b2c/v3/paymentrequest'] = () => 'network';
    const p = await approvedPayout(g, 800);
    await until(async () => calls('/b2c/').length === 1);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await sendState(p.partner_ref)).send_state, 'sending');
    await advance(1);
    await dispatchQueuedPayouts();
    assert.equal(calls('/b2c/').length, 1, 'not resent');
    const alerts = await q(pool, `select 1 from notifications n join users u on u.id = n.user_id where 'ops' = any(u.roles) and n.body like $1`, [`%${p.partner_ref}%no answer%`]);
    assert.equal(alerts.length, (await q(pool, `select id from users where 'ops' = any(roles)`)).length, 'each ops user alerted once');
    assert.equal(await walletBalance(g.id), 420000);

    await b2cCallback('timeout', { Result: { ResultType: 0, ResultCode: 1, ResultDesc: 'The service request timed out.', OriginatorConversationID: p.partner_ref, ConversationID: 'AG_X' } });
    const s = await sendState(p.partner_ref);
    assert.equal(s.status, 'processing');
    assert.ok(s.timed_out_at);
    assert.equal(await walletBalance(g.id), 420000);
  });

  test('a token outage leaves the payout queued; the job sends it later', async () => {
    const g = await fundedGroup();
    setDarajaFetch(null);
    install();
    routes['/oauth/v1/generate'] = () => json(500, { errorCode: '500.001.1001', errorMessage: 'Service unavailable' });
    const p = await approvedPayout(g, 600);
    await until(async () => calls('/oauth/').length >= 1);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await sendState(p.partner_ref)).send_state, 'queued');
    defaultRoutes();
    await advance(1);
    assert.deepEqual(await dispatchQueuedPayouts(), { sent: 1, other: 0 });
    assert.equal((await sendState(p.partner_ref)).send_state, 'sent');
  });

  test('cents are refused when the payout is requested', async () => {
    const g = await fundedGroup();
    const r = await call(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 100.5, reason: 'Cents', recipientPhone: '0711000555' });
    assert.equal(r.body.error.code, 'WHOLE_SHILLINGS');
  });
});
