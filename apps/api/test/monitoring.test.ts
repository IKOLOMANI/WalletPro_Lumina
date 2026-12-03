import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { activeGroup, advance, contribute, ok, one, pool, q, setup, simulateCustomer, teardown } from './helpers.js';
import { tx } from '../src/db.js';

/**
 * SCRUM-9 / BL-005: the alerts in infra/alerts.yml fire on payment callback failures, stuck
 * payouts and ledger imbalance. infra/alerts.test.yml (promtool, run in CI) proves the rules
 * fire on the series below; this file proves the API reports those series when the real
 * failure happens, and that every series the rules and dashboard use still exists.
 */
let app: Awaited<ReturnType<typeof setup>>;
before(async () => { app = await setup(); });
after(async () => { await teardown(); await pool.end(); });

const infra = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../infra');

async function metrics(): Promise<Record<string, number>> {
  const r = await app.inject({ method: 'GET', url: '/metrics' });
  assert.equal(r.statusCode, 200);
  const out: Record<string, number> = {};
  for (const line of r.body.split('\n')) {
    const m = line.match(/^(walletpro_[a-z_]+) (-?\d+(?:\.\d+)?)$/);
    if (m) out[m[1]] = Number(m[2]);
  }
  return out;
}

describe('SCRUM-9 alert signals', () => {
  test('every walletpro_* series used by the alert rules and dashboard is exposed by /metrics', async () => {
    const exposed = Object.keys(await metrics());
    for (const file of ['alerts.yml', 'grafana/dashboards/walletpro.json']) {
      const used = new Set(readFileSync(path.join(infra, file), 'utf8').match(/(?<![/\w])walletpro_[a-z_]+/g) ?? []);
      assert.ok(used.size > 0, `${file} uses no metrics`);
      for (const name of used) assert.ok(exposed.includes(name), `${file} uses ${name}, which /metrics does not expose`);
    }
  });

  test('a healthy system reports nothing that would fire', async () => {
    const g = await activeGroup(0);
    await contribute(g.chair, g.id, 1000);
    const m = await metrics();
    assert.equal(m.walletpro_ledger_sum_cents, 0);
    assert.equal(m.walletpro_ledger_balance_mismatch_accounts, 0);
    assert.equal(m.walletpro_stk_pending_stuck, 0);
    assert.equal(m.walletpro_payouts_stuck, 0);
    assert.equal(m.walletpro_stk_callbacks_failed_total, 0);
    assert.equal(m.walletpro_stk_callbacks_succeeded_total, 1);
  });

  test('failed STK callbacks raise the failure count used by WalletProStkCallbackFailures', async () => {
    const g = await activeGroup(0);
    const before = await metrics();
    for (let i = 0; i < 5; i++) {
      const r = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 100 });
      await simulateCustomer(r.checkout.checkout_request_id, i % 2 ? 'insufficient' : 'cancelled');
    }
    const m = await metrics();
    // The rule fires on >= 5 failures in 15 minutes that are > 25% of all results.
    assert.equal(m.walletpro_stk_callbacks_failed_total - before.walletpro_stk_callbacks_failed_total, 5);
    assert.equal(m.walletpro_stk_callbacks_succeeded_total, before.walletpro_stk_callbacks_succeeded_total);
  });

  test('missing STK callbacks and stuck payouts are reported after their time limits', async () => {
    const g = await activeGroup(1);
    await contribute(g.chair, g.id, 2000);
    // An STK push that never gets a callback.
    await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions`, { amount: 100 });
    // A payout the partner never answers (tests disable the simulated answer).
    const { id } = await ok(g.chair, 'POST', `/api/groups/${g.id}/outflows`, { kind: 'payout_mpesa', amount: 500, reason: 'Stuck', recipientPhone: '0711000555' });
    for (const o of g.officials) await ok(o, 'POST', `/api/outflows/${id}/decide`, { decision: 'approve' });
    assert.equal((await one(pool, `select status from payouts where request_id = $1`, [id])).status, 'processing');

    let m = await metrics();
    assert.equal(m.walletpro_stk_pending_stuck, 0, 'not stuck before 10 minutes');
    assert.equal(m.walletpro_payouts_stuck, 0, 'not stuck before 30 minutes');

    await advance(0.6); // 36 minutes
    m = await metrics();
    assert.ok(m.walletpro_stk_pending_stuck >= 1, 'WalletProStkCallbacksMissing signal');
    assert.ok(m.walletpro_payouts_stuck >= 1, 'WalletProPayoutsStuck signal');
  });

  test('a cached balance that drifts from its entries is reported (WalletProBalanceCacheMismatch)', async () => {
    const g = await activeGroup(0);
    await contribute(g.chair, g.id, 1000);
    const wallet = (await one(pool, `select wallet_account_id from groups where id = $1`, [g.id])).wallet_account_id;
    // Fault injection: simulate a bug that wrote accounts.balance outside post().
    await q(pool, `update accounts set balance = balance + 1 where id = $1`, [wallet]);
    try {
      assert.equal((await metrics()).walletpro_ledger_balance_mismatch_accounts, 1);
    } finally {
      await q(pool, `update accounts set balance = balance - 1 where id = $1`, [wallet]);
    }
    assert.equal((await metrics()).walletpro_ledger_balance_mismatch_accounts, 0);
  });

  // Runs last: the injected entry cannot be removed (the ledger is append-only).
  test('an unbalanced ledger is reported (WalletProLedgerImbalance)', async () => {
    const g = await activeGroup(0);
    await contribute(g.chair, g.id, 1000);
    const wallet = (await one(pool, `select wallet_account_id from groups where id = $1`, [g.id])).wallet_account_id;
    // Fault injection: the database rejects an unbalanced transaction, so switch its triggers
    // off for this one session to simulate the worst case (someone bypassing the rules).
    await tx(null, async (c) => {
      await q(c, `set local session_replication_role = replica`);
      const t = await one(c, `insert into ledger_transactions (kind, idempotency_key, description) values ('adjustment','fault-injection','test') returning id`);
      await q(c, `insert into ledger_entries (transaction_id, account_id, amount) values ($1,$2,150)`, [t.id, wallet]);
    });
    const m = await metrics();
    assert.equal(m.walletpro_ledger_sum_cents, 150);
    assert.equal(m.walletpro_ledger_balance_mismatch_accounts, 1, 'the cache trigger was off too, so the wallet is also out of step');
  });
});
