import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeGroup, advance, call, contribute, ok, one, pool, q, setup, simulateCustomer, teardown, user, type TestUser } from './helpers.js';
import { daysBetween, periodFor, sendPaymentStatusNotifications, statusOf } from '../src/modules/paymentStatus.js';

/** SCRUM-101 group payment status and reminders. Test users' passcode is 2580. */
before(async () => { await setup(); });
after(async () => { await teardown(); await pool.end(); });

const today = async () => (await one(pool, `select to_char((app_now() at time zone 'Africa/Nairobi')::date, 'YYYY-MM-DD') as d`)).d as string;
/** Move the demo clock so that today (Nairobi) is the given date. */
async function setToDay(target: string) {
  const delta = daysBetween(await today(), target);
  if (delta !== 0) await advance(delta * 24);
  assert.equal(await today(), target);
}
/** A date `day` of the month that is at least 20 days ahead of today, so tests can walk forward through it. */
async function futureMonthDay(day: number) {
  const t = await today();
  const [y, m] = t.split('-').map(Number) as [number, number];
  const nm = m === 12 ? [y + 1, 1] : [y, m + 1];
  return `${nm[0]}-${String(nm[1]).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
const notes = async (userId: string, like: string) => Number((await one(pool, `select count(*)::int as n from notifications where user_id = $1 and kind = 'payment_status' and (title like $2 or body like $2)`, [userId, like])).n);
const status = async (u: TestUser, groupId: string, period?: string) => ok(u, 'GET', `/api/groups/${groupId}/contributions${period ? `?period=${period}` : ''}`);
const payFromWallet = async (u: TestUser, groupId: string, kes: number) => {
  await ok(u, 'POST', '/api/demo/bank/credit', { amount: kes });
  return ok(u, 'POST', '/api/transfers', { toGroupId: groupId, amount: kes, passcode: '2580', idempotencyKey: `ps-${Math.random().toString(36).slice(2, 12)}` });
};

describe('periods and status (pure)', () => {
  test('monthly: calendar month, due day clamped to the month length; weekly: ISO week, due weekday', () => {
    const feb = periodFor('monthly', 31, '2027-02-10');
    assert.deepEqual([feb.key, feb.start, feb.endExclusive, feb.due, feb.label], ['2027-02', '2027-02-01', '2027-03-01', '2027-02-28', 'February 2027']);
    assert.equal(periodFor('monthly', 5, '2026-12-20').due, '2026-12-05');
    assert.equal(periodFor('monthly', null, '2026-12-20').due, '2026-12-05', 'default due day is the 5th');
    assert.equal(periodFor('monthly', 5, '2027-01-03', '2026-12').endExclusive, '2027-01-01', 'a named period');
    const w = periodFor('weekly', 5, '2026-12-16'); // a Wednesday
    assert.deepEqual([w.key, w.start, w.endExclusive, w.due], ['2026-W51', '2026-12-14', '2026-12-21', '2026-12-18']);
    const ny = periodFor('weekly', 1, '2027-01-01'); // Friday in ISO week 53 of 2026
    assert.deepEqual([ny.key, ny.start, ny.due], ['2026-W53', '2026-12-28', '2026-12-28']);
    assert.equal(periodFor('weekly', 1, '2026-12-16', '2026-W51').start, '2026-12-14', 'a named week');
    assert.equal(statusOf(0, 100), 'unpaid');
    assert.equal(statusOf(40, 100), 'partial');
    assert.equal(statusOf(100, 100), 'paid');
    assert.equal(statusOf(250, 100), 'paid');
  });
});

describe('SCRUM-101 who has paid', () => {
  test('AT1/AC1/AC4: Paid, Part paid and Not paid update as soon as a payment posts; payers get a confirmation', async () => {
    const g = await activeGroup(2);
    const [wanjiku, brian] = g.members;
    await q(pool, `update groups set due_day = 15 where id = $1`, [g.id]);
    const before = await status(wanjiku, g.id);
    assert.deepEqual([before.summary.memberCount, before.summary.paidCount, before.summary.unpaidCount], [5, 0, 5]);
    assert.equal(before.me.status, 'unpaid');

    await contribute(wanjiku, g.id, 1000); // the agreed amount, by M-Pesa
    await payFromWallet(brian, g.id, 400); // part, from a wallet
    const s = await status(wanjiku, g.id);
    assert.deepEqual([s.summary.paidCount, s.summary.partialCount, s.summary.unpaidCount], [1, 1, 3]);
    assert.equal(s.summary.collected, 140_000, 'KES 1,000 + KES 400');
    assert.deepEqual([s.me.status, s.me.paid], ['paid', 100_000]);
    assert.equal(s.members.find((m: any) => m.userId === brian.id).status, 'partial');
    assert.equal(s.members.at(-1).userId, wanjiku.id, 'unpaid first, paid last');
    assert.equal((await status(brian, g.id)).me.due, 60_000, 'Brian still owes KES 600');

    assert.equal(await notes(wanjiku.id, '%is paid%'), 1);
    assert.equal(await notes(brian.id, '%KES 400 received%'), 1);
    assert.match((await one(pool, `select body from notifications where user_id = $1 and title = 'Part payment received'`, [brian.id])).body, /KES 400 of KES 1,000.*KES 600 to go/);
    // Grace-like: a member who pays after being short flips to Paid, and is confirmed.
    await payFromWallet(brian, g.id, 600);
    assert.equal((await status(brian, g.id)).me.status, 'paid');
    assert.equal(await notes(brian.id, '%is paid%'), 1);
    // The total matches the group wallet's activity for the period.
    const wallet = await one(pool, `select a.balance from groups g join accounts a on a.id = g.wallet_account_id where g.id = $1`, [g.id]);
    assert.equal(Number(wallet.balance), 200_000);
  });

  test('AC5: members see badges and totals; amounts are for officials only (until the owner decides otherwise)', async () => {
    const g = await activeGroup(1);
    const m = g.members[0];
    await contribute(m, g.id, 1000);
    const asMember = await status(m, g.id);
    assert.equal(asMember.amountsVisible, false);
    assert.equal(asMember.canRemind, false);
    for (const row of asMember.members) {
      assert.ok(['Paid', 'Part paid', 'Not paid'].includes(row.badge));
      assert.equal(row.paid, undefined, 'no amounts');
      assert.equal(row.paidAt, undefined);
    }
    assert.equal(asMember.summary.paidCount, 1);
    const asChair = await status(g.chair, g.id);
    assert.equal(asChair.canRemind, true);
    assert.equal(asChair.members.find((r: any) => r.userId === m.id).paid, 100_000);
    // The owner can open amounts to everyone.
    await q(pool, `update platform_settings set value = 'true' where key = 'payment_status_amounts_visible_to_members'`);
    try {
      assert.equal((await status(m, g.id)).members.find((r: any) => r.userId === m.id).paid, 100_000);
    } finally {
      await q(pool, `update platform_settings set value = 'false' where key = 'payment_status_amounts_visible_to_members'`);
    }
  });

  test('only active members can look (404), and only a real period', async () => {
    const g = await activeGroup(1);
    assert.equal((await call(await user(), 'GET', `/api/groups/${g.id}/contributions`)).status, 404);
    assert.equal((await call(g.members[0], 'GET', `/api/groups/${g.id}/contributions?period=2026-W50`)).body.error.code, 'WRONG_PERIOD');
    assert.equal((await call(g.members[0], 'GET', `/api/groups/${g.id}/contributions?period=soon`)).status, 400);
    assert.equal((await call(g.members[0], 'GET', `/api/groups/${g.id}/contributions?period=2019-01`)).status, 404);
  });

  test('pot payments do not count toward the period; neither do contributions from an earlier period', async () => {
    const g = await activeGroup(1);
    const m = g.members[0];
    const pot = await one(pool, `insert into accounts (kind, name, owner_group_id) values ('group_pot','Trip',$1) returning id`, [g.id]);
    const gp = await one(pool, `insert into group_pots (group_id, name, account_id, target_amount, deadline, created_by) values ($1,'Trip',$2,1000000,'2027-12-31',$3) returning id`, [g.id, pot.id, g.chair.id]);
    await ok(m, 'POST', '/api/demo/bank/credit', { amount: 2000 });
    await ok(m, 'POST', '/api/transfers', { toGroupId: g.id, purpose: 'pot', potId: gp.id, amount: 1000, passcode: '2580', idempotencyKey: 'pot-pay-0001' });
    assert.equal((await status(m, g.id)).me.status, 'unpaid', 'a pot payment is not the contribution');
    await ok(m, 'POST', '/api/transfers', { toGroupId: g.id, amount: 1000, passcode: '2580', idempotencyKey: 'main-pay-0001' });
    assert.equal((await status(m, g.id)).me.status, 'paid');
    // A month later the same member is unpaid again, and last month still says Paid.
    const t = await today();
    await advance(35 * 24);
    const later = await status(m, g.id);
    assert.equal(later.me.status, 'unpaid');
    assert.equal((await status(m, g.id, t.slice(0, 7))).me.status, 'paid');
  });
});

describe('SCRUM-101 reminders and summaries', () => {
  test('AT2/AT3/AT4: one reminder per member per type; officials get the summary on the due date and the day after; no duplicates', async () => {
    const g = await activeGroup(2);
    const [wanjiku, brian] = g.members;
    await q(pool, `update groups set due_day = 15 where id = $1`, [g.id]);
    const d = await futureMonthDay(15); // the due date, in next month
    await setToDay(`${d.slice(0, 8)}12`); // three days before it
    await contribute(wanjiku, g.id, 1000);
    await payFromWallet(brian, g.id, 400);

    const r1 = await sendPaymentStatusNotifications();
    assert.ok(r1.reminders >= 4, 'the four who have not fully paid');
    assert.equal(await notes(brian.id, '%due soon%'), 1, 'Brian (part paid) is reminded');
    assert.match((await one(pool, `select body from notifications where user_id = $1 and title like '%due soon%'`, [brian.id])).body, /KES 600 more/);
    assert.equal(await notes(g.chair.id, '%due soon%'), 1);
    assert.equal(await notes(wanjiku.id, '%due soon%'), 0, 'Wanjiku has paid: no reminder');
    const smsToBrian = await one(pool, `select count(*)::int as n from message_outbox where recipient = $1 and body like '%due soon%'`, [brian.phone]);
    assert.equal(Number(smsToBrian.n), 1, 'and an SMS');
    await sendPaymentStatusNotifications(); // AT4: run it again
    assert.equal(await notes(brian.id, '%due soon%'), 1, 'no duplicate');
    assert.equal(await notes(g.chair.id, '%due soon%'), 1);

    // Due date: a "due today" reminder, and the officials' summary.
    await setToDay(d);
    await sendPaymentStatusNotifications();
    await sendPaymentStatusNotifications();
    assert.equal(await notes(brian.id, '%due today%'), 1);
    assert.equal(await notes(wanjiku.id, '%due today%'), 0);
    const summary = await one(pool, `select title, body from notifications where user_id = $1 and title like '%paid' and body like '%not paid%'`, [g.officials[1].id]);
    assert.match(summary.title, /Test Chama: 1 of 5 paid/);
    assert.match(summary.body, /1 of 5 paid · 4 not paid/);
    assert.match(summary.body, /Brian|Member|Chair/, 'with the names of those not paid');
    assert.equal(await notes(wanjiku.id, '% not paid%'), 0, 'members do not get the officials summary');

    // AT5: Brian pays the rest after the reminder: Paid at once, confirmed, and the day-after summary reflects it.
    await payFromWallet(brian, g.id, 600);
    assert.equal((await status(brian, g.id)).me.status, 'paid');
    await setToDay(`${d.slice(0, 8)}16`);
    await sendPaymentStatusNotifications();
    await sendPaymentStatusNotifications();
    const after = await one(pool, `select body from notifications where user_id = $1 and title like 'Test Chama: 2 of 5 paid'`, [g.officials[0].id]);
    assert.match(after.body, /2 of 5 paid · 3 not paid/);
    assert.equal(Number((await one(pool, `select count(*)::int as n from notifications where user_id = $1 and title like 'Test Chama:%'`, [g.officials[0].id])).n), 2, 'one on the due date, one the day after');
  });

  test('everyone paid: all members are told once', async () => {
    const g = await activeGroup(0); // just the three officials
    for (const o of g.officials) await payFromWallet(o, g.id, 1000);
    for (const o of g.officials) assert.equal(await notes(o.id, '%Everyone has paid%'), 1);
    await sendPaymentStatusNotifications();
    for (const o of g.officials) assert.equal(await notes(o.id, '%Everyone has paid%'), 1, 'not repeated by the job');
  });

  test('AC3 remind: officials only, SMS and in-app, once per member per day, signed by the group', async () => {
    const g = await activeGroup(2);
    const [paid, late] = g.members;
    await contribute(paid, g.id, 1000);
    assert.equal((await call(late, 'POST', `/api/groups/${g.id}/contributions/remind`, { userId: 'all_unpaid' })).status, 403);
    assert.equal((await call(await user(), 'POST', `/api/groups/${g.id}/contributions/remind`, { userId: 'all_unpaid' })).status, 404);
    const one1 = await ok(g.treasurer, 'POST', `/api/groups/${g.id}/contributions/remind`, { userId: late.id });
    assert.deepEqual([one1.sent, one1.skipped], [[late.id], []]);
    const body = (await one(pool, `select body from notifications where user_id = $1 and title like 'Reminder from%'`, [late.id])).body as string;
    assert.match(body, /^Hi .*, a reminder from Test Chama: your .* contribution of KES 1,000 (is due|was due) on \d{4}-\d{2}-\d{2}\. Pay in the WalletPro Lumina app\.$/);
    assert.ok(!body.includes(g.treasurer.phone), 'never the official\'s personal number');
    assert.equal(Number((await one(pool, `select count(*)::int as n from message_outbox where recipient = $1 and body like '%a reminder from Test Chama%'`, [late.phone])).n), 1);
    const again = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions/remind`, { userId: late.id });
    assert.deepEqual(again.skipped, [{ userId: late.id, reason: 'already_reminded_today' }], 'once a day, whichever official');
    assert.equal((await status(g.chair, g.id)).members.find((m: any) => m.userId === late.id).remindedToday, true);
    const all = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions/remind`, { userId: 'all_unpaid' });
    assert.ok(all.sent.length >= 3 && !all.sent.includes(late.id) && !all.sent.includes(paid.id));
    const paidTry = await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions/remind`, { userId: paid.id });
    assert.deepEqual(paidTry.skipped, [{ userId: paid.id, reason: 'paid' }]);
    await advance(25); // the next day
    assert.deepEqual((await ok(g.chair, 'POST', `/api/groups/${g.id}/contributions/remind`, { userId: late.id })).sent, [late.id]);
  });

  test('weekly groups use the ISO week', async () => {
    const g = await activeGroup(1);
    await q(pool, `update groups set contribution_frequency = 'weekly', due_day = 3 where id = $1`, [g.id]);
    const s = await status(g.members[0], g.id);
    assert.match(s.period.key, /^\d{4}-W\d{2}$/);
    assert.equal(daysBetween(s.period.start, s.period.endExclusive), 7);
    assert.equal(daysBetween(s.period.start, s.period.due), 2, 'Wednesday');
    assert.equal((await call(g.members[0], 'GET', `/api/groups/${g.id}/contributions?period=2026-12`)).body.error.code, 'WRONG_PERIOD');
    void simulateCustomer;
  });
});
