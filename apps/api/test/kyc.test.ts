import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { crc32 } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { advance, call, ok, one, pool, setup, teardown, user, type TestUser } from './helpers.js';
import { mapSmileResult, setKycFetch, smileCallbackKey, smileConfig, smileSignature, verifySmileSignature, zipStore } from '../src/kyc.js';
import { resolvePendingKyc } from '../src/modules/auth.js';
import { decryptPii } from '../src/security.js';

let app: FastifyInstance;
before(async () => { app = await setup(); });
after(async () => { setKycFetch(null); await teardown(); await pool.end(); });

const ENV = { SMILE_PARTNER_ID: '9999', SMILE_API_KEY: 'smile-api-key-test', PUBLIC_BASE_URL: 'https://walletpro.example' };
const CFG = { partnerId: ENV.SMILE_PARTNER_ID, apiKey: ENV.SMILE_API_KEY };

const JPEG = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]).toString('base64')}`;
const PNG = `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 9)]).toString('base64')}`;

type Seen = { url: string; method: string; body: any };
let seen: Seen[] = [];
let jobResults: Record<string, any> = {};
let uploadReply: () => { status: number; body: any } | 'network';

/** Unpack our store-only zip (first entry) to read info.json back. */
function unzipFirst(buf: Buffer): { name: string; data: Buffer; crcOk: boolean } {
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  const size = buf.readUInt32LE(18);
  const nameLen = buf.readUInt16LE(26);
  const name = buf.subarray(30, 30 + nameLen).toString();
  const data = buf.subarray(30 + nameLen, 30 + nameLen + size);
  return { name, data, crcOk: (crc32(data) >>> 0) === buf.readUInt32LE(14) };
}

let unsignedJobStatus = false;
function jobStatusReply(body: any) {
  const ts = new Date().toISOString();
  if (unsignedJobStatus) return { status: 200, body: { job_complete: true, job_success: true, result: { ResultCode: '1020', ResultText: 'Enroll User' } } };
  const r = jobResults[body.job_id];
  return { status: 200, body: { job_complete: !!r, job_success: r?.ResultCode === '1020', result: r ?? null, timestamp: ts, signature: smileSignature(CFG, ts) } };
}

function enable() {
  Object.assign(process.env, ENV);
  seen = [];
  jobResults = {};
  uploadReply = () => ({ status: 200, body: { upload_url: 'https://smile-uploads.example/signed/abc', ref_id: 'ref-1', smile_job_id: '0000000101', camera_config: '{}', code: '2202' } });
  setKycFetch(async (input, init) => {
    const url = String(input);
    const raw = init?.body;
    const body = raw instanceof Uint8Array ? Buffer.from(raw) : raw ? JSON.parse(String(raw)) : null;
    seen.push({ url, method: init?.method ?? 'GET', body });
    let r: { status: number; body: any } | 'network';
    if (url.endsWith('/v1/upload')) r = uploadReply();
    else if (url.endsWith('/v1/job_status')) r = jobStatusReply(body);
    else if (url.startsWith('https://smile-uploads.example/')) r = { status: 200, body: {} };
    else r = { status: 404, body: {} };
    if (r === 'network') throw new DOMException('timeout', 'TimeoutError');
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  });
}
function disable() {
  for (const k of Object.keys(ENV)) delete process.env[k];
  setKycFetch(null);
}

async function submit(u: TestUser) {
  return call(u, 'POST', '/api/kyc/submit', { idDocument: PNG, selfie: JPEG });
}
const latestCheck = (u: TestUser) => one(pool, `select * from kyc_checks where user_id = $1 order by created_at desc limit 1`, [u.id]);
const kycState = (u: TestUser) => one(pool, `select kyc_status, kyc_attempts from users where id = $1`, [u.id]);

function callbackBody(u: TestUser, jobId: string, result: Record<string, unknown>, signature?: string) {
  const timestamp = new Date().toISOString();
  return { ...result, PartnerParams: { user_id: u.id, job_id: jobId, job_type: 1 }, SmileJobID: '0000000101', timestamp, signature: signature ?? smileSignature(CFG, timestamp) };
}
async function callback(body: unknown, key = smileCallbackKey()) {
  const res = await app.inject({ method: 'POST', url: `/api/kyc/smile-id/callback?key=${key}`, payload: body as any });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

const EXACT = { ResultCode: '1020', ResultText: 'Enroll User', Actions: { Liveness_Check: 'Passed', Selfie_To_ID_Authority_Compare: 'Completed', Verify_ID_Number: 'Verified', Return_Personal_Info: 'Returned' } };
const NO_MATCH = { ResultCode: '1022', ResultText: 'No Match', Actions: { Liveness_Check: 'Passed', Selfie_To_ID_Authority_Compare: 'Failed', Verify_ID_Number: 'Verified' } };

describe('SCRUM-14 KYC partner configuration and helpers', () => {
  test('no SMILE_* variables keeps the simulator; partial or unsafe config fails without leaking values', () => {
    assert.equal(smileConfig({}), null);
    assert.throws(() => smileConfig({ SMILE_API_KEY: 'leak-me' }), (e: Error) => /SMILE_PARTNER_ID/.test(e.message) && /PUBLIC_BASE_URL/.test(e.message) && !/leak-me/.test(e.message));
    assert.throws(() => smileConfig({ ...ENV, SMILE_ENV: 'production' }, true), /DEMO_MODE/);
    assert.throws(() => smileConfig({ ...ENV, SMILE_JOB_TYPE: '5' }), /SMILE_JOB_TYPE/);
    assert.equal(smileConfig(ENV)?.baseUrl, 'https://testapi.smileidentity.com/v1');
    assert.equal(smileConfig({ ...ENV, SMILE_ENV: 'production' }, false)?.baseUrl, 'https://api.smileidentity.com/v1');
  });

  test('signatures follow the Smile ID v2 scheme and are checked in constant time', () => {
    const ts = '2026-12-02T10:00:00.000Z';
    const expected = createHmac('sha256', ENV.SMILE_API_KEY).update(`${ts}${ENV.SMILE_PARTNER_ID}sid_request`).digest('base64');
    assert.equal(smileSignature(CFG, ts), expected);
    assert.equal(verifySmileSignature(CFG, ts, expected), true);
    assert.equal(verifySmileSignature(CFG, ts, smileSignature(CFG, '2026-12-01T10:00:00.000Z')), false);
    assert.equal(verifySmileSignature(CFG, undefined, expected), false);
  });

  test('result codes map to outcomes with member-readable reasons; unknown codes never pass', () => {
    assert.deepEqual(mapSmileResult(EXACT), { outcome: 'passed', reason: null, resultCode: '1020' });
    assert.equal(mapSmileResult(NO_MATCH).reason, 'Selfie did not match the ID photo');
    assert.equal(mapSmileResult({ ResultCode: '1022', Actions: { Liveness_Check: 'Failed' } }).reason?.startsWith('Selfie liveness check failed'), true);
    assert.equal(mapSmileResult({ ResultCode: '1013', ResultText: 'Invalid ID', Actions: { Verify_ID_Number: 'Not Verified' } }).reason, 'ID number could not be verified with the registry');
    assert.equal(mapSmileResult({ ResultCode: '1021', ResultText: 'Partial Match' }).outcome, 'review');
    assert.equal(mapSmileResult({ ResultCode: '1015' }).outcome, 'error');
    assert.equal(mapSmileResult({ ResultCode: '9999' }).outcome, 'review');
    assert.equal(mapSmileResult({}).outcome, 'review');
  });

  test('the upload zip is valid', () => {
    const z = unzipFirst(zipStore([{ name: 'info.json', data: Buffer.from('{"a":1}') }]));
    assert.deepEqual([z.name, z.data.toString(), z.crcOk], ['info.json', '{"a":1}', true]);
  });
});

describe('SCRUM-14 Smile ID submission', () => {
  beforeEach(enable);
  afterEach(disable);

  test('uploads the ID details, the ID photo and the selfie in a signed job', async () => {
    const u = await user({ kyc: 'not_started', name: 'Jane Wanjiku Mutua' });
    const r = await submit(u);
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'pending');
    const check = await latestCheck(u);
    assert.equal(check.provider, 'smile_id');
    assert.equal(check.provider_job_id, '0000000101');

    const prep = seen.find((s) => s.url === 'https://testapi.smileidentity.com/v1/upload')!.body;
    assert.equal(prep.smile_client_id, '9999');
    assert.equal(prep.signature, smileSignature(CFG, prep.timestamp));
    assert.deepEqual(prep.partner_params, { user_id: u.id, job_id: check.partner_ref, job_type: 1 });
    assert.equal(prep.callback_url, `https://walletpro.example/api/kyc/smile-id/callback?key=${smileCallbackKey()}`);

    const put = seen.find((s) => s.url.startsWith('https://smile-uploads.example/'))!;
    assert.equal(put.method, 'PUT');
    const info = JSON.parse(unzipFirst(put.body).data.toString());
    const nid = decryptPii((await one(pool, `select national_id_enc from users where id = $1`, [u.id])).national_id_enc);
    assert.deepEqual(info.id_info, { first_name: 'Jane', last_name: 'Wanjiku Mutua', country: 'KE', id_type: 'NATIONAL_ID', id_number: nid, dob: '1990-01-01', entered: 'true' });
    assert.deepEqual(info.images.map((i: any) => i.image_type_id), [2, 3]);
    assert.equal(info.images[0].image, JPEG.split(',')[1]);
    assert.equal(info.images[1].image, PNG.split(',')[1]);
  });

  test('photos that are not JPEG or PNG are refused before anything is sent', async () => {
    const u = await user({ kyc: 'not_started' });
    const r = await call(u, 'POST', '/api/kyc/submit', { idDocument: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', selfie: JPEG });
    assert.equal(r.status, 400);
    assert.equal(seen.length, 0);
    assert.equal((await kycState(u)).kyc_attempts, 0);
  });

  test('if Smile ID does not take the job, the attempt is not counted and no ID number is logged', async () => {
    const u = await user({ kyc: 'not_started' });
    uploadReply = () => 'network';
    const nid = decryptPii((await one(pool, `select national_id_enc from users where id = $1`, [u.id])).national_id_enc);
    const logged: string[] = [];
    const orig = { warn: console.warn, error: console.error, log: console.log };
    console.warn = console.error = console.log = (...a: unknown[]) => void logged.push(a.map(String).join(' '));
    let r;
    try {
      r = await submit(u);
    } finally {
      Object.assign(console, orig);
    }
    assert.equal(r.status, 502);
    assert.equal(r.body.error.code, 'KYC_UNAVAILABLE');
    assert.deepEqual(await kycState(u), { kyc_status: 'not_started', kyc_attempts: 0 });
    assert.equal((await latestCheck(u)).status, 'error');
    assert.ok(logged.every((l) => !l.includes(nid)));
    uploadReply = () => ({ status: 200, body: { upload_url: 'https://smile-uploads.example/signed/def', smile_job_id: '0000000102', code: '2202' } });
    assert.equal((await submit(u)).status, 200);
    assert.equal((await kycState(u)).kyc_attempts, 1);
  });
});

