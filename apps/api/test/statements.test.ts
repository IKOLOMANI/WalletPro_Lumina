import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeGroup, advance, call, ok, one, pool, q, setup, teardown, user } from './helpers.js';
import { setDarajaFetch } from '../src/daraja.js';
import { CALLBACK_KEY, resolveStuckStk, stkCallbackBody } from '../src/mpesa.js';
import { classify, parseCsv, parseMpesaStatement } from '../src/statements.js';
import { reconcile } from '../src/modules/ops.js';
import type { FastifyInstance } from 'fastify';

let app: FastifyInstance;
before(async () => { app = await setup(); });
after(async () => { setDarajaFetch(null); await teardown(); await pool.end(); });

const ENV = {
  MPESA_CONSUMER_KEY: 'ck', MPESA_CONSUMER_SECRET: 'cs', MPESA_SHORTCODE: '174379', MPESA_PASSKEY: 'pk', PUBLIC_BASE_URL: 'https://walletpro.example',
  MPESA_B2C_SHORTCODE: '600999', MPESA_B2C_INITIATOR_NAME: 'testapi', MPESA_B2C_SECURITY_CREDENTIAL: 'cred',
};

/** Mocked Daraja (same documented shapes as daraja.test.ts); status queries report success. */
function daraja() {
  Object.assign(process.env, ENV);
  let n = 0;
  setDarajaFetch(async (input, init) => {
    const path = new URL(String(input)).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const r =
      path === '/oauth/v1/generate' ? { access_token: 'tok', expires_in: '3599' }
      : path === '/mpesa/stkpush/v1/processrequest' ? { MerchantRequestID: `m-${++n}`, CheckoutRequestID: `ws_CO_ST_${Date.now()}_${n}`, ResponseCode: '0' }
      : path === '/mpesa/stkpushquery/v1/query' ? { ResponseCode: '0', ResultCode: '0', ResultDesc: 'The service request is processed successfully.' }
      : path === '/mpesa/b2c/v3/paymentrequest' ? { ConversationID: `AG_${body.OriginatorConversationID}`, OriginatorConversationID: body.OriginatorConversationID, ResponseCode: '0' }
      : {};
    return new Response(JSON.stringify(r), { status: 200, headers: { 'content-type': 'application/json' } });
  });
}

const nairobi = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);

describe('SCRUM-51 statement parsing', () => {
  test('reads the org-portal CSV: preamble, quoted amounts, BOM and CRLF', () => {
    const csv = '﻿Account Holder:,WALLETPRO LTD\r\nShort Code:,174379\r\n\r\n' +
      'Receipt No.,Completion Time,Initiation Time,Details,Transaction Status,Paid In,Withdrawn,Balance,Balance Confirmed,Reason Type,Other Party Info,Linked Transaction ID,A/C No.\r\n' +
      'TLK1A2B3C4,2026-12-02 14:03:11,2026-12-02 14:03:05,"Pay Bill Online from 254712345678 - JANE, DOE",Completed,"1,500.00",,"10,000.00",true,Pay Bill Online,"254712345678 - JANE DOE",,WalletPro\r\n' +
      'TLB9Z8Y7X6,02-12-2026 15:00:00,,Business Payment to 254711000555,Completed,,-800.00,9200.00,true,Business Payment to Customer via API,254711000555 - JOHN,,\r\n' +
      'TLC0000001,2026-12-02 15:00:00,,Business Payment Charge,Completed,,-15.00,9185.00,true,Business Payment Charge,,,\r\n';
    assert.equal(parseCsv('a,"b,""c"""\nd,e')[0][1], 'b,"c"');
    const rows = parseMpesaStatement(csv);
    assert.equal(rows.length, 3);
    assert.equal(rows[0].receipt, 'TLK1A2B3C4');
    assert.equal(rows[0].paidIn, 150000);
    assert.equal(rows[0].completedAt?.toISOString(), '2026-12-02T11:03:11.000Z');
    assert.equal(rows[1].withdrawn, 80000);
    assert.equal(rows[1].completedAt?.toISOString(), '2026-12-02T12:00:00.000Z');
    assert.deepEqual(rows.map(classify), ['c2b', 'b2c', 'fee']);
  });

  test('anything that is not a statement is refused', () => {
    assert.throws(() => parseMpesaStatement('name,amount\nx,1'), /Receipt No/);
  });
});

