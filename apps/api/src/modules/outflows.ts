import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { maybe, one, pool, q, tx } from '../db.js';
import { bad, conflict, forbidden, me, notFound, parse } from '../http.js';
import { closeReservation, ensurePersonalWallet, kes, post, reserve } from '../ledger.js';
import { SEATS, kesAmount, type Seat } from '../money.js';
import { onPayoutResult, startPayout } from '../mpesa.js';
import { assertPayoutRail } from '../rails.js';
import { evaluateMonitoring } from '../monitoring.js';
import { notify, notifyGroup, officialIds } from '../notify.js';
import { maskPhone, normalisePhone } from '../security.js';
import { allSeatsFilled, requireMember, requireOfficial } from './groups.js';

type Executed = (c: pg.PoolClient, request: any) => Promise<void>;
const executedHooks: Record<string, Executed> = {};
/** Loans register a hook so an approved disbursement activates the loan. */
export function onOutflowExecuted(kind: string, fn: Executed) {
  executedHooks[kind] = fn;
}

export async function approvalTtlHours(c: pg.PoolClient | pg.Pool): Promise<number> {
  return Number((await one(c, `select value from platform_settings where key = 'approval_ttl_hours'`)).value);
}

/**
 * BL-040 + BL-044: checks shared by every outflow, then a reservation so pending
 * requests can't spend the same balance twice.
 */
export async function createOutflow(
  c: pg.PoolClient,
  input: {
    groupId: string; createdBy: string; kind: 'payout_mpesa' | 'payout_bank' | 'member_transfer' | 'loan_disbursement';
    amount: number; reason: string; sourceAccountId?: string; recipientUserId?: string | null; recipientPhone?: string | null;
    bankDetails?: unknown; loanId?: string | null;
  },
) {
  const g = await one(c, `select * from groups where id = $1 for update`, [input.groupId]);
  if (g.status !== 'active') throw conflict('GROUP_NOT_ACTIVE', 'Payouts are blocked until the group is Active.');
  if (!(await allSeatsFilled(c, g.id))) throw conflict('SEAT_VACANT', 'An official seat is vacant. Fill it by member vote before money can leave the group.');
  if (input.amount > g.per_txn_limit) throw conflict('OVER_LIMIT', `The per-transaction limit is ${kes(g.per_txn_limit)}.`);
  const source = input.sourceAccountId ?? g.wallet_account_id;
  const ttl = await approvalTtlHours(c);
  const r = await one(
    c,
    `insert into outflow_requests (group_id, source_account_id, kind, amount, recipient_user_id, recipient_phone, bank_details, reason, loan_id, created_by, expires_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, app_now() + make_interval(hours => $11)) returning *`,
    [g.id, source, input.kind, input.amount, input.recipientUserId ?? null, input.recipientPhone ?? null, input.bankDetails ? JSON.stringify(input.bankDetails) : null, input.reason, input.loanId ?? null, input.createdBy, ttl],
  );
  const resId = await reserve(c, source, input.amount, `outflow:${r.kind}`, r.id);
  await q(c, `update outflow_requests set reservation_id = $2 where id = $1`, [r.id, resId]);
  await notify(c, await officialIds(c, g.id), {
    kind: 'approval_needed',
    title: 'Approval needed',
    body: `${describe(r)} (${kes(r.amount)}) needs your approval within ${ttl} hours.`,
    link: `/approvals`,
  });
  return r;
}

export function describe(r: any): string {
  switch (r.kind) {
    case 'payout_mpesa': return `M-Pesa payout to ${r.recipient_phone ? maskPhone(r.recipient_phone) : 'member'}`;
    case 'payout_bank': return `Bank transfer to ${r.bank_details?.accountName ?? 'account'}`;
    case 'member_transfer': return 'Transfer to a member wallet';
    case 'loan_disbursement': return 'Loan disbursement';
    default: return 'Payout';
  }
}

async function expireIfDue(c: pg.PoolClient, r: any): Promise<boolean> {
  if (r.status !== 'pending' || !r.past_expiry) return false;
  await q(c, `update outflow_requests set status = 'expired', decided_at = app_now() where id = $1`, [r.id]);
  await closeReservation(c, r.reservation_id, 'released');
  if (r.kind === 'loan_disbursement' && r.loan_id) await q(c, `update loans set status = 'release_expired' where id = $1 and status = 'awaiting_release'`, [r.loan_id]);
  await notifyGroup(c, r.group_id, { kind: 'request_expired', title: 'Request expired', body: `${describe(r)} for ${kes(r.amount)} expired without all three approvals. It must be created again.`, link: `/groups/${r.group_id}/requests` });
  return true;
}

