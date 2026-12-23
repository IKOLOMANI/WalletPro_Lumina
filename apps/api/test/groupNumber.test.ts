import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeGroup, call, ok, one, pool, q, setup, teardown, user, walletBalance, type TestUser } from './helpers.js';
import { BANK_CALLBACK_KEY } from '../src/bank.js';
import { groupCheckDigit, normaliseGroupAccountNumber } from '../src/groupNumber.js';
import type { FastifyInstance } from 'fastify';

/** SCRUM-105 unique account number for every group. Test users' passcode is 2580. */
let app: FastifyInstance;
before(async () => { app = await setup(); });
after(async () => { await teardown(); await pool.end(); });

const FORMAT = /^GRP-\d{6}-\d$/;
const numberOf = async (groupId: string) => (await one(pool, `select account_number from groups where id = $1`, [groupId])).account_number as string;
const ledgerSum = async () => Number((await one(pool, `select coalesce(sum(amount),0)::bigint as s from ledger_entries`)).s);
const newGroup = async (chair: TestUser, name = 'Number Test') => (await ok(chair, 'POST', '/api/groups', { name, purpose: 'Testing', contributionAmount: 1000, contributionFrequency: 'monthly' })).id as string;
/** The same number with its check digit changed. */
const mistype = (n: string) => n.slice(0, -1) + ((Number(n.at(-1)) + 1) % 10);

describe('format and check digit', () => {
  test('AT2: GRP-<6 digits>-<check digit>; the app and the database use the same Luhn rule', async () => {
    for (const digits of ['482913', '100000', '999999', '123456', '000001']) {
      const db = (await one(pool, `select luhn_digit($1) as d`, [digits])).d;
      assert.equal(groupCheckDigit(digits), db, digits);
      assert.equal(normaliseGroupAccountNumber(`GRP-${digits}-${db}`), `GRP-${digits}-${db}`);
    }
    assert.equal(groupCheckDigit('482913'), 1);
    for (const typed of ['GRP-482913-1', 'grp 482913 1', ' grp-482913-1 ', '4829131', 'GRP4829131']) assert.equal(normaliseGroupAccountNumber(typed), 'GRP-482913-1', typed);
    for (const bad of ['GRP-482913-7', 'GRP-48291-1', 'GRP-4829131-1', 'ABC-482913-1', '', '482913']) assert.equal(normaliseGroupAccountNumber(bad), null, bad);
    // Swapping two neighbouring digits is also caught.
    assert.equal(normaliseGroupAccountNumber('GRP-482193-1'), null);
  });
});

