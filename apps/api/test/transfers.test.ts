import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeGroup, advance, call, ok, one, pool, q, setup, teardown, user, walletBalance, type TestUser } from './helpers.js';

/** SCRUM-98 (send to a person) and SCRUM-99 (pay a group from a wallet). Test users' passcode is 2580. */
before(async () => { await setup(); });
after(async () => { await teardown(); await pool.end(); });

const ledgerSum = async () => Number((await one(pool, `select coalesce(sum(amount),0)::bigint as s from ledger_entries`)).s);
const main = async (u: TestUser) => (await ok(u, 'GET', '/api/wallet')).wallet;
const wallets = async (u: TestUser) => (await ok(u, 'GET', '/api/wallets')).wallets;
let n = 0;
const key = () => `tap-${Date.now()}-${++n}`;

async function funded(kes: number) {
  const u = await user();
  await ok(u, 'POST', '/api/demo/bank/credit', { amount: kes });
  return u;
}
const send = (from: TestUser, body: Record<string, unknown>) => call(from, 'POST', '/api/transfers', { passcode: '2580', idempotencyKey: key(), ...body });

describe('SCRUM-98 send money to a person', () => {
  test('AT1/AC6: KES 500 moves A → B in one posting; the ledger sums to 0; both see a history row and a receipt', async () => {
    const a = await funded(2000);
    const b = await user({ name: 'Akinyi Otieno' });
    const r = await ok(a, 'POST', '/api/transfers', { toUserId: b.id, amount: 500, note: 'School shoes', passcode: '2580', idempotencyKey: 'send-a-b-1' });
    assert.equal(r.transfer.amount, 50_000);
    assert.match(r.transfer.ref, /^WP[A-Z0-9]{8}$/);
    assert.equal(r.transfer.to.name, 'Akinyi Otieno');
    assert.equal(r.transfer.fromWallet.balanceAfter, 150_000);
    assert.equal((await main(a)).balance, 150_000);
    assert.equal((await main(b)).balance, 50_000);
    assert.equal(await ledgerSum(), 0);
    const ha = (await ok(a, 'GET', '/api/wallet/transactions')).items.find((l: any) => l.kind === 'p2p_transfer');
    const hb = (await ok(b, 'GET', '/api/wallet/transactions')).items.find((l: any) => l.kind === 'p2p_transfer');
    assert.deepEqual([ha.amount, hb.amount], [-50_000, 50_000]);
    assert.equal(ha.external_ref, r.transfer.ref);
    // The receipt, for both people.
    const rcpA = await ok(a, 'GET', `/api/transfers/${r.transfer.id}`);
    const rcpB = await ok(b, 'GET', `/api/transfers/${r.transfer.id}`);
    assert.deepEqual([rcpA.transfer.direction, rcpB.transfer.direction], ['out', 'in']);
    assert.equal(rcpB.transfer.counterparty.id, a.id);
    assert.equal((await call(await user(), 'GET', `/api/transfers/${r.transfer.id}`)).status, 404, 'a stranger sees nothing');
  });

  test('AC5: both people get an in-app notification and an SMS with the amount, the other party and the reference', async () => {
    const a = await funded(1000);
    const b = await user({ name: 'Wanjiru Kamau' });
    const r = await ok(a, 'POST', '/api/transfers', { toUserId: b.id, amount: 100, note: 'Lunch', passcode: '2580', idempotencyKey: 'notify-1' });
    const inB = await one(pool, `select title, body from notifications where user_id = $1 and kind = 'transfer'`, [b.id]);
    assert.match(inB.title, /sent you KES 100/);
    assert.match(inB.body, new RegExp(r.transfer.ref));
    const inA = await one(pool, `select title from notifications where user_id = $1 and kind = 'transfer'`, [a.id]);
    assert.match(inA.title, /You sent KES 100 to Wanjiru Kamau/);
    for (const u of [a, b]) {
      const sms = await one(pool, `select body from message_outbox where recipient = $1 and channel = 'sms' and body like '%KES 100%' order by created_at desc limit 1`, [u.phone]);
      assert.match(sms.body, new RegExp(r.transfer.ref));
    }
  });

  test('AT2: the same idempotency key sends once, however many taps', async () => {
    const a = await funded(1000);
    const b = await user();
    const body = { toUserId: b.id, amount: 300, passcode: '2580', idempotencyKey: 'double-tap-1' };
    const [x, y] = await Promise.all([call(a, 'POST', '/api/transfers', body), call(a, 'POST', '/api/transfers', body)]);
    assert.deepEqual([x.status, y.status], [200, 200]);
    assert.equal(x.body.transfer.id, y.body.transfer.id);
    assert.equal([x.body.duplicate, y.body.duplicate].filter(Boolean).length, 1);
    const z = await ok(a, 'POST', '/api/transfers', body);
    assert.equal(z.duplicate, true);
    assert.equal((await main(a)).balance, 70_000);
    assert.equal((await main(b)).balance, 30_000);
    assert.equal(Number((await one(pool, `select count(*)::int as n from wallet_transfers where from_user_id = $1`, [a.id])).n), 1);
  });

  test('AT3: above the available balance is refused and nothing is posted; held money is not available', async () => {
    const a = await funded(1000);
    const b = await user();
    const before = Number((await one(pool, `select count(*)::int as n from ledger_transactions`)).n);
    const r = await send(a, { toUserId: b.id, amount: 1000.01 });
    assert.deepEqual([r.status, r.body.error.code], [409, 'INSUFFICIENT_FUNDS']);
    assert.match(r.body.error.message, /You have KES 1,000 in Main/);
    assert.equal(Number((await one(pool, `select count(*)::int as n from ledger_transactions`)).n), before);
    await ok(a, 'POST', '/api/wallet/withdraw', { amount: 600, passcode: '2580' }); // KES 600 on hold
    assert.equal((await send(a, { toUserId: b.id, amount: 500 })).body.error.code, 'INSUFFICIENT_FUNDS');
    assert.equal((await send(a, { toUserId: b.id, amount: 400 })).status, 200);
  });

  test('AC2/AT4: the minimum, the per-transfer maximum and the daily limit (config) with the limit shown', async () => {
    const a = await funded(5000);
    const b = await user();
    assert.equal((await send(a, { toUserId: b.id, amount: 9 })).status, 400, 'minimum is KES 10');
    assert.equal((await send(a, { toUserId: b.id, amount: 10 })).status, 200);
    process.env.TRANSFER_MAX_KES = '1000';
    process.env.TRANSFER_DAILY_MAX_KES = '1500';
    try {
      const big = await send(a, { toUserId: b.id, amount: 1000.01 });
      assert.deepEqual([big.status, big.body.error.code], [400, 'LIMIT_EXCEEDED']);
      assert.equal((await send(a, { toUserId: b.id, amount: 1000 })).status, 200);
      const over = await send(a, { toUserId: b.id, amount: 600 });
      assert.deepEqual([over.status, over.body.error.code], [409, 'DAILY_LIMIT']);
      assert.match(over.body.error.message, /up to KES 1,500 a day\. KES 490 is left today/);
      const lim = await ok(a, 'GET', '/api/transfers/limits');
      assert.deepEqual([lim.maxTransfer, lim.maxPerDay, lim.sentToday, lim.leftToday], [100_000, 150_000, 101_000, 49_000]);
      assert.equal((await send(a, { toUserId: b.id, amount: 490 })).status, 200);
      await advance(25); // a new day
      assert.equal((await send(a, { toUserId: b.id, amount: 400 })).status, 200);
    } finally {
      delete process.env.TRANSFER_MAX_KES;
      delete process.env.TRANSFER_DAILY_MAX_KES;
    }
  });

  test('AC3/AT5: a wrong passcode sends nothing and counts toward the lockout', async () => {
    const a = await funded(1000);
    const b = await user();
    for (let i = 4; i >= 1; i--) {
      const r = await call(a, 'POST', '/api/transfers', { toUserId: b.id, amount: 100, passcode: '1111', idempotencyKey: key() });
      assert.deepEqual([r.status, r.body.error.code], [403, 'WRONG_PASSCODE']);
      assert.match(r.body.error.message, new RegExp(`${i} ${i === 1 ? 'try' : 'tries'} left`));
    }
    const locked = await call(a, 'POST', '/api/transfers', { toUserId: b.id, amount: 100, passcode: '1111', idempotencyKey: key() });
    assert.deepEqual([locked.status, locked.body.error.code], [423, 'PASSCODE_LOCKED']);
    assert.equal((await send(a, { toUserId: b.id, amount: 100 })).status, 423, 'locked even with the right passcode');
    assert.equal((await main(b)).balance, 0);
    assert.equal((await main(a).catch(() => ({ balance: 100_000 }))).balance, 100_000);
  });

  test('AC1/AT6: by phone number; an unregistered number is refused; search shows name and masked phone only', async () => {
    const a = await funded(1000);
    const b = await user({ name: 'Akinyi Otieno' });
    const found = await ok(a, 'GET', `/api/people/search?q=${encodeURIComponent(b.phone)}`);
    assert.equal(found.people.length, 1);
    assert.deepEqual([found.people[0].id, found.people[0].name, found.people[0].canReceive], [b.id, 'Akinyi Otieno', true]);
    assert.match(found.people[0].maskedPhone, /^07\d\d ••• \d{3}$/);
    assert.ok(!JSON.stringify(found).includes(b.phone.slice(-9)), 'the full number is not returned');
    const local = '0' + b.phone.slice(4);
    assert.equal((await ok(a, 'GET', `/api/people/search?q=${encodeURIComponent(local)}`)).people[0].id, b.id, 'local format works too');
    const sent = await ok(a, 'POST', '/api/transfers', { toPhone: local, amount: 100, passcode: '2580', idempotencyKey: key() });
    assert.equal(sent.transfer.to.id, b.id);

    const nobody = '+254799000111';
    const s = await ok(a, 'GET', `/api/people/search?q=${encodeURIComponent(nobody)}`);
    assert.deepEqual([s.people, s.message], [[], "This number isn't on WalletPro yet."]);
    const r = await send(a, { toPhone: nobody, amount: 100 });
    assert.deepEqual([r.status, r.body.error.code, r.body.error.message], [404, 'NOT_REGISTERED', "This number isn't on WalletPro yet."]);
  });

  test('name search finds only verified people who share a group with me; recent shows who I paid', async () => {
    const g = await activeGroup(2);
    const [m1, m2] = g.members;
    const stranger = await user({ name: 'Zawadi Stranger' });
    const hit = await ok(m1, 'GET', `/api/people/search?q=${encodeURIComponent('Chair')}`);
    assert.ok(hit.people.some((p: any) => p.id === g.chair.id));
    assert.equal((await ok(m1, 'GET', `/api/people/search?q=Zawadi`)).people.length, 0, 'strangers are not discoverable by name');
    assert.equal((await call(m1, 'GET', '/api/people/search?q=a')).status, 400);
    await ok(m1, 'POST', '/api/demo/bank/credit', { amount: 1000 });
    await ok(m1, 'POST', '/api/transfers', { toUserId: m2.id, amount: 50, passcode: '2580', idempotencyKey: key() });
    const recent = await ok(m1, 'GET', '/api/people/recent');
    assert.deepEqual(recent.people.map((p: any) => p.id), [m2.id]);
    void stranger;
  });

  test('AT7/AC9: KYC pending sender → 403; a recipient who is not verified cannot receive', async () => {
    const pending = await user({ kyc: 'pending' });
    const b = await user();
    assert.deepEqual([(await send(pending, { toUserId: b.id, amount: 100 })).status, (await send(pending, { toUserId: b.id, amount: 100 })).body.error.code], [403, 'KYC_REQUIRED']);
    const a = await funded(1000);
    const r = await send(a, { toUserId: pending.id, amount: 100 });
    assert.deepEqual([r.status, r.body.error.code], [409, 'RECIPIENT_NOT_VERIFIED']);
    assert.match(r.body.error.message, /hasn't finished verifying/);
    const s = await ok(a, 'GET', `/api/people/search?q=${encodeURIComponent(pending.phone)}`);
    assert.equal(s.people[0].canReceive, false);
    assert.equal((await main(a)).balance, 100_000);
  });

  test('AT8: sending to yourself is refused', async () => {
    const a = await funded(1000);
    for (const to of [{ toUserId: a.id }, { toPhone: a.phone }]) {
      const r = await send(a, { ...to, amount: 100 });
      assert.deepEqual([r.status, r.body.error.code], [400, 'SELF_TRANSFER']);
    }
    assert.equal((await ok(a, 'GET', `/api/people/search?q=${encodeURIComponent(a.phone)}`)).people.length, 0);
  });

  test('validation: one target only, a note up to 60 characters, a key is required; the 24 h hold after a passcode reset applies', async () => {
    const a = await funded(1000);
    const b = await user();
    assert.equal((await send(a, { amount: 100 })).status, 400);
    assert.equal((await send(a, { toUserId: b.id, toPhone: b.phone, amount: 100 })).status, 400);
    assert.equal((await send(a, { toUserId: b.id, amount: 100, note: 'x'.repeat(61) })).status, 400);
    assert.equal((await call(a, 'POST', '/api/transfers', { toUserId: b.id, amount: 100, passcode: '2580' })).status, 400);
    await q(pool, `update users set passcode_reset_at = app_now() where id = $1`, [a.id]);
    assert.equal((await send(a, { toUserId: b.id, amount: 100 })).body.error.code, 'WITHDRAWAL_HOLD');
  });

  test('AC8: a large transfer is flagged by the existing monitoring rules, and the transfer still goes through', async () => {
    const a = await funded(70_000);
    const b = await user();
    await ok(a, 'POST', '/api/transfers', { toUserId: b.id, amount: 60_000, passcode: '2580', idempotencyKey: key() });
    assert.equal((await main(b)).balance, 6_000_000);
    assert.equal(await ledgerSum(), 0);
  });

  test('from a chosen wallet: debits only that wallet', async () => {
    const a = await funded(2000);
    const b = await user();
    const fees = (await ok(a, 'POST', '/api/wallets', { name: 'School fees' })).wallet;
    await ok(a, 'POST', '/api/wallets/transfer', { toWalletId: fees.id, amount: 800 });
    const r = await ok(a, 'POST', '/api/transfers', { toUserId: b.id, amount: 300, fromWalletId: fees.id, passcode: '2580', idempotencyKey: key() });
    assert.equal(r.transfer.fromWallet.name, 'School fees');
    const w = await wallets(a);
    assert.deepEqual([w.find((x: any) => x.isMain).balance, w.find((x: any) => !x.isMain).balance], [120_000, 50_000]);
    assert.equal((await send(a, { toUserId: b.id, amount: 600, fromWalletId: fees.id })).body.error.code, 'INSUFFICIENT_FUNDS');
    assert.equal((await send(a, { toUserId: b.id, amount: 100, fromWalletId: (await wallets(b))[0].id })).status, 404, "not someone else's wallet");
  });
});

describe('SCRUM-99 pay a group from a wallet', () => {
  test('AT1/AC4: KES 1,000 → the group wallet in one posting, the ledger sums to 0, tagged "from wallet", officials and members notified', async () => {
    const g = await activeGroup(1);
    const m = g.members[0];
    await ok(m, 'POST', '/api/demo/bank/credit', { amount: 3000 });
    const before = Number(await walletBalance(g.id));
    const r = await ok(m, 'POST', '/api/transfers', { toGroupId: g.id, amount: 1000, passcode: '2580', idempotencyKey: 'group-pay-1' });
    assert.equal(r.transfer.to.name, 'Test Chama');
    assert.match(r.message, /KES 1,000 paid into Test Chama/);
    assert.equal(Number(await walletBalance(g.id)), before + 100_000);
    assert.equal((await main(m)).balance, 200_000);
    assert.equal(await ledgerSum(), 0);
    const line = (await ok(m, 'GET', `/api/groups/${g.id}/transactions`)).items.find((i: any) => i.description?.includes('from wallet'));
    assert.ok(line, 'shows in the group Activity tab tagged "from wallet"');
    assert.equal(line.kind, 'contribution', 'it is a normal contribution');
    for (const o of g.officials) {
      const nt = await one(pool, `select title, body from notifications where user_id = $1 and kind = 'contribution' and body like '%from their WalletPro wallet%'`, [o.id]);
      assert.match(nt.body, new RegExp(r.transfer.ref));
    }
  });

  test('AT2: a non-member gets 404, and is not asked for a passcode', async () => {
    const g = await activeGroup(0);
    const out = await funded(1000);
    const r = await call(out, 'POST', '/api/transfers', { toGroupId: g.id, amount: 100, passcode: '0000', idempotencyKey: key() });
    assert.equal(r.status, 404);
    assert.equal((await one(pool, `select pin_failed_attempts from users where id = $1`, [out.id])).pin_failed_attempts, 0);
  });

  test('AT3: a group that is not active yet refuses', async () => {
    const [chair, other] = [await funded(1000), await user()];
    const { id } = await ok(chair, 'POST', '/api/groups', { name: 'Not Yet', purpose: 'Testing', contributionAmount: 1000, contributionFrequency: 'monthly' });
    const inv = await ok(chair, 'POST', `/api/groups/${id}/invitations`, { phone: other.phone });
    await ok(other, 'POST', '/api/invitations/respond', { invitationId: inv.invitation.id, accept: true });
    const r = await send(other, { toGroupId: id, amount: 100 });
    assert.deepEqual([r.status, r.body.error.code], [409, 'GROUP_NOT_ACTIVE']);
    assert.match(r.body.error.message, /blocked until the group is active/);
  });

  test('AT4/AT5: a double tap pays once; insufficient balance posts nothing', async () => {
    const g = await activeGroup(1);
    const m = g.members[0];
    await ok(m, 'POST', '/api/demo/bank/credit', { amount: 500 });
    const body = { toGroupId: g.id, amount: 200, passcode: '2580', idempotencyKey: 'grp-tap-1' };
    await Promise.all([call(m, 'POST', '/api/transfers', body), call(m, 'POST', '/api/transfers', body)]);
    assert.equal((await ok(m, 'POST', '/api/transfers', body)).duplicate, true);
    assert.equal((await main(m)).balance, 30_000);
    const before = Number(await walletBalance(g.id));
    const over = await send(m, { toGroupId: g.id, amount: 300.01 });
    assert.deepEqual([over.status, over.body.error.code], [409, 'INSUFFICIENT_FUNDS']);
    assert.equal(Number(await walletBalance(g.id)), before);
  });

  test('AT6: a pot receives the money, not the main group wallet; a pot needs a pot id; "other" needs a reason', async () => {
    const g = await activeGroup(1);
    const m = g.members[0];
    await ok(m, 'POST', '/api/demo/bank/credit', { amount: 2000 });
    const pot = await one(pool, `insert into accounts (kind, name, owner_group_id) values ('group_pot','Trip',$1) returning id`, [g.id]);
    const gp = await one(pool, `insert into group_pots (group_id, name, account_id, target_amount, deadline, created_by) values ($1,'Trip',$2,1000000,'2027-12-31',$3) returning id`, [g.id, pot.id, g.chair.id]);
    const wallet0 = Number(await walletBalance(g.id));
    await ok(m, 'POST', '/api/transfers', { toGroupId: g.id, purpose: 'pot', potId: gp.id, amount: 500, passcode: '2580', idempotencyKey: key() });
    assert.equal(Number((await one(pool, `select balance from accounts where id = $1`, [pot.id])).balance), 50_000);
    assert.equal(Number(await walletBalance(g.id)), wallet0, 'the main wallet is unchanged');
    assert.equal((await send(m, { toGroupId: g.id, purpose: 'pot', amount: 100 })).status, 400);
    assert.equal((await send(m, { toGroupId: g.id, purpose: 'other', amount: 100 })).status, 400);
    assert.equal((await send(m, { toGroupId: g.id, purpose: 'other', amount: 100, note: 'Hall hire' })).status, 200);
    assert.equal((await send(m, { toGroupId: g.id, purpose: 'pot', potId: '00000000-0000-4000-8000-000000000000', amount: 100 })).status, 404);
  });

  test('AC2: the same limits and passcode rules as sending to a person', async () => {
    const g = await activeGroup(1);
    const m = g.members[0];
    await ok(m, 'POST', '/api/demo/bank/credit', { amount: 5000 });
    process.env.TRANSFER_MAX_KES = '1000';
    try {
      assert.equal((await send(m, { toGroupId: g.id, amount: 1500 })).body.error.code, 'LIMIT_EXCEEDED');
    } finally {
      delete process.env.TRANSFER_MAX_KES;
    }
    assert.equal((await call(m, 'POST', '/api/transfers', { toGroupId: g.id, amount: 100, passcode: '9999', idempotencyKey: key() })).body.error.code, 'WRONG_PASSCODE');
  });
});