describe('SCRUM-14 Smile ID signed callbacks', () => {
  beforeEach(enable);
  afterEach(disable);

  async function pending() {
    const u = await user({ kyc: 'not_started' });
    assert.equal((await submit(u)).status, 200);
    return { u, jobId: (await latestCheck(u)).partner_ref as string };
  }

  test('a signed callback, confirmed with job_status, verifies the member once', async () => {
    const { u, jobId } = await pending();
    jobResults[jobId] = EXACT;
    const r = await callback(callbackBody(u, jobId, EXACT));
    assert.equal(r.status, 200);
    assert.equal(r.body.outcome, 'passed');
    assert.equal((await kycState(u)).kyc_status, 'verified');
    const check = await latestCheck(u);
    assert.equal(check.status, 'passed');
    assert.equal(check.result_code, '1020');
    const again = await callback(callbackBody(u, jobId, EXACT));
    assert.equal(again.body.duplicate, true);
  });

  test('a bad signature or URL key is rejected', async () => {
    const { u, jobId } = await pending();
    jobResults[jobId] = EXACT;
    assert.equal((await callback(callbackBody(u, jobId, EXACT, 'bm90IGEgc2lnbmF0dXJl'))).status, 401);
    assert.equal((await callback(callbackBody(u, jobId, EXACT), 'wrong-key-wrong-key-xxxx')).status, 401);
    assert.equal((await kycState(u)).kyc_status, 'pending');
  });

  test('the decision comes from job_status, not from the callback body', async () => {
    const { u, jobId } = await pending();
    jobResults[jobId] = NO_MATCH;
    await callback(callbackBody(u, jobId, EXACT)); // body claims a pass; Smile ID says no match
    const s = await kycState(u);
    assert.equal(s.kyc_status, 'failed');
    const check = await latestCheck(u);
    assert.equal(check.failure_reason, 'Selfie did not match the ID photo');
    const note = await one(pool, `select body from notifications where user_id = $1 order by created_at desc limit 1`, [u.id]);
    assert.match(note.body, /Selfie did not match the ID photo\. You have 2 attempt\(s\) left/);
  });

  test('a partial match goes to manual review; a partner error does not count the attempt', async () => {
    const a = await pending();
    jobResults[a.jobId] = { ResultCode: '1021', ResultText: 'Partial Match' };
    await callback(callbackBody(a.u, a.jobId, {}));
    assert.equal((await kycState(a.u)).kyc_status, 'in_review');
    assert.equal((await latestCheck(a.u)).status, 'review');

    const b = await pending();
    jobResults[b.jobId] = { ResultCode: '1015', ResultText: 'ID Authority Unavailable' };
    await callback(callbackBody(b.u, b.jobId, {}));
    assert.deepEqual(await kycState(b.u), { kyc_status: 'not_started', kyc_attempts: 0 });
    assert.equal((await latestCheck(b.u)).status, 'error');
  });

  test('an unsigned job_status answer is not trusted', async () => {
    const { u, jobId } = await pending();
    unsignedJobStatus = true;
    try {
      const r = await callback(callbackBody(u, jobId, EXACT));
      assert.equal(r.status, 500);
    } finally {
      unsignedJobStatus = false;
    }
    assert.equal((await kycState(u)).kyc_status, 'pending');
  });

  test('a double tap starts one partner job and uses one attempt', async () => {
    const u = await user({ kyc: 'not_started' });
    const [a, b] = await Promise.all([submit(u), submit(u)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal(seen.filter((s) => s.url.endsWith('/v1/upload')).length, 1);
    assert.deepEqual(await kycState(u), { kyc_status: 'pending', kyc_attempts: 1 });
    assert.equal((await one(pool, `select count(*)::int as n from kyc_checks where user_id = $1`, [u.id])).n, 1);
  });

  test('a callback for someone else\'s job is rejected', async () => {
    const { jobId } = await pending();
    const other = await user({ kyc: 'not_started' });
    jobResults[jobId] = EXACT;
    assert.equal((await callback(callbackBody(other, jobId, EXACT))).status, 404);
  });

  test('when the result is not ready, the poll job settles it later (also covers lost callbacks)', async () => {
    const { u, jobId } = await pending();
    const r = await callback(callbackBody(u, jobId, EXACT));
    assert.equal(r.status, 202);
    assert.equal((await kycState(u)).kyc_status, 'pending');
    jobResults[jobId] = EXACT;
    assert.equal(((await resolvePendingKyc()) as any).checked, 0, 'too early to poll');
    await advance(1);
    const p: any = await resolvePendingKyc();
    assert.ok(p.decided >= 1);
    assert.equal((await kycState(u)).kyc_status, 'verified');
  });
});

describe('SCRUM-14 simulator unchanged', () => {
  test('without SMILE_* the simulated partner and its webhook still work', async () => {
    const u = await user({ kyc: 'not_started' });
    const r = await ok(u, 'POST', '/api/kyc/submit', { idDocument: 'x'.repeat(20), selfie: 'y'.repeat(20) });
    assert.equal(r.status, 'pending');
    assert.equal((await latestCheck(u)).provider, 'simulator');
    assert.deepEqual(await resolvePendingKyc(), { skipped: 'simulator' });
  });
});