describe('assignment', () => {
  test('AT1: a group gets its number when created (as Forming) and members see it; it never changes', async () => {
    const chair = await user();
    const id = await newGroup(chair);
    const n = await numberOf(id);
    assert.match(n, FORMAT);
    assert.equal(normaliseGroupAccountNumber(n), n, 'its check digit is right');
    const view = await ok(chair, 'GET', `/api/groups/${id}`);
    assert.notEqual(view.group.status, 'active', 'the number comes with the group, not with activation');
    assert.equal(view.group.account_number, n);
    assert.equal((await ok(chair, 'GET', '/api/groups')).groups.find((g: any) => g.id === id).account_number, n);
    // It can't be changed, even directly in the database, and the group can't be deleted (so it can't be reissued).
    await assert.rejects(q(pool, `update groups set account_number = 'GRP-111111-8' where id = $1`, [id]), /can never change/);
    await assert.rejects(q(pool, `delete from groups where id = $1`, [id]), /never reused/);
    await q(pool, `update groups set name = 'Renamed' where id = $1`, [id]);
    assert.equal(await numberOf(id), n);
  });

  test('AT1: no two groups share a number, including when many are created at the same time; the database enforces it', async () => {
    const chairs = await Promise.all(Array.from({ length: 8 }, () => user()));
    const ids = await Promise.all(chairs.map((c, i) => newGroup(c, `Parallel ${i}`)));
    const numbers = await Promise.all(ids.map(numberOf));
    assert.equal(new Set(numbers).size, 8);
    numbers.forEach((n) => assert.match(n, FORMAT));
    // The constraint is in the database, not just in the code.
    await assert.rejects(
      q(pool, `insert into groups (name, purpose, contribution_amount, contribution_frequency, created_by, account_number) select 'Dup','x',1000,'monthly',created_by,account_number from groups where id = '${ids[0]}'`),
      /groups_account_number_key|duplicate key/,
    );
    const all = await one(pool, `select count(*)::int as n, count(distinct account_number)::int as d from groups`);
    assert.equal(all.n, all.d);
  });

  test('numbers are random, not a counter', async () => {
    const chairs = await Promise.all(Array.from({ length: 5 }, () => user()));
    const numbers = await Promise.all((await Promise.all(chairs.map((c, i) => newGroup(c, `Random ${i}`)))).map(numberOf));
    const digits = numbers.map((n) => Number(n.slice(4, 10))).sort((a, b) => a - b);
    const consecutive = digits.every((d, i) => i === 0 || d - digits[i - 1]! === 1);
    assert.equal(consecutive, false);
  });

  test('AT3: existing groups are backfilled; re-running the backfill changes nothing', async () => {
    const before = await q(pool, `select id, account_number from groups order by id`);
    assert.ok(before.length > 0);
    assert.ok(before.every((g) => FORMAT.test(g.account_number)), 'every group has a number');
    const changed = await q(pool, `update groups set account_number = next_group_account_number() where account_number is null returning id`);
    assert.equal(changed.length, 0);
    assert.deepEqual(await q(pool, `select id, account_number from groups order by id`), before);
    const col = await one(pool, `select is_nullable from information_schema.columns where table_name = 'groups' and column_name = 'account_number'`);
    assert.equal(col.is_nullable, 'NO');
    assert.equal(Number((await one(pool, `select count(*)::int as n from schema_migrations where version like 'V022%'`)).n), 1, 'applied once');
  });
});

describe('members only', () => {
  test('AT4: members see the number; everyone else gets a 404 and it appears nowhere public', async () => {
    const g = await activeGroup(1);
    const outsider = await user();
    const n = await numberOf(g.id);
    assert.equal((await ok(g.members[0], 'GET', `/api/groups/${g.id}`)).group.account_number, n);
    assert.equal((await call(outsider, 'GET', `/api/groups/${g.id}`)).status, 404);
    assert.equal((await call(outsider, 'GET', `/api/groups/${g.id}/payin`)).status, 404);
    assert.ok(!JSON.stringify((await ok(outsider, 'GET', '/api/groups')).groups).includes(n), "not in a stranger's group list");
    assert.equal((await call(null, 'GET', `/api/groups/${g.id}`)).status, 401);
    // An invitation preview shows the group's name, not its number.
    const invitee = await user();
    const inv = await ok(g.chair, 'POST', `/api/groups/${g.id}/invitations`, { phone: invitee.phone });
    const list = await ok(invitee, 'GET', '/api/groups');
    assert.ok(!JSON.stringify(list).includes(n), 'invitations do not carry the number');
    void inv;
  });
});