/** BL-042: sweep requests older than 72 hours. */
export async function expireOutflows(): Promise<number> {
  const due = await q(pool, `select id from outflow_requests where status = 'pending' and expires_at <= app_now()`);
  for (const d of due) {
    await tx(null, async (c) => {
      const r = await one(c, `select *, expires_at <= app_now() as past_expiry from outflow_requests where id = $1 for update`, [d.id]);
      await expireIfDue(c, r);
    });
  }
  return due.length;
}

/** Runs once the third official approves. */
async function execute(c: pg.PoolClient, r: any, actorId: string) {
  await closeReservation(c, r.reservation_id, 'consumed');
  const g = await one(c, `select name from groups where id = $1`, [r.group_id]);
  if (r.kind === 'payout_mpesa' || r.kind === 'payout_bank') {
    const { ledgerTxnId } = await startPayout(c, {
      requestId: r.id,
      channel: r.kind === 'payout_bank' ? 'bank' : 'mpesa_b2c',
      amount: r.amount,
      destination: r.kind === 'payout_bank' ? r.bank_details.accountNumber : r.recipient_phone,
      fromAccountId: r.source_account_id,
      groupId: r.group_id,
      userId: actorId,
      description: `${describe(r)}: ${r.reason}`,
      kind: 'payout',
    });
    await q(c, `update outflow_requests set status = 'processing', ledger_txn_id = $2 where id = $1`, [r.id, ledgerTxnId]);
    await evaluateMonitoring(c, ledgerTxnId);
    return;
  }
  // Internal moves: group wallet -> member's personal wallet (BL-045) or loan disbursement.
  const dest = await ensurePersonalWallet(c, r.recipient_user_id);
  const who = await one(c, `select full_name from users where id = $1`, [r.recipient_user_id]);
  const txnId = await post(c, {
    kind: r.kind === 'loan_disbursement' ? 'loan_disbursement' : 'member_transfer',
    key: `outflow:${r.id}`,
    description: r.kind === 'loan_disbursement' ? `Loan to ${who.full_name}: ${r.reason}` : `Sent to ${who.full_name}: ${r.reason}`,
    groupId: r.group_id,
    userId: actorId,
    lines: [
      { accountId: r.source_account_id, amount: -r.amount },
      { accountId: dest, amount: r.amount },
    ],
  });
  await q(c, `update outflow_requests set status = 'paid', ledger_txn_id = $2 where id = $1`, [r.id, txnId]);
  if (r.kind === 'member_transfer') {
    await notify(c, [r.recipient_user_id], { kind: 'funds_received', title: `${kes(r.amount)} received`, body: `${g.name} sent ${kes(r.amount)} to your WalletPro wallet: ${r.reason}.`, link: '/money' });
  }
  await executedHooks[r.kind]?.(c, { ...r, ledger_txn_id: txnId });
  await notifyGroup(c, r.group_id, { kind: 'request_completed', title: 'Payment completed', body: `${describe(r)} of ${kes(r.amount)} was completed.`, link: `/groups/${r.group_id}/activity` }, r.recipient_user_id);
}

// Payout results come back asynchronously from the (simulated) partner.
onPayoutResult(async (c, payout, ok) => {
  if (!payout.request_id) return;
  const r = await one(c, `select * from outflow_requests where id = $1 for update`, [payout.request_id]);
  if (ok) {
    await q(c, `update outflow_requests set status = 'paid' where id = $1`, [r.id]);
    await notifyGroup(c, r.group_id, { kind: 'request_completed', title: 'Payout sent', body: `${describe(r)} of ${kes(r.amount)} was sent. Ref ${payout.partner_ref}.`, link: `/groups/${r.group_id}/requests` });
  } else {
    // BL-043: failed payout returns funds to the wallet and shows the reason to members.
    await q(c, `update outflow_requests set status = 'failed', failure_reason = $2 where id = $1`, [r.id, payout.failure_reason]);
    await notifyGroup(c, r.group_id, { kind: 'payout_failed', title: 'Payout failed — funds returned', body: `${describe(r)} of ${kes(r.amount)} failed: ${payout.failure_reason}. The money is back in the group wallet.`, link: `/groups/${r.group_id}/requests` });
  }
});

