/**
 * Peer-to-peer lending on the lender's terms (SCRUM-100).
 *
 * One member offers a loan to another registered, verified member from their own wallet. The offer
 * holds the lender's money with reserve() until the borrower accepts (one post(): lender wallet ->
 * borrower Main wallet, the hold consumed), declines, or the offer expires or is withdrawn (the hold is
 * released). Instalments are repaid borrower -> lender through post() with idempotency keys.
 *
 * COMPLIANCE: this is regulated lending (DCP/CBK rules; legal has NOT yet confirmed rate, period or
 * disclosure limits). Therefore the feature is OFF unless the platform setting `p2p_lending_enabled` is
 * true, every limit comes from config with conservative defaults, and nothing here is final.
 * Contract: docs/api/p2p-lending.md.
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { assertNoWithdrawalHold } from '../holds.js';
import { maybe, one, pool, q, tx } from '../db.js';
import { AppError, bad, conflict, forbidden, me, notFound, parse } from '../http.js';
import { availability, closeReservation, kes, post, reserve, resolveWallet } from '../ledger.js';
import { kesAmount } from '../money.js';
import { evaluateMonitoring } from '../monitoring.js';
import { notify } from '../notify.js';
import { newToken } from '../security.js';
import { checkPasscode } from './mywallet.js';
import { personView } from './transfers.js';

/** Config for every limit (env values are KES / percent). Defaults are deliberately conservative. */
export function p2pLimits() {
  const num = (name: string, dflt: number) => {
    const v = Number(process.env[name] ?? dflt);
    return Number.isFinite(v) && v >= 0 ? v : dflt;
  };
  return {
    minAmount: Math.round(num('P2P_MIN_AMOUNT_KES', 100) * 100),
    maxAmount: Math.round(num('P2P_MAX_AMOUNT_KES', 50_000) * 100),
    minRatePct: 0,
    maxRatePct: num('P2P_MAX_RATE_PCT', 10), // % of the principal for the whole period
    maxTermMonths: num('P2P_MAX_TERM_MONTHS', 6),
    maxTermWeeks: Math.round(num('P2P_MAX_TERM_MONTHS', 6) * 4.35),
    maxLateFeePct: num('P2P_MAX_LATE_FEE_PCT', 0), // 0: lenders cannot charge penalties
    offerExpiryHours: num('P2P_OFFER_EXPIRY_HOURS', 72),
    reminderDaysBefore: num('P2P_REMINDER_DAYS_BEFORE', 2),
    methods: ['flat'] as const,
    repayments: ['single', 'instalments'] as const,
  };
}

export async function p2pEnabled(c: pg.PoolClient | pg.Pool): Promise<boolean> {
  const r = await maybe(c, `select value from platform_settings where key = 'p2p_lending_enabled'`);
  return r?.value === true;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
export function addMonthsIso(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return iso(t);
}
const addDaysIso = (s: string, n: number) => iso(new Date(new Date(`${s}T00:00:00Z`).getTime() + n * 86_400_000));
const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86_400_000);

export type Terms = { principal: number; rateBps: number; termCount: number; termUnit: 'weeks' | 'months'; repayment: 'single' | 'instalments'; lateFeeBps: number };

/** The schedule for a flat rate over the whole period. Interest = principal x rate; instalments are equal (the last absorbs rounding). */
export function buildP2pSchedule(t: Terms, start: string) {
  const interest = Math.round((t.principal * t.rateBps) / 10_000);
  const total = t.principal + interest;
  const count = t.repayment === 'single' ? 1 : t.termCount;
  const dueOf = (k: number) => (t.termUnit === 'months' ? addMonthsIso(start, k) : addDaysIso(start, 7 * k));
  const each = Math.floor(total / count);
  const rows = Array.from({ length: count }, (_, i) => ({
    n: i + 1,
    dueDate: t.repayment === 'single' ? dueOf(t.termCount) : dueOf(i + 1),
    amount: i === count - 1 ? total - each * (count - 1) : each,
  }));
  const lastDue = rows[rows.length - 1]!.dueDate;
  const days = Math.max(1, daysBetween(start, lastDue));
  // The simple annualised cost of the credit, for plain-words disclosure (the regulator's APR wording is TBC).
  const effectiveAnnualPct = Math.round((interest / t.principal) * (365 / days) * 1000) / 10;
  return { interest, total, schedule: rows, lastDue, effectiveAnnualPct };
}

const termsSchema = z.object({
  amount: kesAmount(1, 10_000_000),
  ratePct: z.number({ required_error: 'Enter the interest rate' }).min(0, 'The rate can’t be negative').max(1000),
  termCount: z.number({ required_error: 'Choose the repayment period' }).int().min(1),
  termUnit: z.enum(['weeks', 'months']),
  repayment: z.enum(['single', 'instalments']),
  lateFeePct: z.number().min(0).max(100).default(0),
});

