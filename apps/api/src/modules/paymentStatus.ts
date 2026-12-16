/**
 * Group payment status (SCRUM-101): who has paid this period's contribution, reminders, and the
 * officials' summaries. Status is derived from the ledger, so it updates the moment a contribution
 * posts: money credited to the group wallet (not a pot) by that member during the period, from an
 * M-Pesa callback or a wallet-to-group transfer. Contract: docs/api/payment-status.md.
 *
 * Period: weekly groups use the ISO week (Monday to Sunday); monthly groups the calendar month, in
 * Nairobi time. Due day: the group's `due_day` (monthly: day of the month, clamped to the month's
 * length; weekly: 1 = Monday ... 7 = Sunday); when unset, the 5th, or Friday for weekly groups.
 * Reminder timing and who sees amounts are platform settings (owner to confirm).
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { maybe, one, pool, q, tx } from '../db.js';
import { conflict, me, notFound, parse } from '../http.js';
import { kes } from '../ledger.js';
import { notify, notifyGroup } from '../notify.js';
import { requireMember, requireOfficial, seatOf } from './groups.js';

export type Period = { key: string; label: string; start: string; endExclusive: string; due: string };
export type Status = 'paid' | 'partial' | 'unpaid';

const DEFAULT_DUE_DAY = 5;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (s: string) => new Date(`${s}T00:00:00Z`);
const addDays = (s: string, n: number) => iso(new Date(utc(s).getTime() + n * 86_400_000));
export const daysBetween = (a: string, b: string) => Math.round((utc(b).getTime() - utc(a).getTime()) / 86_400_000);

/** ISO week number and year for a date. */
function isoWeek(s: string) {
  const d = utc(s);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const thursday = new Date(d.getTime() + (3 - day) * 86_400_000);
  const year = thursday.getUTCFullYear();
  const jan1 = new Date(Date.UTC(year, 0, 1));
  return { year, week: Math.floor((thursday.getTime() - jan1.getTime()) / 86_400_000 / 7) + 1 };
}

/** The period containing `date` (or the named one), for a group's frequency and due day. */
export function periodFor(frequency: 'weekly' | 'monthly', dueDay: number | null, date: string, key?: string): Period {
  if (frequency === 'monthly') {
    const ym = key ?? date.slice(0, 7);
    const [y, m] = ym.split('-').map(Number) as [number, number];
    const start = `${ym}-01`;
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const length = daysBetween(start, next);
    const day = Math.min(dueDay ?? DEFAULT_DUE_DAY, length);
    return { key: ym, label: `${MONTHS[m - 1]} ${y}`, start, endExclusive: next, due: `${ym}-${String(day).padStart(2, '0')}` };
  }
  let start: string;
  if (key) {
    const [y, w] = key.split('-W').map(Number) as [number, number];
    const jan4 = `${y}-01-04`; // always in ISO week 1
    const mondayOfWeek1 = addDays(jan4, -((utc(jan4).getUTCDay() + 6) % 7));
    start = addDays(mondayOfWeek1, (w - 1) * 7);
  } else {
    start = addDays(date, -((utc(date).getUTCDay() + 6) % 7));
  }
  const { year, week } = isoWeek(start);
  const dueOffset = Math.min(Math.max(dueDay ?? 5, 1), 7) - 1;
  return { key: `${year}-W${String(week).padStart(2, '0')}`, label: `Week ${week}, ${year}`, start, endExclusive: addDays(start, 7), due: addDays(start, dueOffset) };
}

export const statusOf = (paid: number, agreed: number): Status => (paid >= agreed ? 'paid' : paid > 0 ? 'partial' : 'unpaid');

async function nairobiToday(c: pg.PoolClient | pg.Pool): Promise<string> {
  const r = await one(c, `select to_char((app_now() at time zone 'Africa/Nairobi')::date, 'YYYY-MM-DD') as d`);
  return r.d as string;
}

async function setting<T>(c: pg.PoolClient | pg.Pool, key: string, fallback: T): Promise<T> {
  const r = await maybe(c, `select value from platform_settings where key = $1`, [key]);
  return r ? (r.value as T) : fallback;
}

type Group = { id: string; name: string; status: string; wallet_account_id: string; contribution_amount: number; contribution_frequency: 'weekly' | 'monthly'; due_day: number | null; created_at: string };

export type MemberStatus = { userId: string; name: string; initials: string; status: Status; paid: number; paidAt: string | null; due: number; overdueDays: number };