export async function requestDetail(c: pg.PoolClient | pg.Pool, id: string) {
  const r = await maybe(
    c,
    `select r.*, r.expires_at <= app_now() as past_expiry, u.full_name as created_by_name, ru.full_name as recipient_name,
            g.name as group_name, a.name as source_name, p.status as payout_status, p.partner_ref
       from outflow_requests r join users u on u.id = r.created_by join groups g on g.id = r.group_id
       join accounts a on a.id = r.source_account_id
       left join users ru on ru.id = r.recipient_user_id
       left join payouts p on p.request_id = r.id
      where r.id = $1`,
    [id],
  );
  if (!r) return null;
  const approvals = await q(c, `select a.seat, a.decision, a.reason, a.created_at, u.full_name from approvals a join users u on u.id = a.user_id where a.request_id = $1`, [id]);
  const seats = await q(c, `select s.seat, s.user_id, u.full_name from official_seats s left join users u on u.id = s.user_id where s.group_id = $1`, [r.group_id]);
  return {
    ...r,
    description: describe(r),
    recipient_phone: r.recipient_phone ? maskPhone(r.recipient_phone) : null,
    approvals: SEATS.map((seat) => {
      const a = approvals.find((x) => x.seat === seat);
      const s = seats.find((x) => x.seat === seat);
      return { seat, official: s?.full_name ?? null, official_id: s?.user_id ?? null, decision: a?.decision ?? null, reason: a?.reason ?? null, at: a?.created_at ?? null };
    }),
  };
}