function checkTerms(t: z.infer<typeof termsSchema>) {
  const lim = p2pLimits();
  if (t.amount < lim.minAmount) throw bad('AMOUNT_TOO_LOW', `The smallest loan is ${kes(lim.minAmount)}.`, { limit: lim.minAmount });
  if (t.amount > lim.maxAmount) throw bad('AMOUNT_TOO_HIGH', `The largest loan is ${kes(lim.maxAmount)}.`, { limit: lim.maxAmount });
  if (t.ratePct > lim.maxRatePct) throw bad('RATE_TOO_HIGH', `The interest rate can be at most ${lim.maxRatePct}% for the whole period.`, { limit: lim.maxRatePct });
  const maxTerm = t.termUnit === 'months' ? lim.maxTermMonths : lim.maxTermWeeks;
  if (t.termCount > maxTerm) throw bad('TERM_TOO_LONG', `The repayment period can be at most ${maxTerm} ${t.termUnit}.`, { limit: maxTerm, unit: t.termUnit });
  if (t.lateFeePct > lim.maxLateFeePct) {
    throw bad('LATE_FEE_NOT_ALLOWED', lim.maxLateFeePct === 0 ? 'Late fees are not allowed on peer loans.' : `A late fee can be at most ${lim.maxLateFeePct}% of the missed instalment.`, { limit: lim.maxLateFeePct });
  }
  return { principal: t.amount, rateBps: Math.round(t.ratePct * 100), termCount: t.termCount, termUnit: t.termUnit, repayment: t.repayment, lateFeeBps: Math.round(t.lateFeePct * 100) } satisfies Terms;
}

const termsWords = (o: { rate_bps: number; term_count: number; term_unit: string; repayment: string }) =>
  `${o.rate_bps / 100}% for the whole ${o.term_count} ${o.term_count === 1 ? o.term_unit.slice(0, -1) : o.term_unit}, repaid ${o.repayment === 'single' ? 'in one payment at the end' : `in ${o.term_count} ${o.term_unit === 'months' ? 'monthly' : 'weekly'} instalments`}`;

async function nairobiToday(c: pg.PoolClient | pg.Pool): Promise<string> {
  return (await one(c, `select to_char((app_now() at time zone 'Africa/Nairobi')::date, 'YYYY-MM-DD') as d`)).d as string;
}

async function person(c: pg.PoolClient | pg.Pool, id: string) {
  return personView(await one(c, `select id, full_name, phone, first_name, surname from users where id = $1`, [id]));
}

function offerTerms(o: any): Terms {
  return { principal: Number(o.principal), rateBps: o.rate_bps, termCount: o.term_count, termUnit: o.term_unit, repayment: o.repayment, lateFeeBps: o.late_fee_bps };
}

async function offerView(c: pg.PoolClient | pg.Pool, o: any, viewer: string) {
  const today = await nairobiToday(c);
  const sched = buildP2pSchedule(offerTerms(o), today);
  const lender = viewer === o.lender_id;
  return {
    id: o.id,
    ref: o.ref,
    status: o.status,
    role: lender ? 'lender' : 'borrower',
    lender: await person(c, o.lender_id),
    borrower: await person(c, o.borrower_id),
    amount: Number(o.principal),
    terms: {
      ratePct: o.rate_bps / 100,
      termCount: o.term_count,
      termUnit: o.term_unit,
      repayment: o.repayment,
      lateFeePct: o.late_fee_bps / 100,
      inWords: termsWords(o),
    },
    // Dates count from the day the loan is accepted; this is what it would be if accepted today.
    disclosure: {
      totalInterest: sched.interest,
      totalToRepay: sched.total,
      effectiveAnnualPct: sched.effectiveAnnualPct,
      schedule: sched.schedule.map((s) => ({ n: s.n, dueDate: s.dueDate, amount: s.amount })),
      scheduleIfAcceptedOn: today,
      lateFee: o.late_fee_bps > 0 ? `If an instalment is missed, ${o.late_fee_bps / 100}% of it (${kes(Math.round((sched.schedule[0]!.amount * o.late_fee_bps) / 10_000))} on the first instalment) is added once.` : null,
    },
    note: o.note,
    expiresAt: o.expires_at,
    declineReason: o.decline_reason,
    createdAt: o.created_at,
    loanId: (await maybe(c, `select id from p2p_loans where offer_id = $1`, [o.id]))?.id ?? null,
  };
}