describe('SCRUM-51 importing a real M-Pesa statement for reconciliation', () => {
  test('matches STK payments, status-query payments and B2C payouts to the ledger, once', async () => {
    daraja();
    const g = await activeGroup(0);
    // A: paid, callback with receipt.
    const a = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 5000 });
    const stkA = await one(pool, `select * from mpesa_stk_requests where checkout_request_id = $1`, [a.checkout.checkout_request_id]);
    await app.inject({ method: 'POST', url: `/api/mpesa/stk/callback?key=${CALLBACK_KEY()}`, payload: stkCallbackBody(stkA.checkout_request_id, true, stkA.amount, stkA.phone, 'TLKAAAA001', undefined, stkA.merchant_request_id) });
    // B: callback lost; settled by the status query (no receipt yet).
    const b = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 700 });
    await advance(1);
    await resolveStuckStk();
    const stkB = await one(pool, `select * from mpesa_stk_requests where checkout_request_id = $1`, [b.checkout.checkout_request_id]);
    assert.equal(stkB.status, 'succeeded');
    assert.equal(stkB.receipt, null);
    // C: B2C payout settled by its result callback.
    const { id } = await ok(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 1200, reason: 'Welfare', recipientPhone: '0711000555' });
    for (const o of g.officials) await ok(o, 'POST', `/api/outflows/${id}/decide`, { decision: 'approve' });
    let payout: any;
    for (let i = 0; i < 100 && payout?.send_state !== 'sent'; i++) {
      await new Promise((r) => setTimeout(r, 20));
      payout = await one(pool, `select * from payouts where request_id = $1`, [id]);
    }
    await app.inject({ method: 'POST', url: `/api/mpesa/b2c/result?key=${CALLBACK_KEY()}`, payload: { Result: { ResultType: 0, ResultCode: 0, ResultDesc: 'ok', OriginatorConversationID: payout.partner_ref, ConversationID: payout.conversation_id, TransactionID: 'TLBCCCC003', ResultParameters: { ResultParameter: [{ Key: 'TransactionAmount', Value: 1200 }] } } } });

    const phone = g.chair.phone.slice(1);
    const header = 'Receipt No.,Completion Time,Initiation Time,Details,Transaction Status,Paid In,Withdrawn,Balance,Balance Confirmed,Reason Type,Other Party Info,Linked Transaction ID,A/C No.';
    const t = (d: Date, mins: number) => nairobi(new Date(new Date(d).getTime() + mins * 60_000));
    const csv = [
      'Account Holder:,WALLETPRO LTD', '', header,
      `TLKAAAA001,${t(stkA.created_at, 1)},,Pay Bill Online,Completed,"5,000.00",,,true,Pay Bill Online,${phone} - CHAIR,,WalletPro`,
      `TLKBBBB002,${t(stkB.created_at, 1)},,Pay Bill Online,Completed,700.00,,,true,Pay Bill Online,${phone.slice(0, 4)}*****${phone.slice(-3)} - CHAIR,,WalletPro`,
      `TLBCCCC003,${t(payout.created_at, 1)},,Business Payment,Completed,,-1200.00,,true,Business Payment to Customer via API,254711000555 - PAYEE,,`,
      `TLFEE00004,${t(payout.created_at, 1)},,Business Payment Charge,Completed,,-15.00,,true,Business Payment Charge,,,`,
      `TLKFAIL005,${t(stkA.created_at, 2)},,Pay Bill Online,Failed,300.00,,,true,Pay Bill Online,${phone} - CHAIR,,WalletPro`,
      `TLKXXXX006,${t(stkA.created_at, 3)},,Pay Bill Online,Completed,999.00,,,true,Pay Bill Online,254700000001 - STRANGER,,WalletPro`,
    ].join('\n');

    const opsUser = await user({ roles: ['ops'] });
    assert.equal((await call(g.chair, 'POST', '/api/ops/statements/mpesa', { csv })).status, 403);
    const r = await ok(opsUser, 'POST', '/api/ops/statements/mpesa', { csv, fileName: 'ORG_174379_Statement.csv' });
    assert.deepEqual({ ...r, importId: undefined }, { importId: undefined, rows: 6, inserted: 4, duplicates: 0, matchedToLedger: 3, unmatched: 1, skipped: 2, fees: 1500 });

    const line = (mpesa: string) => one(pool, `select channel, receipt, amount, source from partner_statement_lines where mpesa_receipt = $1`, [mpesa]);
    assert.deepEqual(await line('TLKAAAA001'), { channel: 'mpesa_c2b', receipt: 'TLKAAAA001', amount: 500000, source: 'mpesa_statement' });
    assert.deepEqual(await line('TLKBBBB002'), { channel: 'mpesa_c2b', receipt: stkB.checkout_request_id, amount: 70000, source: 'mpesa_statement' });
    assert.deepEqual(await line('TLBCCCC003'), { channel: 'mpesa_b2c', receipt: payout.partner_ref, amount: -120000, source: 'mpesa_statement' });
    assert.equal((await one(pool, `select receipt from mpesa_stk_requests where id = $1`, [stkB.id])).receipt, 'TLKBBBB002', 'receipt filled in');

    await advance(1);
    await reconcile();
    const ex = await q(pool, `select kind, receipt from recon_exceptions where status = 'open' order by receipt`);
    const refs = [stkA.receipt ?? 'TLKAAAA001', stkB.checkout_request_id, payout.partner_ref];
    assert.ok(ex.every((e) => !refs.includes(e.receipt)), `matched lines raised no exception: ${JSON.stringify(ex)}`);
    assert.ok(ex.some((e) => e.kind === 'missing_in_ledger' && e.receipt === 'TLKXXXX006'), 'the stranger\'s payment is flagged');
    assert.match((await one(pool, `select note from partner_statement_lines where mpesa_receipt = 'TLKXXXX006'`)).note, /unmatched: no ledger entry or matching M-Pesa request/);

    const again = await ok(opsUser, 'POST', '/api/ops/statements/mpesa', { csv });
    assert.equal(again.inserted, 0);
    assert.equal(again.duplicates, 4);
    const list = await ok(opsUser, 'GET', '/api/ops/statements');
    assert.equal(list.items.length, 2);
    assert.equal(list.items[1].file_name, 'ORG_174379_Statement.csv');

    for (const k of Object.keys(ENV)) delete process.env[k];
  });

  test('two status-query payments that look alike are left for ops, with the reason on the line', async () => {
    daraja();
    const g = await activeGroup(0);
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) ids.push((await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 300 })).checkout.checkout_request_id);
    await advance(1);
    await resolveStuckStk();
    const created = (await one(pool, `select created_at from mpesa_stk_requests where checkout_request_id = $1`, [ids[0]])).created_at;
    const phone = g.chair.phone.slice(1);
    const csv = [
      'Receipt No.,Completion Time,Initiation Time,Details,Transaction Status,Paid In,Withdrawn,Balance,Balance Confirmed,Reason Type,Other Party Info,Linked Transaction ID,A/C No.',
      `TLKTWIN001,${nairobi(new Date(new Date(created).getTime() + 60_000))},,Pay Bill Online,Completed,300.00,,,true,Pay Bill Online,${phone} - CHAIR,,WalletPro`,
    ].join('\n');
    const r = await ok(await user({ roles: ['ops'] }), 'POST', '/api/ops/statements/mpesa', { csv });
    assert.equal(r.unmatched, 1);
    assert.match((await one(pool, `select note from partner_statement_lines where mpesa_receipt = 'TLKTWIN001'`)).note, /2 status-query payments match/);
    assert.equal((await q(pool, `select 1 from mpesa_stk_requests where checkout_request_id = any($1) and receipt is not null`, [ids])).length, 0, 'no receipt guessed');
    for (const k of Object.keys(ENV)) delete process.env[k];
  });

  test('a file that is not a statement gets a clear error', async () => {
    const opsUser = await user({ roles: ['ops'] });
    const r = await call(opsUser, 'POST', '/api/ops/statements/mpesa', { csv: 'this,is,not\na,statement,at all' });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'BAD_STATEMENT');
  });
});