export default async function outflowRoutes(app: FastifyInstance) {
  const kyc = { policy: { auth: 'user', kyc: true } as const };

  app.post('/api/groups/:id/outflows', { config: kyc }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const body = parse(
      z.object({
        kind: z.enum(['payout_mpesa', 'payout_bank', 'member_transfer']),
        amount: kesAmount(10, 1_000_000),
        reason: z.string().trim().min(3, 'Give a reason members will understand').max(200),
        potId: z.string().uuid().optional(),
        recipientPhone: z.string().optional(),
        recipientUserId: z.string().uuid().optional(),
        bank: z.object({ bankName: z.string().min(2), accountNumber: z.string().regex(/^\d{6,16}$/, 'Account number should be 6 to 16 digits'), accountName: z.string().min(2) }).optional(),
      }),
      req.body,
    );
    return tx(u.id, async (c) => {
      await requireMember(c, groupId, u.id);
      await requireOfficial(c, groupId, u.id);
      let sourceAccountId: string | undefined;
      if (body.potId) {
        const pot = await maybe(c, `select account_id from group_pots where id = $1 and group_id = $2`, [body.potId, groupId]);
        if (!pot) throw notFound('Pot not found');
        sourceAccountId = pot.account_id; // BL-054: pot withdrawals need all three approvals too
      }
      let recipientPhone: string | null = null;
      if (body.kind === 'payout_mpesa') {
        recipientPhone = body.recipientPhone ? normalisePhone(body.recipientPhone) : null;
        if (!recipientPhone) throw bad('VALIDATION', 'Enter the M-Pesa number to pay');
      }
      if (body.kind === 'payout_bank' && !body.bank) throw bad('VALIDATION', 'Enter the bank details');
      // Refuse now rather than after three officials approve a payment that cannot be sent.
      if (body.kind === 'payout_mpesa' || body.kind === 'payout_bank') assertPayoutRail(body.kind === 'payout_bank' ? 'bank' : 'mpesa_b2c');
      if (body.kind === 'member_transfer') {
        if (!body.recipientUserId) throw bad('VALIDATION', 'Choose the member to send to');
        await requireMember(c, groupId, body.recipientUserId).catch(() => {
          throw bad('NOT_MEMBER', 'The recipient must be an active member.');
        });
      }
      const r = await createOutflow(c, {
        groupId, createdBy: u.id, kind: body.kind, amount: body.amount, reason: body.reason, sourceAccountId,
        recipientPhone, recipientUserId: body.recipientUserId ?? null, bankDetails: body.bank ?? null,
      });
      return { id: r.id };
    });
  });

  app.get('/api/groups/:id/outflows', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    await requireMember(pool, groupId, u.id);
    const ids = await q(pool, `select id from outflow_requests where group_id = $1 order by created_at desc limit 50`, [groupId]);
    const items = [];
    for (const { id } of ids) items.push(await requestDetail(pool, id));
    return { items };
  });

  // Everything waiting on me as an official, across all my groups (BL-082).
  app.get('/api/approvals', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const ids = await q(
      pool,
      `select r.id from outflow_requests r join official_seats s on s.group_id = r.group_id and s.user_id = $1 and s.status = 'accepted'
        where r.status = 'pending' and r.expires_at > app_now()
          and not exists (select 1 from approvals a where a.request_id = r.id and a.user_id = $1)
        order by r.created_at`,
      [u.id],
    );
    const items = [];
    for (const { id } of ids) items.push(await requestDetail(pool, id));
    return { items };
  });

  app.get('/api/outflows/:id', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const r = await requestDetail(pool, (req.params as any).id);
    if (!r) throw notFound();
    await requireMember(pool, r.group_id, u.id);
    return { request: r };
  });

  // BL-041: one decision per official seat. Any rejection closes the request; three approvals release it.
  app.post('/api/outflows/:id/decide', { config: kyc }, async (req) => {
    const u = me(req);
    const body = parse(z.object({ decision: z.enum(['approve', 'reject']), reason: z.string().trim().max(200).optional() }), req.body);
    // Expiry must be committed even though the approval itself is refused.
    const pre = await maybe(pool, `select status, expires_at <= app_now() as past_expiry from outflow_requests where id = $1`, [(req.params as any).id]);
    if (pre?.status === 'pending' && pre.past_expiry) {
      await tx(u.id, async (c) => {
        const r = await one(c, `select *, expires_at <= app_now() as past_expiry from outflow_requests where id = $1 for update`, [(req.params as any).id]);
        await requireMember(c, r.group_id, u.id);
        await expireIfDue(c, r);
      });
      throw conflict('REQUEST_EXPIRED', 'This request expired after 72 hours and can no longer be approved. Create it again.');
    }
    return tx(u.id, async (c) => {
      const r = await maybe(c, `select *, expires_at <= app_now() as past_expiry from outflow_requests where id = $1 for update`, [(req.params as any).id]);
      if (!r) throw notFound();
      await requireMember(c, r.group_id, u.id);
      const seat: Seat = await requireOfficial(c, r.group_id, u.id);
      if (await expireIfDue(c, r)) throw conflict('REQUEST_EXPIRED', 'This request expired after 72 hours and can no longer be approved. Create it again.');
      if (r.status !== 'pending') throw conflict('NOT_PENDING', `This request is already ${r.status}.`);
      if (body.decision === 'reject' && !body.reason) throw bad('REASON_REQUIRED', 'Give a reason for rejecting.');
      const done = await maybe(c, `select 1 from approvals where request_id = $1 and (seat = $2 or user_id = $3)`, [r.id, seat, u.id]);
      if (done) throw conflict('ALREADY_DECIDED', 'You have already decided on this request.');
      await q(c, `insert into approvals (request_id, seat, user_id, decision, reason) values ($1,$2,$3,$4,$5)`, [r.id, seat, u.id, body.decision, body.reason ?? null]);
      if (body.decision === 'reject') {
        await q(c, `update outflow_requests set status = 'rejected', decided_at = app_now() where id = $1`, [r.id]);
        await closeReservation(c, r.reservation_id, 'released');
        if (r.kind === 'loan_disbursement' && r.loan_id) await q(c, `update loans set status = 'release_rejected' where id = $1`, [r.loan_id]);
        await notifyGroup(c, r.group_id, { kind: 'request_rejected', title: 'Request rejected', body: `${u.full_name} rejected ${describe(r).toLowerCase()} for ${kes(r.amount)}: ${body.reason}`, link: `/groups/${r.group_id}/requests` });
        return { status: 'rejected' };
      }
      const n = await one(c, `select count(*)::int as n from approvals where request_id = $1 and decision = 'approve'`, [r.id]);
      if (n.n < 3) {
        await notify(c, [r.created_by], { kind: 'approval', title: 'Approval received', body: `${u.full_name} approved ${describe(r).toLowerCase()} (${n.n} of 3).`, link: `/groups/${r.group_id}/requests` });
        return { status: 'pending', approvals: n.n };
      }
      await q(c, `update outflow_requests set status = 'approved', decided_at = app_now() where id = $1`, [r.id]);
      await execute(c, r, u.id);
      const after = await one(c, `select status from outflow_requests where id = $1`, [r.id]);
      return { status: after.status, approvals: 3 };
    });
  });

  // BL-054: savings pots with a target and deadline, funded by contributions.
  app.post('/api/groups/:id/pots', { config: kyc }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const body = parse(z.object({ name: z.string().trim().min(3).max(60), targetAmount: kesAmount(100, 50_000_000), deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }), req.body);
    return tx(u.id, async (c) => {
      const g = await requireMember(c, groupId, u.id);
      await requireOfficial(c, groupId, u.id);
      if (g.status !== 'active') throw conflict('GROUP_NOT_ACTIVE', 'The group must be active first.');
      const future = await one(c, `select $1::date > (app_now() at time zone 'Africa/Nairobi')::date as ok`, [body.deadline]);
      if (!future.ok) throw bad('VALIDATION', 'The deadline must be in the future.');
      const acct = await one(c, `insert into accounts (kind, name, owner_group_id) values ('group_pot', $1, $2) returning id`, [`${g.name}: ${body.name}`, groupId]);
      const pot = await one(c, `insert into group_pots (group_id, account_id, name, target_amount, deadline, created_by) values ($1,$2,$3,$4,$5,$6) returning id`, [groupId, acct.id, body.name, body.targetAmount, body.deadline, u.id]);
      await notifyGroup(c, groupId, { kind: 'pot', title: 'New savings pot', body: `${body.name}: target ${kes(body.targetAmount)} by ${body.deadline}.`, link: `/groups/${groupId}` });
      return { id: pot.id };
    });
  });

  void forbidden;
}