type InstStatus = 'paid' | 'due_soon' | 'overdue' | 'upcoming';
async function loanView(c: pg.PoolClient | pg.Pool, l: any, viewer: string) {
  const today = await nairobiToday(c);
  const lim = p2pLimits();
  const insts = await q(c, `select * from p2p_installments where loan_id = $1 order by n`, [l.id]);
  const schedule = insts.map((i) => {
    const owed = Number(i.amount_due) + Number(i.late_fee) - Number(i.amount_paid);
    const due = typeof i.due_date === 'string' ? i.due_date : iso(i.due_date);
    const status: InstStatus = owed <= 0 ? 'paid' : due < today ? 'overdue' : daysBetween(today, due) <= lim.reminderDaysBefore ? 'due_soon' : 'upcoming';
    return { n: i.n, dueDate: due, amount: Number(i.amount_due), lateFee: Number(i.late_fee), paid: Number(i.amount_paid), owed: Math.max(0, owed), status, paidAt: i.paid_at };
  });
  const owedNow = schedule.filter((s) => s.status === 'overdue').reduce((s, r) => s + r.owed, 0);
  const remaining = schedule.reduce((s, r) => s + r.owed, 0);
  const next = schedule.find((s) => s.owed > 0) ?? null;
  const lender = viewer === l.lender_id;
  const payments = await q(c, `select id, amount, created_at from p2p_payments where loan_id = $1 order by created_at desc`, [l.id]);
  const overdueSince = schedule.find((s) => s.status === 'overdue')?.dueDate ?? null;
  return {
    id: l.id,
    role: lender ? 'lender' : 'borrower',
    status: l.status,
    displayStatus: l.status === 'repaid' ? 'Repaid' : overdueSince ? 'Overdue' : next && next.status === 'due_soon' ? 'Due soon' : 'Active',
    counterparty: await person(c, lender ? l.borrower_id : l.lender_id),
    principal: Number(l.principal),
    totalInterest: Number(l.interest_total),
    totalToRepay: Number(l.principal) + Number(l.interest_total),
    remaining,
    owedNow,
    overdueSince,
    nextPayment: next ? { n: next.n, dueDate: next.dueDate, amount: next.owed } : null,
    schedule,
    payments: payments.map((p) => ({ id: p.id, amount: Number(p.amount), at: p.created_at })),
    disbursedAt: l.disbursed_at,
    repaidAt: l.repaid_at,
    lateFeePct: l.late_fee_bps / 100,
  };
}

/** Release the lender's hold and mark the offer. Used by decline, withdraw and expiry. */
async function closeOffer(c: pg.PoolClient, o: any, status: 'declined' | 'withdrawn' | 'expired', reason?: string | null) {
  await closeReservation(c, o.reservation_id, 'released');
  await q(c, `update p2p_offers set status = $2, decided_at = app_now(), decline_reason = $3 where id = $1`, [o.id, status, reason ?? null]);
}

export async function expireP2pOffers(): Promise<number> {
  const due = await q(pool, `select id from p2p_offers where status = 'offered' and expires_at <= app_now()`);
  for (const { id } of due) {
    await tx(null, async (c) => {
      const o = await maybe(c, `select * from p2p_offers where id = $1 for update`, [id]);
      if (!o || o.status !== 'offered') return;
      await closeOffer(c, o, 'expired');
      const [lender, borrower] = [await one(c, `select full_name from users where id = $1`, [o.lender_id]), await one(c, `select full_name from users where id = $1`, [o.borrower_id])];
      await notify(c, [o.lender_id], { kind: 'p2p', title: 'Loan offer expired', body: `${borrower.full_name} did not respond in time. ${kes(Number(o.principal))} is available in your wallet again.`, link: '/loans', dedupeKey: `p2p-expired-l:${o.id}` });
      await notify(c, [o.borrower_id], { kind: 'p2p', title: 'Loan offer expired', body: `The ${kes(Number(o.principal))} offer from ${lender.full_name} has expired.`, link: '/loans', dedupeKey: `p2p-expired-b:${o.id}` });
    });
  }
  return due.length;
}

/**
 * Daily job: reminders to borrowers (before and on the due date), overdue flags with notifications to both,
 * and the lender's one-off late fee when the terms allowed one. Dedupe keys make repeat runs send nothing new.
 */