/** Every active member's status for one period, from the ledger. */
export async function periodStatus(c: pg.PoolClient | pg.Pool, g: Group, period: Period, today: string) {
  const agreed = Number(g.contribution_amount);
  const rows = await q(
    c,
    `select u.id as user_id, u.full_name,
            coalesce(sum(e.amount) filter (where e.amount > 0), 0)::bigint as paid,
            max(t.created_at) as paid_at
       from group_members m
       join users u on u.id = m.user_id
       left join ledger_transactions t on t.group_id = m.group_id and t.user_id = m.user_id and t.kind = 'contribution'
            and (t.created_at at time zone 'Africa/Nairobi')::date >= $3::date and (t.created_at at time zone 'Africa/Nairobi')::date < $4::date
            and not exists (select 1 from ledger_transactions r where r.reverses_id = t.id)
       left join ledger_entries e on e.transaction_id = t.id and e.account_id = $2
      where m.group_id = $1 and m.status = 'active' and (m.joined_at at time zone 'Africa/Nairobi')::date < $4::date
      group by u.id, u.full_name
      order by u.full_name`,
    [g.id, g.wallet_account_id, period.start, period.endExclusive],
  );
  const overdue = today > period.due ? daysBetween(period.due, today) : 0;
  const members: MemberStatus[] = rows.map((r) => {
    const paid = Number(r.paid);
    const status = statusOf(paid, agreed);
    return {
      userId: r.user_id,
      name: r.full_name,
      initials: String(r.full_name).split(' ').filter(Boolean).slice(0, 2).map((p: string) => p[0]!.toUpperCase()).join(''),
      status,
      paid,
      paidAt: paid > 0 ? r.paid_at : null,
      due: Math.max(0, agreed - paid),
      overdueDays: status === 'paid' ? 0 : overdue,
    };
  });
  const count = (s: Status) => members.filter((m) => m.status === s).length;
  return {
    members,
    summary: {
      memberCount: members.length,
      paidCount: count('paid'),
      partialCount: count('partial'),
      unpaidCount: count('unpaid'),
      collected: members.reduce((s, m) => s + Math.min(m.paid, agreed), 0),
      expected: members.length * agreed,
    },
  };
}

async function loadGroup(c: pg.PoolClient | pg.Pool, groupId: string): Promise<Group> {
  return one(c, `select id, name, status, wallet_account_id, contribution_amount, contribution_frequency, due_day, created_at from groups where id = $1`, [groupId]);
}

/**
 * Called inside the posting transaction of a group contribution (M-Pesa callback or wallet
 * transfer): the payer gets a confirmation, and everyone hears when the whole group has paid.
 */
export async function afterContribution(c: pg.PoolClient, groupId: string, userId: string, txnId: string, amount: number): Promise<void> {
  const g = await loadGroup(c, groupId);
  const today = await nairobiToday(c);
  const period = periodFor(g.contribution_frequency, g.due_day, today);
  const st = await periodStatus(c, g, period, today);
  const mine = st.members.find((m) => m.userId === userId);
  if (!mine) return;
  const agreed = Number(g.contribution_amount);
  const body =
    mine.status === 'paid'
      ? `Your ${period.label} contribution to ${g.name} is paid. ${st.summary.paidCount} of ${st.summary.memberCount} have paid.`
      : `${kes(amount)} received. You have paid ${kes(mine.paid)} of ${kes(agreed)} for ${period.label}; ${kes(mine.due)} to go.`;
  await notify(c, [userId], { kind: 'payment_status', title: mine.status === 'paid' ? 'Contribution paid' : 'Part payment received', body, link: `/groups/${groupId}/contributions`, dedupeKey: `pay-confirm:${txnId}` });
  if (st.summary.memberCount > 0 && st.summary.paidCount === st.summary.memberCount) {
    await notifyGroup(c, groupId, { kind: 'payment_status', title: 'Everyone has paid', body: `Everyone has paid their ${period.label} contribution to ${g.name}. Well done!`, link: `/groups/${groupId}/contributions`, dedupeKey: `all-paid:${groupId}:${period.key}` });
  }
}

const periodKeyRe = /^(\d{4}-(0[1-9]|1[0-2])|\d{4}-W(0[1-9]|[1-4]\d|5[0-3]))$/;

