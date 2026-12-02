import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { call, ok, one, pool, q, setup, teardown, user } from './helpers.js';
import { post, reverse, systemAccount } from '../src/ledger.js';
import { tx } from '../src/db.js';
import { buildServer } from '../src/server.js';

let app: Awaited<ReturnType<typeof setup>>;
before(async () => { app = await setup(); });
after(async () => { await teardown(); await pool.end(); });

async function acct(kind = 'personal_wallet') {
  return (await one(pool, `insert into accounts (kind, name) values ($1, 'test') returning id`, [kind])).id as string;
}

describe('BL-002 / BL-031 ledger', () => {
  test('balanced posting moves money and balance equals the sum of entries', async () => {
    const a = await acct();
    await tx(null, async (c) => post(c, { kind: 'adjustment', key: 'k1', description: 'in', lines: [{ accountId: await systemAccount(c, 'SUSPENSE'), amount: -5000 }, { accountId: a, amount: 5000 }] }));
    const r = await one(pool, `select balance, (select sum(amount) from ledger_entries where account_id = $1)::bigint as s from accounts where id = $1`, [a]);
    assert.equal(r.balance, 5000);
    assert.equal(r.s, 5000);
  });

  test('every transaction sums to zero (database rejects an unbalanced one)', async () => {
    const a = await acct();
    await assert.rejects(
      tx(null, async (c) => {
        const t = await one(c, `insert into ledger_transactions (kind, idempotency_key, description) values ('adjustment','bad','x') returning id`);
        await q(c, `insert into ledger_entries (transaction_id, account_id, amount) values ($1,$2,100)`, [t.id, a]);
      }),
      /does not balance/,
    );
  });

  test('a wallet cannot go below zero', async () => {
    const a = await acct();
    await assert.rejects(
      tx(null, async (c) => post(c, { kind: 'adjustment', key: 'over', description: 'x', lines: [{ accountId: a, amount: -1 }, { accountId: await systemAccount(c, 'SUSPENSE'), amount: 1 }] })),
      (e: any) => e.code === '23514',
    );
  });

  test('a retry with the same idempotency key returns the original posting', async () => {
    const a = await acct();
    const make = () => tx(null, async (c) => post(c, { kind: 'adjustment', key: 'same', description: 'x', lines: [{ accountId: await systemAccount(c, 'SUSPENSE'), amount: -10 }, { accountId: a, amount: 10 }] }));
    assert.equal(await make(), await make());
    assert.equal((await one(pool, `select balance from accounts where id = $1`, [a])).balance, 10);
  });

  test('BL-033 reversal cancels in full, links to the original, and cannot repeat', async () => {
    const a = await acct();
    const id = await tx(null, async (c) => post(c, { kind: 'adjustment', key: 'rev', description: 'x', lines: [{ accountId: await systemAccount(c, 'SUSPENSE'), amount: -700 }, { accountId: a, amount: 700 }] }));
    const r = await tx(null, (c) => reverse(c, id, 'test', null));
    assert.equal((await one(pool, `select reverses_id from ledger_transactions where id = $1`, [r])).reverses_id, id);
    assert.equal((await one(pool, `select balance from accounts where id = $1`, [a])).balance, 0);
    await assert.rejects(tx(null, (c) => reverse(c, id, 'again', null)), /already been reversed/);
  });

  test('ledger rows and the audit log are append-only', async () => {
    await assert.rejects(q(pool, `update ledger_entries set amount = 1`), /append-only/);
    await assert.rejects(q(pool, `delete from ledger_transactions`), /append-only/);
    await assert.rejects(q(pool, `delete from audit_log`), /append-only/);
  });

  test('BL-004 a money change writes an audit row', async () => {
    const n = await one(pool, `select count(*)::int as n from audit_log where entity_type = 'ledger_transactions'`);
    assert.ok(n.n >= 3);
  });
});

describe('BL-003 access control', () => {
  test('a route without a policy fails at start-up (deny by default)', async () => {
    const s = await buildServer();
    assert.throws(() => s.get('/api/unprotected', async () => ({})), /no access policy/);
    await s.close();
  });

  test('protected routes reject anonymous users and users without the role', async () => {
    assert.equal((await call(null, 'GET', '/api/groups')).status, 401);
    const member = await user();
    assert.equal((await call(member, 'GET', '/api/ops/overview')).status, 403);
    const opsUser = await user({ roles: ['ops'] });
    assert.equal((await call(opsUser, 'GET', '/api/ops/overview')).status, 200);
    assert.equal((await call(opsUser, 'POST', '/api/admin/products', { name: 'X', minBalance: 0, lockDays: 0 })).status, 403);
  });

  test('BL-013 no group creation until KYC is Verified', async () => {
    const u = await user({ kyc: 'pending' });
    const r = await call(u, 'POST', '/api/groups', { name: 'Nope', purpose: 'x x x', contributionAmount: 100, contributionFrequency: 'weekly' });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, 'KYC_REQUIRED');
  });
});

describe('BL-005 metrics', () => {
  test('exposes ledger balance and callback failure metrics', async () => {
    const r = await app.inject({ method: 'GET', url: '/metrics' });
    assert.match(r.body, /walletpro_ledger_sum_cents 0/);
    assert.match(r.body, /walletpro_stk_callbacks_failed_total/);
  });
});

describe('BL-070 personal data', () => {
  test('national ID is stored as a hash and ciphertext, never in plain text', async () => {
    const u = await user();
    const r = await one(pool, `select national_id_hash, national_id_enc from users where id = $1`, [u.id]);
    assert.match(r.national_id_hash, /^[0-9a-f]{64}$/);
    assert.ok(!String(r.national_id_enc).includes('2000'));
    void ok;
  });
});