export async function runP2pLoanJobs(): Promise<{ reminders: number; overdue: number }> {
  let reminders = 0;
  let overdue = 0;
  const loans = await q(pool, `select id from p2p_loans where status = 'active'`);
  for (const { id } of loans) {
    await tx(null, async (c) => {
      const l = await one(c, `select * from p2p_loans where id = $1 for update`, [id]);
      if (l.status !== 'active') return;
      const today = await nairobiToday(c);
      const lim = p2pLimits();
      const lender = await one(c, `select full_name from users where id = $1`, [l.lender_id]);
      const borrower = await one(c, `select full_name from users where id = $1`, [l.borrower_id]);
      const insts = await q(c, `select * from p2p_installments where loan_id = $1 and amount_due + late_fee > amount_paid order by n`, [id]);
      let anyOverdue = false;
      for (const i of insts) {
        const due = typeof i.due_date === 'string' ? i.due_date : iso(i.due_date);
        const left = daysBetween(today, due);
        const owed = Number(i.amount_due) + Number(i.late_fee) - Number(i.amount_paid);
        if (left < 0) {
          anyOverdue = true;
          if (l.late_fee_bps > 0 && Number(i.late_fee) === 0) {
            const fee = Math.round((Number(i.amount_due) * l.late_fee_bps) / 10_000);
            if (fee > 0) await q(c, `update p2p_installments set late_fee = $2 where id = $1`, [i.id, fee]);
          }
          const text = (who: 'b' | 'l') => (who === 'b' ? `Your loan payment of ${kes(owed)} to ${lender.full_name} was due on ${due}.` : `${borrower.full_name}'s loan payment of ${kes(owed)} was due on ${due} and is overdue.`);
          await notify(c, [l.borrower_id], { kind: 'p2p', title: 'Loan payment overdue', body: text('b'), link: `/loans/p2p/${id}`, dedupeKey: `p2p-overdue-b:${i.id}` });
          await notify(c, [l.lender_id], { kind: 'p2p', title: 'Loan payment overdue', body: text('l'), link: `/loans/p2p/${id}`, dedupeKey: `p2p-overdue-l:${i.id}` });
          overdue++;
        } else if (left === 0) {
          await notify(c, [l.borrower_id], { kind: 'p2p', title: 'Loan payment due today', body: `Your loan payment of ${kes(owed)} to ${lender.full_name} is due today.`, link: `/loans/p2p/${id}`, dedupeKey: `p2p-due-b:${i.id}` });
          reminders++;
        } else if (left <= lim.reminderDaysBefore) {
          await notify(c, [l.borrower_id], { kind: 'p2p', title: 'Loan payment due soon', body: `Your loan payment of ${kes(owed)} to ${lender.full_name} is due on ${due}.`, link: `/loans/p2p/${id}`, dedupeKey: `p2p-soon-b:${i.id}` });
          reminders++;
        }
      }
      if (anyOverdue !== l.overdue_flag) await q(c, `update p2p_loans set overdue_flag = $2 where id = $1`, [id, anyOverdue]);
    });
  }
  return { reminders, overdue };
}