describe('usable as a payment reference', () => {
  test('lookup: one of my groups by number (any common way of typing it); typos, strangers and unknown numbers get clear errors', async () => {
    const g = await activeGroup(1);
    const m = g.members[0];
    const n = await numberOf(g.id);
    const found = await ok(m, 'GET', `/api/groups/lookup?accountNumber=${encodeURIComponent(n.toLowerCase().replace(/-/g, ' '))}`);
    assert.deepEqual([found.group.id, found.group.name, found.group.accountNumber], [g.id, 'Test Chama', n]);
    const typo = await call(m, 'GET', `/api/groups/lookup?accountNumber=${mistype(n)}`);
    assert.deepEqual([typo.status, typo.body.error.code], [400, 'INVALID_GROUP_NUMBER']);
    assert.match(typo.body.error.message, /isn't right.*GRP-482913-1/);
    const stranger = await call(await user(), 'GET', `/api/groups/lookup?accountNumber=${n}`);
    assert.deepEqual([stranger.status, stranger.body.error.code], [404, 'GROUP_NOT_FOUND']);
    // A well-formed number nobody has looks exactly like a group you are not in.
    let unknown = 'GRP-100000-' + groupCheckDigit('100000');
    if (unknown === n) unknown = 'GRP-100001-' + groupCheckDigit('100001');
    const none = await call(m, 'GET', `/api/groups/lookup?accountNumber=${unknown}`);
    assert.deepEqual([none.status, none.body.error.code, none.body.error.message], [404, 'GROUP_NOT_FOUND', stranger.body.error.message]);
    assert.equal((await call(m, 'GET', '/api/groups/lookup?accountNumber=')).status, 400);
  });

  test('AT5/AT6: Send to group by number pays the same group through post(); mistyped or foreign numbers move nothing', async () => {
    const g = await activeGroup(1);
    const m = g.members[0];
    await ok(m, 'POST', '/api/demo/bank/credit', { amount: 2000 });
    const n = await numberOf(g.id);
    const before = Number(await walletBalance(g.id));
    const r = await ok(m, 'POST', '/api/transfers', { toGroupAccountNumber: n, amount: 500, passcode: '2580', idempotencyKey: 'by-number-1' });
    assert.equal(r.transfer.to.accountNumber, n);
    assert.equal(r.transfer.to.id, g.id);
    assert.equal(Number(await walletBalance(g.id)), before + 50_000);
    assert.equal((await ok(m, 'POST', '/api/transfers', { toGroupAccountNumber: n, amount: 500, passcode: '2580', idempotencyKey: 'by-number-1' })).duplicate, true, 'a double tap pays once');
    assert.equal(Number(await walletBalance(g.id)), before + 50_000);
    const txns = await one(pool, `select count(*)::int as n from ledger_transactions where idempotency_key like 'transfer:%by-number-1'`);
    assert.equal(txns.n, 1);

    const wallet = async () => (await ok(m, 'GET', '/api/wallet')).wallet.balance;
    const bal = await wallet();
    const typo = await call(m, 'POST', '/api/transfers', { toGroupAccountNumber: mistype(n), amount: 100, passcode: '1111', idempotencyKey: 'typo-1-key' });
    assert.deepEqual([typo.status, typo.body.error.code], [400, 'INVALID_GROUP_NUMBER'], 'refused before the passcode');
    const foreign = await call(await funded(), 'POST', '/api/transfers', { toGroupAccountNumber: n, amount: 100, passcode: '2580', idempotencyKey: 'foreign-key-1' });
    assert.deepEqual([foreign.status, foreign.body.error.code], [404, 'GROUP_NOT_FOUND']);
    assert.equal(await wallet(), bal);
    assert.equal((await one(pool, `select pin_failed_attempts from users where id = $1`, [m.id])).pin_failed_attempts, 0, 'no passcode try was used');
    assert.equal((await call(m, 'POST', '/api/transfers', { toGroupAccountNumber: n, toGroupId: g.id, amount: 100, passcode: '2580', idempotencyKey: 'both-given-1' })).status, 400, 'one target only');
    assert.equal(await ledgerSum(), 0);
  });

  async function funded() {
    const u = await user();
    await ok(u, 'POST', '/api/demo/bank/credit', { amount: 1000 });
    return u;
  }

  test('bank pay-in with a configured bank: the response carries the bank\'s account number, and the group number only as the reference', async () => {
    const keys = ['BANK_PAYIN_BANK_NAME', 'BANK_PAYIN_ACCOUNT_NAME', 'BANK_PAYIN_ACCOUNT_NUMBER', 'BANK_PAYIN_BRANCH', 'BANK_PAYIN_SWIFT'];
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    process.env.BANK_PAYIN_BANK_NAME = 'Example Bank';
    process.env.BANK_PAYIN_ACCOUNT_NAME = 'Example Client Funds';
    process.env.BANK_PAYIN_ACCOUNT_NUMBER = '1234567890';
    try {
      const g = await activeGroup(1);
      const n = await numberOf(g.id);
      const d = await ok(g.members[0], 'GET', `/api/groups/${g.id}/payin`);
      assert.deepEqual([d.bankName, d.accountName, d.accountNumber], ['Example Bank', 'Example Client Funds', '1234567890'], 'the bank account, untouched');
      assert.deepEqual([d.reference, d.groupAccountNumber], [n, n]);
      assert.ok(!JSON.stringify(Object.entries(d).filter(([k]) => k !== 'reference' && k !== 'groupAccountNumber')).includes(n), 'the group number appears only as the reference and groupAccountNumber');
      // The wallet pay-in is unchanged.
      const w = await ok(g.members[0], 'GET', '/api/wallet/deposits/bank');
      assert.equal(w.accountNumber, '1234567890');
      assert.match(w.reference, /^70\d{8}$/);
    } finally {
      for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    }
  });

  test('bank pay-in: members get the bank details with the group number as the reference; a transfer with that reference credits the group once', async () => {
    const g = await activeGroup(1);
    const n = await numberOf(g.id);
    const d = await ok(g.members[0], 'GET', `/api/groups/${g.id}/payin`);
    assert.deepEqual([d.reference, d.groupAccountNumber, d.groupName], [n, n, 'Test Chama']);
    // `accountNumber` is the BANK's account (demo: obviously fake), never the group's number.
    assert.equal(d.accountNumber, 'DEMO-000-000');
    assert.notEqual(d.accountNumber, n);
    assert.equal(d.bankName, 'Demo Bank (not real)');
    assert.ok(d.bankName && d.note);
    assert.match(d.note, /group account number as the reference/);
    assert.ok(!/wallet/i.test(d.note), 'the group note never mentions a wallet number');
    assert.match((await ok(g.members[0], 'GET', '/api/wallet/deposits/bank')).note, /wallet number as the reference/, 'wallets keep their own wording');
    const before = Number(await walletBalance(g.id));
    const post = (ref: string, txn: string) => app.inject({ method: 'POST', url: `/api/bank/credits/callback?key=${BANK_CALLBACK_KEY()}`, payload: { transactionRef: txn, reference: ref, amount: 250, payerName: 'Hall Hire Co' } });
    const first = await post(n.toLowerCase().replace(/-/g, ' '), 'FT-GRP-0001');
    assert.deepEqual([first.json().status, first.json().duplicate], ['credited', false]);
    assert.equal(Number(await walletBalance(g.id)), before + 25_000);
    const again = await post(n, 'FT-GRP-0001');
    assert.equal(again.json().duplicate, true);
    assert.equal(Number(await walletBalance(g.id)), before + 25_000);
    const line = await one(pool, `select description, kind from ledger_transactions where external_ref = 'FT-GRP-0001'`);
    assert.deepEqual([line.kind, line.description], ['contribution', 'Bank transfer to Test Chama from Hall Hire Co']);
    // A mistyped group number is kept as unmatched for operations; nothing is credited.
    const bad = await post(mistype(n), 'FT-GRP-0002');
    assert.equal(bad.json().status, 'unmatched');
    assert.equal(Number(await walletBalance(g.id)), before + 25_000);
    // A group that isn't active yet can't receive money.
    const forming = await newGroup(await user(), 'Not Active');
    const early = await post(await numberOf(forming), 'FT-GRP-0003');
    assert.equal(early.json().status, 'unmatched');
    assert.equal(await ledgerSum(), 0);
  });
});
