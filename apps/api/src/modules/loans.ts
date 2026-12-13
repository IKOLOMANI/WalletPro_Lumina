import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { maybe, one, pool, q, today, tx } from '../db.js';
import { AppError, bad, conflict, forbidden, me, notFound, parse } from '../http.js';
import { availability, kes, post, systemAccount } from '../ledger.js';
import { kesAmount } from '../money.js';
import { initiateStk, onStkSuccess } from '../mpesa.js';
import { notify, notifyGroup, officialIds } from '../notify.js';
import { closeIfDecided, onProposalDecided } from '../proposals.js';
import { requireMember, requireOfficial } from './groups.js';
import { createOutflow, onOutflowExecuted } from './outflows.js';

// ---------------- Schedules (BL-064) ----------------

export type Installment = { n: number; due_date: string; principal_due: number; interest_due: number };

function addMonths(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Flat: interest on the original principal. Reducing: equal instalments, interest on the remaining balance. */
export function buildSchedule(principal: number, annualRateBps: number, termMonths: number, method: 'flat' | 'reducing', startDate: string): Installment[] {
  const out: Installment[] = [];
  const monthly = annualRateBps / 10000 / 12;
  if (method === 'flat') {
    const totalInterest = Math.round(principal * monthly * termMonths);
    const p = Math.floor(principal / termMonths);
    const i = Math.floor(totalInterest / termMonths);
    for (let n = 1; n <= termMonths; n++) {
      const last = n === termMonths;
      out.push({
        n,
        due_date: addMonths(startDate, n),
        principal_due: last ? principal - p * (termMonths - 1) : p,
        interest_due: last ? totalInterest - i * (termMonths - 1) : i,
      });
    }
    return out;
  }
  const emi = monthly === 0 ? principal / termMonths : (principal * monthly) / (1 - Math.pow(1 + monthly, -termMonths));
  let balance = principal;
  for (let n = 1; n <= termMonths; n++) {
    const interest = Math.round(balance * monthly);
    const last = n === termMonths;
    const princ = last ? balance : Math.min(balance, Math.round(emi) - interest);
    out.push({ n, due_date: addMonths(startDate, n), principal_due: princ, interest_due: interest });
    balance -= princ;
  }
  return out;
}

// ---------------- Eligibility (BL-061) ----------------

type Check = { rule: string; ok: boolean; message: string };

export async function loanCaps(c: pg.PoolClient | pg.Pool) {
  return (await one(c, `select value from platform_settings where key = 'loan_caps'`)).value as { max_annual_rate_bps: number; max_term_months: number; max_penalty_monthly_bps: number };
}

export async function eligibility(c: pg.PoolClient | pg.Pool, groupId: string, userId: string, amount: number, termMonths: number) {
  const g = await one(c, `select * from groups where id = $1`, [groupId]);
  const rules = await one(c, `select * from group_loan_rules where group_id = $1`, [groupId]);
  const bal = await availability(c as pg.PoolClient, g.wallet_account_id);
  const committed = await one(
    c,
    `select coalesce(sum(case when l.status = 'active' then (select coalesce(sum(i.principal_due - i.principal_paid),0) from loan_installments i where i.loan_id = l.id) else l.principal end),0)::bigint as total
       from loans l where l.group_id = $1 and l.status in ('voting','awaiting_release','active')`,
    [groupId],
  );
  // The cap compares all loans (outstanding + in progress + this one) with half the free balance plus
  // what is already lent out, so repaid money can be lent again.
  const lendable = Math.floor((bal.available + committed.total) / 2) - committed.total;
  const flagged = await one(c, `select count(*)::int as n from loans where borrower_id = $1 and overdue_flag`, [userId]);
  const open = await one(c, `select count(*)::int as n from loans where borrower_id = $1 and group_id = $2 and status in ('voting','awaiting_release','active')`, [userId, groupId]);
  const checks: Check[] = [
    { rule: 'GROUP_ACTIVE', ok: g.status === 'active', message: 'The group must be Active (all three officials accepted).' },
    { rule: 'NO_OVERDUE_LOANS', ok: flagged.n === 0, message: 'You have a loan more than 30 days overdue. Clear the arrears first.' },
    { rule: 'ONE_LOAN_PER_GROUP', ok: open.n === 0, message: 'You already have a loan in progress or outstanding in this group.' },
    { rule: 'TERM_WITHIN_RULES', ok: termMonths >= 1 && termMonths <= rules.max_term_months, message: `The group allows terms of 1 to ${rules.max_term_months} months.` },
    {
      rule: 'WITHIN_50_PERCENT_OF_FREE_BALANCE',
      ok: amount <= lendable,
      message: lendable > 0
        ? `Total group lending is capped at 50% of the free balance. The most you can borrow right now is ${kes(lendable)}.`
        : 'Total group lending is capped at 50% of the free balance, and that limit has been reached.',
    },
  ];
  return { eligible: checks.every((c) => c.ok), checks, lendable: Math.max(0, lendable), rules };
}

export async function loanTotals(c: pg.PoolClient | pg.Pool, loanId: string) {
  return one(
    c,
    `select coalesce(sum(principal_due - principal_paid),0)::bigint as principal,
            coalesce(sum(interest_due - interest_paid),0)::bigint as interest,
            coalesce(sum(penalty_due - penalty_paid),0)::bigint as penalty,
            coalesce(sum(case when due_date < (app_now() at time zone 'Africa/Nairobi')::date
                     then principal_due - principal_paid + interest_due - interest_paid + penalty_due - penalty_paid else 0 end),0)::bigint as arrears,
            min(case when principal_due + interest_due + penalty_due > principal_paid + interest_paid + penalty_paid then due_date end)::text as next_due
       from loan_installments where loan_id = $1`,
    [loanId],
  );
}

// ---------------- Repayment allocation (BL-065) ----------------

/**
 * Allocate a payment: every outstanding penalty first, then instalment by instalment (oldest
 * first) interest before principal. Future interest is never collected ahead of current principal.
 */
export async function allocateRepayment(c: pg.PoolClient, loanId: string, amount: number, source: 'mpesa' | 'savings_offset', ledgerTxnId: string) {
  const inst = await q(c, `select * from loan_installments where loan_id = $1 order by n for update`, [loanId]);
  let left = amount;
  const parts = { penalty: 0, interest: 0, principal: 0 };
  const take = async (i: any, part: keyof typeof parts, dueCol: string, paidCol: string) => {
    const owed = i[dueCol] - i[paidCol];
    if (owed <= 0 || left <= 0) return;
    const pay = Math.min(owed, left);
    i[paidCol] += pay;
    left -= pay;
    parts[part] += pay;
    await q(c, `update loan_installments set ${paidCol} = $3 where loan_id = $1 and n = $2`, [loanId, i.n, i[paidCol]]);
  };
  for (const i of inst) await take(i, 'penalty', 'penalty_due', 'penalty_paid');
  for (const i of inst) {
    await take(i, 'interest', 'interest_due', 'interest_paid');
    await take(i, 'principal', 'principal_due', 'principal_paid');
  }
  if (left > 0) throw new AppError(409, 'OVERPAYMENT', 'Payment is more than the amount owed.');
  await q(
    c,
    `insert into loan_repayments (loan_id, amount, penalty_part, interest_part, principal_part, source, ledger_txn_id) values ($1,$2,$3,$4,$5,$6,$7)`,
    [loanId, amount, parts.penalty, parts.interest, parts.principal, source, ledgerTxnId],
  );
  await refreshLoanStatus(c, loanId);
  return parts;
}

/** BL-067: flag loans more than 30 days overdue; clear the flag once arrears are paid. */
export async function refreshLoanStatus(c: pg.PoolClient, loanId: string) {
  const l = await one(c, `select l.*, g.name as group_name, u.full_name as borrower_name from loans l join groups g on g.id = l.group_id join users u on u.id = l.borrower_id where l.id = $1 for update of l`, [loanId]);
  const t = await loanTotals(c, loanId);
  if (t.principal + t.interest + t.penalty === 0 && l.status === 'active') {
    await q(c, `update loans set status = 'repaid', overdue_flag = false where id = $1`, [loanId]);
    await notify(c, [l.borrower_id, ...(await officialIds(c, l.group_id))], { kind: 'loan', title: 'Loan fully repaid', body: `${l.borrower_name}'s ${kes(l.principal)} loan from ${l.group_name} is fully repaid.`, link: `/loans/${loanId}` });
    return;
  }
  const oldest = await one(
    c,
    `select (app_now() at time zone 'Africa/Nairobi')::date - min(due_date) as days from loan_installments
      where loan_id = $1 and due_date < (app_now() at time zone 'Africa/Nairobi')::date
        and principal_due + interest_due + penalty_due > principal_paid + interest_paid + penalty_paid`,
    [loanId],
  );
  const shouldFlag = (oldest.days ?? 0) > 30;
  if (shouldFlag && !l.overdue_flag) {
    await q(c, `update loans set overdue_flag = true where id = $1`, [loanId]);
    await notify(c, await officialIds(c, l.group_id), { kind: 'loan_overdue', title: 'Loan more than 30 days overdue', body: `${l.borrower_name}'s loan is ${oldest.days} days overdue (arrears ${kes(t.arrears)}). They can't take new loans until it is cleared.`, link: `/loans/${loanId}` });
    await notify(c, [l.borrower_id], { kind: 'loan_overdue', title: 'Your loan is overdue', body: `Your loan is ${oldest.days} days overdue. Pay ${kes(t.arrears)} to clear the arrears.`, link: `/loans/${loanId}` });
  } else if (!shouldFlag && l.overdue_flag && t.arrears === 0) {
    await q(c, `update loans set overdue_flag = false where id = $1`, [loanId]);
    await notify(c, [l.borrower_id, ...(await officialIds(c, l.group_id))], { kind: 'loan', title: 'Arrears cleared', body: `${l.borrower_name}'s loan is back on schedule.`, link: `/loans/${loanId}` });
  }
}

// Repayment confirmed by M-Pesa: money returns to the group pool, then is allocated.
onStkSuccess('loan_repayment', async (c, stk, receipt) => {
  const l = await one(c, `select l.*, g.wallet_account_id, g.name as group_name from loans l join groups g on g.id = l.group_id where l.id = $1`, [stk.loan_id]);
  const txnId = await post(c, {
    kind: 'loan_repayment',
    key: `stk:${stk.checkout_request_id}`,
    description: `Loan repayment`,
    groupId: l.group_id,
    userId: stk.user_id,
    externalRef: receipt,
    lines: [
      { accountId: await systemAccount(c, 'MPESA_FLOAT'), amount: -stk.amount },
      { accountId: l.wallet_account_id, amount: stk.amount },
    ],
  });
  const parts = await allocateRepayment(c, l.id, stk.amount, 'mpesa', txnId);
  await notify(c, [stk.user_id], { kind: 'loan', title: `${kes(stk.amount)} repaid`, body: `Applied to penalties ${kes(parts.penalty)}, interest ${kes(parts.interest)}, principal ${kes(parts.principal)}. Ref ${receipt}.`, link: `/loans/${l.id}` });
  return txnId;
});

// Vote result (BL-062): a pass sends the loan to the officials for release (BL-063).
onProposalDecided('loan', async (c, p, passed) => {
  const l = await one(c, `select l.*, u.full_name from loans l join users u on u.id = l.borrower_id where l.id = $1`, [p.loan_id]);
  if (!passed) {
    await q(c, `update loans set status = 'vote_failed' where id = $1`, [l.id]);
    await notifyGroup(c, l.group_id, { kind: 'loan', title: 'Loan vote did not pass', body: `${l.full_name}'s request for ${kes(l.principal)} did not get quorum and a majority.`, link: `/groups/${l.group_id}/votes` });
    return;
  }
  await q(c, `savepoint loan_release`);
  try {
    const r = await createOutflow(c, {
      groupId: l.group_id, createdBy: l.borrower_id, kind: 'loan_disbursement', amount: l.principal,
      reason: `Loan: ${l.purpose}`, recipientUserId: l.borrower_id, loanId: l.id,
    });
    await q(c, `release savepoint loan_release`);
    await q(c, `update loans set status = 'awaiting_release', outflow_request_id = $2 where id = $1`, [l.id, r.id]);
    await notifyGroup(c, l.group_id, { kind: 'loan', title: 'Loan approved by members', body: `${l.full_name}'s ${kes(l.principal)} loan passed the vote and now needs release by all three officials.`, link: `/approvals` });
  } catch (e: any) {
    await q(c, `rollback to savepoint loan_release`);
    await q(c, `update loans set status = 'release_rejected' where id = $1`, [l.id]);
    await notifyGroup(c, l.group_id, { kind: 'loan', title: 'Loan could not be released', body: `${l.full_name}'s loan passed the vote but can't be released: ${e.message}`, link: `/groups/${l.group_id}` });
  }
});

// Officials released the funds: activate the loan and build the schedule.
onOutflowExecuted('loan_disbursement', async (c, r) => {
  const l = await one(c, `select * from loans where id = $1 for update`, [r.loan_id]);
  const start = await today(c);
  const schedule = buildSchedule(l.principal, l.annual_rate_bps, l.term_months, l.method, start);
  for (const i of schedule) {
    await q(c, `insert into loan_installments (loan_id, n, due_date, principal_due, interest_due) values ($1,$2,$3,$4,$5)`, [l.id, i.n, i.due_date, i.principal_due, i.interest_due]);
  }
  await q(c, `update loans set status = 'active', disbursed_at = app_now() where id = $1`, [l.id]);
  await notify(c, [l.borrower_id], { kind: 'loan', title: `${kes(l.principal)} loan disbursed`, body: `The money is in your WalletPro wallet. First repayment of ${kes(schedule[0].principal_due + schedule[0].interest_due)} is due ${schedule[0].due_date}.`, link: `/loans/${l.id}` });
});

export async function loanDetail(c: pg.PoolClient | pg.Pool, loanId: string) {
  const l = await maybe(
    c,
    `select l.*, g.name as group_name, u.full_name as borrower_name, p.status as vote_status, p.closes_at as vote_closes_at, p.result as vote_result
       from loans l join groups g on g.id = l.group_id join users u on u.id = l.borrower_id left join proposals p on p.id = l.proposal_id where l.id = $1`,
    [loanId],
  );
  if (!l) return null;
  const schedule = await q(c, `select *, due_date < (app_now() at time zone 'Africa/Nairobi')::date as past_due from loan_installments where loan_id = $1 order by n`, [loanId]);
  const repayments = await q(c, `select * from loan_repayments where loan_id = $1 order by created_at`, [loanId]);
  const totals = schedule.length ? await loanTotals(c, loanId) : null;
  return {
    loan: l,
    schedule: schedule.map((i) => {
      const due = i.principal_due + i.interest_due + i.penalty_due;
      const paid = i.principal_paid + i.interest_paid + i.penalty_paid;
      return { ...i, total_due: due, total_paid: paid, status: paid >= due ? 'paid' : i.past_due ? 'overdue' : paid > 0 ? 'part_paid' : 'upcoming' };
    }),
    repayments,
    totals,
  };
}

export default async function loanRoutes(app: FastifyInstance) {
  const kyc = { policy: { auth: 'user', kyc: true } as const };

  // BL-060: officials set loan rules within the platform caps.
  app.put('/api/groups/:id/loan-rules', { config: kyc }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const body = parse(
      z.object({ annualRatePct: z.number().min(0), method: z.enum(['flat', 'reducing']), maxTermMonths: z.number().int().min(1), penaltyMonthlyPct: z.number().min(0) }),
      req.body,
    );
    return tx(u.id, async (c) => {
      await requireMember(c, groupId, u.id);
      await requireOfficial(c, groupId, u.id);
      const caps = await loanCaps(c);
      const rate = Math.round(body.annualRatePct * 100);
      const penalty = Math.round(body.penaltyMonthlyPct * 100);
      const errors = [
        rate > caps.max_annual_rate_bps && `Interest can't exceed ${caps.max_annual_rate_bps / 100}% a year.`,
        body.maxTermMonths > caps.max_term_months && `Terms can't exceed ${caps.max_term_months} months.`,
        penalty > caps.max_penalty_monthly_bps && `Penalties can't exceed ${caps.max_penalty_monthly_bps / 100}% a month.`,
      ].filter(Boolean);
      if (errors.length) throw bad('OUTSIDE_PLATFORM_CAPS', errors.join(' '), errors);
      await q(
        c,
        `update group_loan_rules set annual_rate_bps = $2, method = $3, max_term_months = $4, penalty_monthly_bps = $5, updated_by = $6, updated_at = app_now() where group_id = $1`,
        [groupId, rate, body.method, body.maxTermMonths, penalty, u.id],
      );
      return { ok: true };
    });
  });

  app.get('/api/groups/:id/loans/quote', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const query = parse(z.object({ amount: z.coerce.number().pipe(kesAmount(100, 5_000_000)), term: z.coerce.number().int().min(1).max(60) }), req.query);
    await requireMember(pool, groupId, u.id);
    const e = await eligibility(pool, groupId, u.id, query.amount, query.term);
    const schedule = buildSchedule(query.amount, e.rules.annual_rate_bps, query.term, e.rules.method, await today(pool));
    const interest = schedule.reduce((s, i) => s + i.interest_due, 0);
    return { ...e, schedule, totalInterest: interest, totalRepayable: query.amount + interest };
  });

  app.post('/api/groups/:id/loans', { config: kyc }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const body = parse(
      z.object({ amount: kesAmount(100, 5_000_000), termMonths: z.number().int().min(1).max(60), purpose: z.string().trim().min(3).max(200), offsetConsent: z.boolean() }),
      req.body,
    );
    return tx(u.id, async (c) => {
      await requireMember(c, groupId, u.id);
      await one(c, `select id from groups where id = $1 for update`, [groupId]); // serialise applications per group
      const e = await eligibility(c, groupId, u.id, body.amount, body.termMonths);
      if (!e.eligible) {
        const failed = e.checks.filter((x) => !x.ok);
        throw new AppError(409, 'NOT_ELIGIBLE', failed.map((f) => f.message).join(' '), failed);
      }
      const ttl = Number((await one(c, `select value from platform_settings where key = 'vote_ttl_hours'`)).value);
      const loan = await one(
        c,
        `insert into loans (group_id, borrower_id, principal, annual_rate_bps, method, term_months, penalty_monthly_bps, purpose, offset_consent)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
        [groupId, u.id, body.amount, e.rules.annual_rate_bps, e.rules.method, body.termMonths, e.rules.penalty_monthly_bps, body.purpose, body.offsetConsent],
      );
      const p = await one(
        c,
        `insert into proposals (group_id, kind, subject_user_id, loan_id, created_by, closes_at) values ($1,'loan',$2,$3,$2, app_now() + make_interval(hours => $4)) returning id`,
        [groupId, u.id, loan.id, ttl],
      );
      await q(c, `update loans set proposal_id = $2 where id = $1`, [loan.id, p.id]);
      await notifyGroup(c, groupId, { kind: 'loan_vote', title: 'Vote on a loan', body: `${u.full_name} asked to borrow ${kes(body.amount)} over ${body.termMonths} months for "${body.purpose}". Vote within ${ttl} hours.`, link: `/groups/${groupId}/votes` }, u.id);
      // A one-member group (other than the borrower) resolves immediately on the rules.
      await closeIfDecided(c, p.id);
      return { id: loan.id };
    });
  });

  app.get('/api/loans', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const ids = await q(pool, `select id from loans where borrower_id = $1 order by created_at desc`, [u.id]);
    const items = [];
    for (const { id } of ids) items.push(await loanDetail(pool, id));
    return { items };
  });

  app.get('/api/groups/:id/loans', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    await requireMember(pool, groupId, u.id);
    const items = await q(
      pool,
      `select l.id, l.principal, l.status, l.term_months, l.purpose, l.overdue_flag, l.created_at, u.full_name as borrower_name,
              (select coalesce(sum(principal_due - principal_paid),0)::bigint from loan_installments i where i.loan_id = l.id) as outstanding
         from loans l join users u on u.id = l.borrower_id where l.group_id = $1 order by l.created_at desc`,
      [groupId],
    );
    return { items };
  });

  app.get('/api/loans/:id', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const d = await loanDetail(pool, (req.params as any).id);
    if (!d) throw notFound('Loan not found');
    await requireMember(pool, d.loan.group_id, u.id).catch(async (e) => {
      if (d.loan.borrower_id !== u.id) throw e; // a borrower who left still sees their loan
    });
    return d;
  });

  app.post('/api/loans/:id/repay', { config: kyc }, async (req) => {
    const u = me(req);
    const { amount } = parse(z.object({ amount: kesAmount(10, 5_000_000) }), req.body);
    return tx(u.id, async (c) => {
      const l = await maybe(c, `select * from loans where id = $1`, [(req.params as any).id]);
      if (!l) throw notFound('Loan not found');
      if (l.borrower_id !== u.id) throw forbidden('Only the borrower can repay this loan.');
      if (l.status !== 'active') throw conflict('NOT_ACTIVE', 'This loan is not active.');
      const t = await loanTotals(c, l.id);
      const owed = t.principal + t.interest + t.penalty;
      if (amount > owed) throw bad('OVERPAYMENT', `You owe ${kes(owed)} in total.`);
      const stk = await initiateStk(c, { userId: u.id, phone: u.phone, amount, purpose: 'loan_repayment', loanId: l.id, groupId: l.group_id });
      return { checkout: stk, message: `Check your phone and enter your M-Pesa PIN to repay ${kes(amount)}.` };
    });
  });
}

// ---------------- Jobs ----------------

/** Penalty when an instalment goes overdue, and again every 30 days it stays unpaid. */
export async function applyPenalties(): Promise<number> {
  const due = await q(
    pool,
    `select i.loan_id, i.n, i.penalty_periods, l.penalty_monthly_bps,
            (i.principal_due - i.principal_paid + i.interest_due - i.interest_paid) as unpaid,
            ((app_now() at time zone 'Africa/Nairobi')::date - i.due_date) as days
       from loan_installments i join loans l on l.id = i.loan_id
      where l.status = 'active' and i.due_date < (app_now() at time zone 'Africa/Nairobi')::date
        and (i.principal_due - i.principal_paid + i.interest_due - i.interest_paid) > 0`,
  );
  let n = 0;
  for (const d of due) {
    const periods = Math.floor((d.days - 1) / 30) + 1;
    if (periods <= d.penalty_periods) continue;
    const add = Math.round((d.unpaid * d.penalty_monthly_bps) / 10000) * (periods - d.penalty_periods);
    await q(pool, `update loan_installments set penalty_due = penalty_due + $3, penalty_periods = $4 where loan_id = $1 and n = $2`, [d.loan_id, d.n, add, periods]);
    n++;
  }
  return n;
}

/** BL-066: reminders 3 days before, on, and 3 days after each due date. */
export async function sendLoanReminders(): Promise<number> {
  const rows = await q(
    pool,
    `select i.*, l.borrower_id, l.id as loan_id, g.name as group_name,
            (i.principal_due + i.interest_due + i.penalty_due - i.principal_paid - i.interest_paid - i.penalty_paid) as owed,
            (app_now() at time zone 'Africa/Nairobi')::date as today
       from loan_installments i join loans l on l.id = i.loan_id join groups g on g.id = l.group_id
      where l.status = 'active' and (i.principal_due + i.interest_due + i.penalty_due) > (i.principal_paid + i.interest_paid + i.penalty_paid)
        and i.due_date - 3 <= (app_now() at time zone 'Africa/Nairobi')::date`,
  );
  let sent = 0;
  for (const r of rows) {
    const today = new Date(r.today);
    const due = new Date(r.due_date);
    const days = Math.round((today.getTime() - due.getTime()) / 86400000);
    const stages: [string, number, string][] = [
      ['before', -3, `Your loan instalment of ${kes(r.owed)} to ${r.group_name} is due in 3 days (${r.due_date}).`],
      ['due', 0, `Your loan instalment of ${kes(r.owed)} to ${r.group_name} is due today.`],
      ['after', 3, `Your loan instalment of ${kes(r.owed)} to ${r.group_name} is 3 days overdue. Penalties apply.`],
    ];
    for (const [stage, offset, body] of stages) {
      if (days < offset) continue;
      // Only the latest applicable stage is sent if the job catches up after a gap.
      const next = stages.find(([, o]) => o > offset && days >= o);
      if (next) continue;
      await tx(null, (c) => notify(c, [r.borrower_id], { kind: 'loan_reminder', title: stage === 'after' ? 'Loan payment overdue' : 'Loan payment reminder', body, link: `/loans/${r.loan_id}`, dedupeKey: `loanrem:${r.loan_id}:${r.n}:${stage}` }));
      sent++;
    }
  }
  return sent;
}

/** BL-067 + BL-068: refresh overdue flags, then offset from savings only where the borrower consented. */
export async function overdueAndOffset(): Promise<{ flagged: number; offsets: number }> {
  const active = await q(pool, `select id from loans where status = 'active'`);
  for (const { id } of active) await tx(null, (c) => refreshLoanStatus(c, id));
  const flagged = await q(pool, `select l.*, g.wallet_account_id from loans l join groups g on g.id = l.group_id where l.status = 'active' and l.overdue_flag and l.offset_consent`);
  let offsets = 0;
  for (const l of flagged) {
    await tx(null, async (c) => {
      const t = await loanTotals(c, l.id);
      if (t.arrears <= 0) return;
      const sources = await q(c, `select s.account_id, p.name from savings_accounts s join savings_products p on p.id = s.product_id where s.user_id = $1`, [l.borrower_id]);
      // SCRUM-104: members have no personal savings, so a consented offset may draw on My wallet,
      // but only where the owner has switched this on (platform setting, off by default).
      const fromWallet = await maybe(c, `select value from platform_settings where key = 'loan_offset_from_wallet'`);
      if (fromWallet?.value === true) {
        const w = await maybe(c, `select id from accounts where owner_user_id = $1 and kind = 'personal_wallet'`, [l.borrower_id]);
        if (w) sources.push({ account_id: w.id, name: 'your wallet' });
      }
      let need = t.arrears;
      for (const s of sources) {
        if (need <= 0) break;
        const bal = await availability(c, s.account_id);
        const take = Math.min(need, bal.available);
        if (take <= 0) continue;
        const txnId = await post(c, {
          kind: 'savings_offset',
          key: `offset:${l.id}:${s.account_id}:${await today(c)}`,
          description: s.name === 'your wallet' ? `Wallet offset for overdue loan (consented at application)` : `Savings offset for overdue loan (consented at application)`,
          groupId: l.group_id,
          userId: l.borrower_id,
          lines: [
            { accountId: s.account_id, amount: -take },
            { accountId: l.wallet_account_id, amount: take },
          ],
        });
        await allocateRepayment(c, l.id, take, 'savings_offset', txnId);
        await notify(c, [l.borrower_id, ...(await officialIds(c, l.group_id))], { kind: 'loan', title: s.name === 'your wallet' ? 'Wallet used to clear arrears' : 'Savings used to clear arrears', body: `${kes(take)} was moved from ${s.name} to the overdue loan, as agreed when the loan was taken.`, link: `/loans/${l.id}` });
        need -= take;
        offsets++;
      }
    });
  }
  return { flagged: flagged.length, offsets };
}