export default async function p2pRoutes(app: FastifyInstance) {
  const user = { policy: { auth: 'user' } as const };
  const kyc = { policy: { auth: 'user', kyc: true } as const };
  const needEnabled = async (c: pg.PoolClient | pg.Pool) => {
    if (!(await p2pEnabled(c))) throw new AppError(403, 'P2P_LENDING_OFF', 'Lending to other members is not available yet.');
  };

  // The limits the UI shows. Nothing is shown that is not configured here.
  app.get('/api/p2p/config', { config: user }, async () => {
    const lim = p2pLimits();
    return {
      enabled: await p2pEnabled(pool),
      limits: { ...lim, minAmount: lim.minAmount, methods: [...lim.methods], repayments: [...lim.repayments] },
      lateFeesAllowed: lim.maxLateFeePct > 0,
      final: false, // limits are placeholders until legal confirms them
    };
  });

  // What the borrower would owe, before any offer is made.
  app.post('/api/p2p/quote', { config: user }, async (req) => {
    const t = checkTerms(parse(termsSchema, req.body));
    const today = await nairobiToday(pool);
    const s = buildP2pSchedule(t, today);
    return { totalInterest: s.interest, totalToRepay: s.total, effectiveAnnualPct: s.effectiveAnnualPct, schedule: s.schedule, scheduleIfAcceptedOn: today };
  });

  app.post('/api/p2p/offers', { config: kyc }, async (req) => {
    const u = me(req);
    await needEnabled(pool);
    await assertNoWithdrawalHold(pool, u.id);
    const body = parse(
      termsSchema.extend({
        toUserId: z.string().uuid(),
        fromWalletId: z.string().uuid().optional(),
        note: z.string().trim().max(120).optional(),
        passcode: z.string({ required_error: 'Enter your passcode' }).regex(/^\d{4}$/, 'Passcode must be 4 digits'),
        idempotencyKey: z.string().trim().min(8).max(64),
      }),
      req.body,
    );
    const terms = checkTerms(body);
    const prior = await maybe(pool, `select * from p2p_offers where lender_id = $1 and idempotency_key = $2`, [u.id, body.idempotencyKey]);
    if (prior) return { offer: await offerView(pool, prior, u.id), duplicate: true, message: 'This offer was already sent.' };

    // Who the borrower is, before the passcode (a wrong person costs no passcode try).
    const b = await maybe(pool, `select id, kyc_status from users where id = $1 and status = 'active'`, [body.toUserId]);
    if (!b) throw notFound('Member not found');
    if (b.id === u.id) throw bad('SELF_LOAN', "You can't lend to yourself.");
    if (b.kyc_status !== 'verified') throw conflict('BORROWER_NOT_VERIFIED', "This member hasn't finished verifying their identity, so they can't receive a loan yet.");

    await checkPasscode(u.id, body.passcode);
    return tx(u.id, async (c) => {
      await q(c, `select pg_advisory_xact_lock(hashtext($1))`, [`send:${u.id}`]); // with transfers: one money move at a time per member
      const again = await maybe(c, `select * from p2p_offers where lender_id = $1 and idempotency_key = $2`, [u.id, body.idempotencyKey]);
      if (again) return { offer: await offerView(c, again, u.id), duplicate: true, message: 'This offer was already sent.' };
      const from = await resolveWallet(c, u.id, body.fromWalletId);
      const lim = p2pLimits();
      const ref = `LN${newToken().slice(0, 8).toUpperCase().replace(/[^A-Z0-9]/g, '7')}`;
      // The hold: the lender's money cannot be promised twice while the offer is open.
      const reservationId = await reserve(c, from, terms.principal, `Loan offer ${ref}`, null);
      const o = await one(
        c,
        `insert into p2p_offers (ref, lender_id, borrower_id, from_account_id, principal, rate_bps, term_count, term_unit, repayment, late_fee_bps, note, reservation_id, expires_at, idempotency_key)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, app_now() + make_interval(hours => $13), $14) returning *`,
        [ref, u.id, b.id, from, terms.principal, terms.rateBps, terms.termCount, terms.termUnit, terms.repayment, terms.lateFeeBps, body.note ?? null, reservationId, lim.offerExpiryHours, body.idempotencyKey],
      );
      await q(c, `update reservations set ref_id = $2 where id = $1`, [reservationId, o.id]);
      const lender = await one(c, `select full_name from users where id = $1`, [u.id]);
      const sched = buildP2pSchedule(terms, await nairobiToday(c));
      await notify(c, [b.id], {
        kind: 'p2p',
        title: `${lender.full_name} offered you a ${kes(terms.principal)} loan`,
        body: `You would repay ${kes(sched.total)} in total (${termsWords(o)}). Review the offer before it expires.`,
        link: `/loans/offers/${o.id}`,
        dedupeKey: `p2p-offer:${o.id}`,
      });
      return { offer: await offerView(c, o, u.id), duplicate: false, message: `Offer sent. ${kes(terms.principal)} is on hold in your wallet until they reply.` };
    });
  });

  app.get('/api/p2p/offers', { config: user }, async (req) => {
    const u = me(req);
    const { role, status } = parse(z.object({ role: z.enum(['lender', 'borrower']).optional(), status: z.enum(['offered', 'accepted', 'declined', 'expired', 'withdrawn']).optional() }), req.query);
    const rows = await q(
      pool,
      `select * from p2p_offers where ($1::text is null or $1 = 'lender') and lender_id = $2 and ($3::text is null or status = $3)
       union all
       select * from p2p_offers where ($1::text is null or $1 = 'borrower') and borrower_id = $2 and ($3::text is null or status = $3)
       order by created_at desc limit 50`,
      [role ?? null, u.id, status ?? null],
    );
    return { offers: await Promise.all(rows.map((o) => offerView(pool, o, u.id))) };
  });

  async function myOffer(c: pg.PoolClient | pg.Pool, id: string, userId: string, lock = false) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Offer not found');
    const o = await maybe(c, `select * from p2p_offers where id = $1 and (lender_id = $2 or borrower_id = $2) ${lock ? 'for update' : ''}`, [id, userId]);
    if (!o) throw notFound('Offer not found');
    return o;
  }

  app.get('/api/p2p/offers/:id', { config: user }, async (req) => {
    const u = me(req);
    const o = await myOffer(pool, (req.params as any).id, u.id);
    return { offer: await offerView(pool, o, u.id) };
  });

  // The borrower accepts: consent + passcode, one posting, the lender's hold is consumed.
  app.post('/api/p2p/offers/:id/accept', { config: kyc }, async (req) => {
    const u = me(req);
    await needEnabled(pool);
    await assertNoWithdrawalHold(pool, u.id);
    const body = parse(
      z.object({
        consent: z.literal(true, { errorMap: () => ({ message: 'Confirm that you have read the terms and agree to repay on these dates.' }) }),
        passcode: z.string({ required_error: 'Enter your passcode' }).regex(/^\d{4}$/, 'Passcode must be 4 digits'),
        toWalletId: z.string().uuid().optional(),
      }),
      req.body,
    );
    const id = (req.params as any).id;
    // Look first (and expire if the time is up) so a stale offer doesn't cost a passcode try.
    const pre = await myOffer(pool, id, u.id);
    if (pre.borrower_id !== u.id) throw forbidden('Only the person offered the loan can accept it.');
    if (pre.status === 'offered' && new Date(pre.expires_at) <= new Date((await one(pool, `select app_now() as n`)).n)) {
      await expireP2pOffers();
      throw conflict('OFFER_EXPIRED', 'This offer has expired.');
    }
    if (pre.status !== 'offered') throw conflict('OFFER_CLOSED', `This offer is already ${pre.status}.`);
    await checkPasscode(u.id, body.passcode);

    return tx(u.id, async (c) => {
      const o = await myOffer(c, id, u.id, true);
      if (o.status !== 'offered') throw conflict('OFFER_CLOSED', `This offer is already ${o.status}.`);
      if (new Date(o.expires_at) <= new Date((await one(c, `select app_now() as n`)).n)) throw conflict('OFFER_EXPIRED', 'This offer has expired.');
      // Both sides must still be verified at the moment the money moves.
      const kycs = await q(c, `select id, kyc_status from users where id = any($1::uuid[])`, [[o.lender_id, o.borrower_id]]);
      if (kycs.some((k) => k.kyc_status !== 'verified')) throw conflict('NOT_VERIFIED', 'Both people must have a verified identity.');
      const to = await resolveWallet(c, u.id, body.toWalletId);
      await q(c, `select id from accounts where id = any($1::uuid[]) order by id for update`, [[o.from_account_id, to]]);
      const today = await nairobiToday(c);
      const terms = offerTerms(o);
      const sched = buildP2pSchedule(terms, today);
      const [lender, borrower] = [await one(c, `select full_name from users where id = $1`, [o.lender_id]), await one(c, `select full_name from users where id = $1`, [o.borrower_id])];
      const txnId = await post(c, {
        kind: 'p2p_loan_disbursement',
        key: `p2p-loan:${o.id}`,
        description: `Loan from ${lender.full_name} to ${borrower.full_name}`,
        userId: o.lender_id,
        externalRef: o.ref,
        lines: [
          { accountId: o.from_account_id, amount: -terms.principal },
          { accountId: to, amount: terms.principal },
        ],
      });
      await closeReservation(c, o.reservation_id, 'consumed');
      await q(c, `update p2p_offers set status = 'accepted', decided_at = app_now() where id = $1`, [o.id]);
      const loan = await one(
        c,
        `insert into p2p_loans (offer_id, lender_id, borrower_id, lender_account_id, borrower_account_id, principal, interest_total, late_fee_bps, disbursed_txn_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
        [o.id, o.lender_id, o.borrower_id, o.from_account_id, to, terms.principal, sched.interest, terms.lateFeeBps, txnId],
      );
      for (const r of sched.schedule) await q(c, `insert into p2p_installments (loan_id, n, due_date, amount_due) values ($1,$2,$3,$4)`, [loan.id, r.n, r.dueDate, r.amount]);
      await notify(c, [o.borrower_id], { kind: 'p2p', title: 'Loan received', body: `${kes(terms.principal)} from ${lender.full_name} is in your wallet. You will repay ${kes(sched.total)}; the first payment is due ${sched.schedule[0]!.dueDate}.`, link: `/loans/p2p/${loan.id}`, dedupeKey: `p2p-accepted-b:${o.id}` });
      await notify(c, [o.lender_id], { kind: 'p2p', title: 'Loan accepted', body: `${borrower.full_name} accepted your ${kes(terms.principal)} loan. They will repay ${kes(sched.total)} by ${sched.lastDue}.`, link: `/loans/p2p/${loan.id}`, dedupeKey: `p2p-accepted-l:${o.id}` });
      await evaluateMonitoring(c, txnId);
      const bal = await availability(c, to);
      return { loan: await loanView(c, loan, u.id), message: `${kes(terms.principal)} is in your wallet.`, walletBalance: Number(bal.available) };
    });
  });

  app.post('/api/p2p/offers/:id/decline', { config: user }, async (req) => {
    const u = me(req);
    const { reason } = parse(z.object({ reason: z.string().trim().max(200).optional() }), req.body ?? {});
    return tx(u.id, async (c) => {
      const o = await myOffer(c, (req.params as any).id, u.id, true);
      if (o.borrower_id !== u.id) throw forbidden('Only the person offered the loan can decline it.');
      if (o.status !== 'offered') throw conflict('OFFER_CLOSED', `This offer is already ${o.status}.`);
      await closeOffer(c, o, 'declined', reason);
      const borrower = await one(c, `select full_name from users where id = $1`, [u.id]);
      await notify(c, [o.lender_id], { kind: 'p2p', title: 'Loan offer declined', body: `${borrower.full_name} declined your ${kes(Number(o.principal))} offer${reason ? `: "${reason}"` : ''}. The money is available in your wallet again.`, link: '/loans', dedupeKey: `p2p-declined:${o.id}` });
      return { offer: await offerView(c, { ...o, status: 'declined', decline_reason: reason ?? null }, u.id), message: 'Offer declined.' };
    });
  });

  app.post('/api/p2p/offers/:id/withdraw', { config: user }, async (req) => {
    const u = me(req);
    return tx(u.id, async (c) => {
      const o = await myOffer(c, (req.params as any).id, u.id, true);
      if (o.lender_id !== u.id) throw forbidden('Only the lender can withdraw an offer.');
      if (o.status !== 'offered') throw conflict('OFFER_CLOSED', `This offer is already ${o.status}.`);
      await closeOffer(c, o, 'withdrawn');
      const lender = await one(c, `select full_name from users where id = $1`, [u.id]);
      await notify(c, [o.borrower_id], { kind: 'p2p', title: 'Loan offer withdrawn', body: `${lender.full_name} withdrew their ${kes(Number(o.principal))} loan offer.`, link: '/loans', dedupeKey: `p2p-withdrawn:${o.id}` });
      return { offer: await offerView(c, { ...o, status: 'withdrawn' }, u.id), message: 'Offer withdrawn. Your money is available again.' };
    });
  });

  app.get('/api/p2p/loans', { config: user }, async (req) => {
    const u = me(req);
    const { role } = parse(z.object({ role: z.enum(['given', 'taken']).optional() }), req.query);
    const rows = await q(
      pool,
      `select * from p2p_loans where (($1::text is null or $1 = 'given') and lender_id = $2) or (($1::text is null or $1 = 'taken') and borrower_id = $2) order by disbursed_at desc limit 100`,
      [role ?? null, u.id],
    );
    return { loans: await Promise.all(rows.map((l) => loanView(pool, l, u.id))) };
  });

  async function myLoan(c: pg.PoolClient | pg.Pool, id: string, userId: string, lock = false) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Loan not found');
    const l = await maybe(c, `select * from p2p_loans where id = $1 and (lender_id = $2 or borrower_id = $2) ${lock ? 'for update' : ''}`, [id, userId]);
    if (!l) throw notFound('Loan not found');
    return l;
  }

  app.get('/api/p2p/loans/:id', { config: user }, async (req) => {
    const u = me(req);
    return { loan: await loanView(pool, await myLoan(pool, (req.params as any).id, u.id), u.id) };
  });

  // Repay (borrower -> lender), in full or part, oldest instalment first. Idempotent on the key.
  app.post('/api/p2p/loans/:id/repay', { config: kyc }, async (req) => {
    const u = me(req);
    await assertNoWithdrawalHold(pool, u.id);
    const body = parse(
      z.object({
        amount: kesAmount(1, 10_000_000),
        fromWalletId: z.string().uuid().optional(),
        passcode: z.string({ required_error: 'Enter your passcode' }).regex(/^\d{4}$/, 'Passcode must be 4 digits'),
        idempotencyKey: z.string().trim().min(8).max(64),
      }),
      req.body,
    );
    const id = (req.params as any).id;
    const pre = await myLoan(pool, id, u.id);
    if (pre.borrower_id !== u.id) throw forbidden('Only the borrower repays the loan.');
    const key = `p2p-repay:${id}:${body.idempotencyKey}`;
    const done = await maybe(pool, `select id from ledger_transactions where idempotency_key = $1`, [key]);
    if (done) return { loan: await loanView(pool, pre, u.id), duplicate: true, message: 'This payment was already made.' };
    await checkPasscode(u.id, body.passcode);

    return tx(u.id, async (c) => {
      await q(c, `select pg_advisory_xact_lock(hashtext($1))`, [`send:${u.id}`]);
      const l = await myLoan(c, id, u.id, true);
      const again = await maybe(c, `select id from ledger_transactions where idempotency_key = $1`, [key]);
      if (again) return { loan: await loanView(c, l, u.id), duplicate: true, message: 'This payment was already made.' };
      if (l.status !== 'active') throw conflict('LOAN_REPAID', 'This loan is already repaid.');
      const insts = await q(c, `select * from p2p_installments where loan_id = $1 and amount_due + late_fee > amount_paid order by n for update`, [id]);
      const remaining = insts.reduce((s, i) => s + Number(i.amount_due) + Number(i.late_fee) - Number(i.amount_paid), 0);
      if (body.amount > remaining) throw conflict('OVERPAYMENT', `You only owe ${kes(remaining)}.`);
      const from = await resolveWallet(c, u.id, body.fromWalletId);
      await q(c, `select id from accounts where id = any($1::uuid[]) order by id for update`, [[from, l.lender_account_id]]);
      const bal = await availability(c, from);
      if (body.amount > Number(bal.available)) throw conflict('INSUFFICIENT_FUNDS', `You have ${kes(Number(bal.available))} in that wallet.`);
      // Money goes to the lender's Main wallet (their chosen disbursement wallet may since have closed).
      const [lender, borrower] = [await one(c, `select full_name from users where id = $1`, [l.lender_id]), await one(c, `select full_name from users where id = $1`, [l.borrower_id])];
      const toLender = await resolveWallet(c, l.lender_id, null);
      const txnId = await post(c, {
        kind: 'p2p_loan_repayment',
        key,
        description: `Loan repayment from ${borrower.full_name} to ${lender.full_name}`,
        userId: u.id,
        lines: [
          { accountId: from, amount: -body.amount },
          { accountId: toLender, amount: body.amount },
        ],
      });
      await q(c, `insert into p2p_payments (loan_id, amount, ledger_txn_id) values ($1,$2,$3)`, [id, body.amount, txnId]);
      let left = body.amount;
      for (const i of insts) {
        if (left <= 0) break;
        const owed = Number(i.amount_due) + Number(i.late_fee) - Number(i.amount_paid);
        const take = Math.min(left, owed);
        await q(c, `update p2p_installments set amount_paid = amount_paid + $2, paid_at = case when amount_due + late_fee <= amount_paid + $2 then app_now() else paid_at end where id = $1`, [i.id, take]);
        left -= take;
      }
      const stillOwed = remaining - body.amount;
      const today = await nairobiToday(c);
      const stillOverdue = stillOwed > 0 && !!(await maybe(c, `select 1 from p2p_installments where loan_id = $1 and amount_due + late_fee > amount_paid and due_date < $2::date`, [id, today]));
      await q(c, `update p2p_loans set status = $2, overdue_flag = $3, repaid_at = case when $2 = 'repaid' then app_now() else repaid_at end where id = $1`, [id, stillOwed === 0 ? 'repaid' : 'active', stillOverdue]);
      await notify(c, [l.lender_id], { kind: 'p2p', title: `${kes(body.amount)} repaid`, body: `${borrower.full_name} paid ${kes(body.amount)} on their loan.${stillOwed === 0 ? ' The loan is fully repaid.' : ` ${kes(stillOwed)} remains.`}`, link: `/loans/p2p/${id}`, dedupeKey: `p2p-paid-l:${txnId}` });
      await notify(c, [l.borrower_id], { kind: 'p2p', title: stillOwed === 0 ? 'Loan repaid' : 'Payment received', body: stillOwed === 0 ? `You have fully repaid ${lender.full_name}. Thank you.` : `You paid ${kes(body.amount)} to ${lender.full_name}. ${kes(stillOwed)} remains.`, link: `/loans/p2p/${id}`, dedupeKey: `p2p-paid-b:${txnId}` });
      await evaluateMonitoring(c, txnId);
      return { loan: await loanView(c, await myLoan(c, id, u.id), u.id), duplicate: false, message: stillOwed === 0 ? 'Loan fully repaid.' : `${kes(body.amount)} paid. ${kes(stillOwed)} to go.` };
    });
  });

  // The lender nudges the borrower: polite SMS + in-app, at most once a day.
  app.post('/api/p2p/loans/:id/remind', { config: user }, async (req) => {
    const u = me(req);
    return tx(u.id, async (c) => {
      const l = await myLoan(c, (req.params as any).id, u.id, true);
      if (l.lender_id !== u.id) throw forbidden('Only the lender can send a reminder.');
      if (l.status !== 'active') throw conflict('LOAN_REPAID', 'This loan is already repaid.');
      const today = await nairobiToday(c);
      const row = await maybe(c, `insert into p2p_reminders (loan_id, day, sent_by) values ($1,$2::date,$3) on conflict do nothing returning loan_id`, [l.id, today, u.id]);
      if (!row) throw conflict('ALREADY_REMINDED', 'You already sent a reminder today.');
      const lender = await one(c, `select full_name from users where id = $1`, [u.id]);
      const view = await loanView(c, l, l.borrower_id);
      await notify(c, [l.borrower_id], { kind: 'p2p', title: 'A reminder about your loan', body: `${lender.full_name} sent a friendly reminder: ${kes(view.owedNow || view.nextPayment?.amount || view.remaining)} on your loan ${view.owedNow ? 'is overdue' : `is due ${view.nextPayment?.dueDate ?? 'soon'}`}.`, link: `/loans/p2p/${l.id}`, dedupeKey: `p2p-nudge:${l.id}:${today}` });
      return { sent: true, message: 'Reminder sent.' };
    });
  });
}