export default async function paymentStatusRoutes(app: FastifyInstance) {
  const user = { policy: { auth: 'user' } as const };

  // AC1/AC3/AC5: the status of every member for a period.
  app.get('/api/groups/:id/contributions', { config: user }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const { period: key } = parse(z.object({ period: z.string().regex(periodKeyRe, 'Period must look like 2026-12 (monthly) or 2026-W50 (weekly)').optional() }), req.query);
    return tx(u.id, async (c) => {
      await requireMember(c, groupId, u.id);
      const g = await loadGroup(c, groupId);
      const today = await nairobiToday(c);
      const freq = g.contribution_frequency;
      if (key && (key.includes('W') !== (freq === 'weekly'))) throw conflict('WRONG_PERIOD', `This group pays ${freq}. Use a ${freq === 'weekly' ? 'week like 2026-W50' : 'month like 2026-12'}.`);
      const period = periodFor(freq, g.due_day, today, key);
      const current = periodFor(freq, g.due_day, today);
      if (period.endExclusive <= iso(new Date(g.created_at)).slice(0, 10)) throw notFound('The group did not exist in that period');
      const st = await periodStatus(c, g, period, today);
      const official = !!(await seatOf(c, groupId, u.id));
      const showAmounts = official || (await setting(c, 'payment_status_amounts_visible_to_members', false)) === true;
      const mine = st.members.find((m) => m.userId === u.id);
      const lastReminded = official
        ? new Map((await q(c, `select user_id from payment_reminders where group_id = $1 and day = $2::date`, [groupId, today])).map((r) => [r.user_id, true]))
        : new Map();
      const agreed = Number(g.contribution_amount);
      return {
        group: { id: g.id, name: g.name, frequency: freq, agreedAmount: agreed },
        period: { ...period, isCurrent: period.key === current.key, today },
        // Totals for everyone; each member's amount only for officials (or if the owner allows it).
        summary: { ...st.summary, dueDate: period.due, overdue: today > period.due && st.summary.paidCount < st.summary.memberCount },
        me: mine ? { status: mine.status, paid: mine.paid, paidAt: mine.paidAt, due: mine.due, overdueDays: mine.overdueDays } : null,
        members: st.members
          .sort((a, b) => ({ unpaid: 0, partial: 1, paid: 2 })[a.status] - ({ unpaid: 0, partial: 1, paid: 2 })[b.status] || a.name.localeCompare(b.name))
          .map((m) => ({
            userId: m.userId,
            name: m.name,
            initials: m.initials,
            status: m.status,
            badge: m.status === 'paid' ? 'Paid' : m.status === 'partial' ? 'Part paid' : 'Not paid',
            overdueDays: m.overdueDays,
            ...(showAmounts ? { paid: m.paid, due: m.due, paidAt: m.paidAt, extra: Math.max(0, m.paid - agreed) } : {}),
            ...(official && m.status !== 'paid' ? { remindedToday: lastReminded.has(m.userId) } : {}),
          })),
        canRemind: official,
        amountsVisible: showAmounts,
      };
    });
  });

  // Officials remind members who haven't paid: SMS and in-app, once per member per day, signed by the group.
  app.post('/api/groups/:id/contributions/remind', { config: { policy: { auth: 'user', kyc: true } } }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const body = parse(z.object({ userId: z.union([z.string().uuid(), z.literal('all_unpaid')]) }), req.body);
    return tx(u.id, async (c) => {
      await requireMember(c, groupId, u.id);
      await requireOfficial(c, groupId, u.id);
      const g = await loadGroup(c, groupId);
      const today = await nairobiToday(c);
      const period = periodFor(g.contribution_frequency, g.due_day, today);
      const st = await periodStatus(c, g, period, today);
      const unpaid = st.members.filter((m) => m.status !== 'paid');
      const targets = body.userId === 'all_unpaid' ? unpaid : st.members.filter((m) => m.userId === body.userId);
      if (body.userId !== 'all_unpaid' && targets.length === 0) throw notFound('That person is not a member of this group');
      const sent: string[] = [];
      const skipped: { userId: string; reason: 'already_reminded_today' | 'paid' }[] = [];
      for (const m of targets) {
        if (m.status === 'paid') { skipped.push({ userId: m.userId, reason: 'paid' }); continue; }
        const row = await maybe(c, `insert into payment_reminders (group_id, user_id, sent_by, day, period) values ($1,$2,$3,$4::date,$5) on conflict (group_id, user_id, day) do nothing returning id`, [groupId, m.userId, u.id, today, period.key]);
        if (!row) { skipped.push({ userId: m.userId, reason: 'already_reminded_today' }); continue; }
        const first = m.name.split(' ')[0];
        const owed = m.status === 'partial' ? `${kes(m.due)} of your ${period.label} contribution` : `your ${period.label} contribution of ${kes(Number(g.contribution_amount))}`;
        await notify(c, [m.userId], {
          kind: 'payment_status',
          title: `Reminder from ${g.name}`,
          body: `Hi ${first}, a reminder from ${g.name}: ${owed} ${today > period.due ? `was due on ${period.due}` : `is due on ${period.due}`}. Pay in the WalletPro Lumina app.`,
          link: `/groups/${groupId}/contributions`,
          dedupeKey: `remind:${groupId}:${m.userId}:${today}`,
        });
        sent.push(m.userId);
      }
      return { sent, skipped, message: sent.length ? `Reminded ${sent.length} ${sent.length === 1 ? 'member' : 'members'}.` : 'Nobody to remind right now.' };
    });
  });
}

