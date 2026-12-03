import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { call, one, ok, pool, setup, teardown, user } from './helpers.js';
import { config } from '../src/config.js';
import { seedIfEmpty } from '../src/seed.js';

/**
 * Demo readiness: the seeded demo (72-hour vote, 72-hour welfare payout, Peter in KYC review)
 * is used up by one walkthrough and by time passing, and the demo clock only moves forward.
 * An admin can put the demo back to a freshly seeded state. Demo mode only.
 */
let app: Awaited<ReturnType<typeof setup>>;
before(async () => {
  app = await setup();
  await seedIfEmpty();
});
after(async () => {
  await teardown();
  await pool.end();
});

const personaCookie = async (name: string) => {
  const p = await one(pool, `select id from users where full_name = $1`, [name]);
  const r = await app.inject({ method: 'POST', url: '/api/demo/login', payload: { userId: p.id } });
  assert.equal(r.statusCode, 200);
  return { id: p.id, phone: '', name, cookie: String(r.headers['set-cookie']).split(';')[0] };
};

describe('Demo reset', () => {
  test('only an admin can reset; members get 403 and anonymous callers 401', async () => {
    const brian = await personaCookie('Brian Mwangi');
    assert.equal((await call(brian, 'POST', '/api/demo/reset')).status, 403);
    assert.equal((await call(null, 'POST', '/api/demo/reset')).status, 401);
  });

  test('an admin reset restores the seeded demo and the real-time clock', async () => {
    // Use the demo up: Peter verified, clock 96 days ahead, a stray user.
    await pool.query(`update users set kyc_status = 'verified' where full_name = 'Peter Kariuki'`);
    await pool.query(`update demo_clock set offset_seconds = offset_seconds + 96 * 86400`);
    await user({ name: 'Stray tester' });
    const david = await personaCookie('David Kiprop (Admin)');

    const r = await call(david, 'POST', '/api/demo/reset');
    assert.equal(r.status, 200, JSON.stringify(r.body));

    const clock = await one(pool, `select offset_seconds from demo_clock`);
    assert.equal(Number(clock.offset_seconds), 0);
    assert.equal((await one(pool, `select kyc_status from users where full_name = 'Peter Kariuki'`)).kyc_status, 'in_review');
    assert.equal((await one(pool, `select count(*)::int as n from users where full_name = 'Stray tester'`)).n, 0);
    const vote = await one(pool, `select status, closes_at > app_now() + interval '71 hours' as fresh from proposals where kind = 'loan'`);
    assert.equal(vote.status, 'open');
    assert.ok(vote.fresh, 'loan vote window starts again from now');
    const welfare = await one(pool, `select status from outflow_requests where amount = 800000`);
    assert.equal(welfare.status, 'pending');
    // The ledger is balanced after the reseed.
    assert.equal(Number((await one(pool, `select coalesce(sum(amount),0) as s from ledger_entries`)).s), 0);
    // Old sessions are gone: the presenter signs in again.
    assert.equal((await call(david, 'GET', '/api/me')).status, 401);
    // And the demo still works afterwards.
    const wanjiku = await personaCookie('Wanjiku Kamau');
    await ok(wanjiku, 'GET', '/api/groups');
  });

  test('is not available when DEMO_MODE is off', async () => {
    const david = await personaCookie('David Kiprop (Admin)');
    config.demoMode = false;
    try {
      assert.equal((await call(david, 'POST', '/api/demo/reset')).status, 404);
    } finally {
      config.demoMode = true;
    }
  });
});