/**
 * Scheduled job: due-soon and due-today reminders to members who haven't (fully) paid, the officials'
 * summaries on the due date and the day after, and "everyone has paid". One notification per member
 * per period per type (the dedupe key), so running it twice sends nothing new.
 */
export async function sendPaymentStatusNotifications(): Promise<{ reminders: number; summaries: number }> {
  const groups = (await q(pool, `select id from groups where status = 'active' and wallet_account_id is not null`)) as { id: string }[];
  let reminders = 0;
  let summaries = 0;
  for (const { id } of groups) {
    await tx(null, async (c) => {
      const g = await loadGroup(c, id);
      const today = await nairobiToday(c);
      const period = periodFor(g.contribution_frequency, g.due_day, today);
      const before = Math.max(0, Number(await setting(c, 'contribution_reminder_days_before', 3)));
      const untilDue = daysBetween(today, period.due); // 3 = three days to go, 0 = due today, -1 = a day late
      const st = await periodStatus(c, g, period, today);
      const notPaid = st.members.filter((m) => m.status !== 'paid');
      const agreed = Number(g.contribution_amount);
      const dueText = (m: MemberStatus) => (m.status === 'partial' ? `${kes(m.due)} more` : kes(agreed));
      const niceDue = new Date(`${period.due}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

      if (untilDue >= 1 && untilDue <= before) {
        for (const m of notPaid) {
          await notify(c, [m.userId], { kind: 'payment_status', title: `${period.label} contribution due soon`, body: `Your ${period.label} contribution to ${g.name} (${dueText(m)}) is due on ${niceDue}.`, link: `/groups/${id}/contributions`, dedupeKey: `due-soon:${id}:${period.key}` });
          reminders++;
        }
      }
      if (untilDue === 0) {
        for (const m of notPaid) {
          await notify(c, [m.userId], { kind: 'payment_status', title: 'Contribution due today', body: `Your ${g.name} contribution of ${dueText(m)} is due today.`, link: `/groups/${id}/contributions`, dedupeKey: `due-today:${id}:${period.key}` });
          reminders++;
        }
      }
      // Officials: a summary on the due date and again the day after (with who hasn't paid).
      for (const [stage, when] of [['due', 0], ['after', -1]] as const) {
        if (untilDue !== when) continue;
        const officials = (await q(c, `select user_id from official_seats where group_id = $1 and status = 'accepted'`, [id])).map((r) => r.user_id as string);
        const names = notPaid.map((m) => m.name).join(', ');
        const s = st.summary;
        await notify(c, officials, {
          kind: 'payment_status',
          title: `${g.name}: ${s.paidCount} of ${s.memberCount} paid`,
          body: notPaid.length ? `${g.name}: ${s.paidCount} of ${s.memberCount} paid · ${notPaid.length} not paid. ${names}.` : `${g.name}: everyone has paid their ${period.label} contribution.`,
          link: `/groups/${id}/contributions`,
          dedupeKey: `summary-${stage}:${id}:${period.key}`,
        });
        summaries++;
      }
      if (st.summary.memberCount > 0 && notPaid.length === 0) {
        await notifyGroup(c, id, { kind: 'payment_status', title: 'Everyone has paid', body: `Everyone has paid their ${period.label} contribution to ${g.name}. Well done!`, link: `/groups/${id}/contributions`, dedupeKey: `all-paid:${id}:${period.key}` });
      }
    });
  }
  return { reminders, summaries };
}
