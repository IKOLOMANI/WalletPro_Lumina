/**
 * Send money from a personal wallet to a registered person (SCRUM-98) or into a group (SCRUM-99).
 *
 * Money rules: integer cents; one post() debits the sender's wallet and credits the recipient's
 * wallet or the group wallet/pot; the idempotency key makes a double tap send once; both accounts
 * are locked in id order and the sender can never go below the available balance (balance minus
 * holds). The passcode is checked first and counts toward the sign-in lock. Contract:
 * docs/api/transfers.md. Limits are config and not final (owner and legal to confirm).
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { assertNoWithdrawalHold } from '../holds.js';
import { maybe, one, pool, q, tx } from '../db.js';
import { AppError, bad, conflict, me, notFound, parse } from '../http.js';
import { availability, kes, post, resolveWallet } from '../ledger.js';
import { kesAmount } from '../money.js';
import { evaluateMonitoring } from '../monitoring.js';
import { notify, notifyGroup } from '../notify.js';
import { newToken, normalisePhone } from '../security.js';
import { groupByAccountNumber } from '../groupNumber.js';
import { requireMember } from './groups.js';
import { afterContribution } from './paymentStatus.js';
import { checkPasscode } from './mywallet.js';

/** Limits in cents (env values are KES). TBC by owner and legal; the defaults are deliberately modest. */
export function transferLimits() {
  const kesEnv = (name: string, dflt: number) => Math.round(Number(process.env[name] ?? dflt) * 100);
  return {
    minTransfer: 1000, // KES 10 (ticket)
    maxTransfer: kesEnv('TRANSFER_MAX_KES', 70_000),
    maxPerDay: kesEnv('TRANSFER_DAILY_MAX_KES', 150_000),
  };
}

/** What a sender sees of someone else: full registered name, a short form and a masked phone. */
export function personView(u: { id: string; full_name: string; phone: string; first_name?: string | null; surname?: string | null }) {
  const local = '0' + u.phone.replace(/^\+254/, '');
  const short = u.first_name && u.surname ? `${u.first_name} ${u.surname[0]}.` : u.full_name.split(' ').slice(0, 2).map((p, i) => (i === 0 ? p : `${p[0]}.`)).join(' ');
  const initials = u.full_name.split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
  return { id: u.id, name: u.full_name, shortName: short, initials, maskedPhone: `${local.slice(0, 4)} ••• ${local.slice(-3)}` };
}

async function sentToday(c: pg.PoolClient | pg.Pool, userId: string): Promise<number> {
  return Number(
    (await one(
      c,
      `select coalesce(sum(amount),0)::bigint as n from wallet_transfers
        where from_user_id = $1 and (created_at at time zone 'Africa/Nairobi')::date = (app_now() at time zone 'Africa/Nairobi')::date`,
      [userId],
    )).n,
  );
}

function transferView(t: any, extra: Record<string, unknown> = {}) {
  return { id: t.id, ref: t.ref, amount: Number(t.amount), note: t.note, createdAt: t.created_at, ...extra };
}

export default async function transfersRoutes(app: FastifyInstance) {
  const user = { policy: { auth: 'user' } as const };
  const kyc = { policy: { auth: 'user', kyc: true } as const };

  /**
   * Find someone to pay. Privacy: an exact phone number finds any verified member; a name search
   * only finds people who share an active group with you. Never returns unverified members.
   */
  app.get('/api/people/search', { config: kyc }, async (req) => {
    const u = me(req);
    const { q: term } = parse(z.object({ q: z.string().trim().min(2, 'Type at least 2 characters').max(60) }), req.query);
    const digits = term.replace(/[\s()+-]/g, '');
    if (/^(\+?254|0)?[17]\d{8}$/.test(digits)) {
      const phone = normalisePhone(term);
      const f = phone ? await maybe(pool, `select id, full_name, phone, first_name, surname, kyc_status from users where phone = $1 and status = 'active'`, [phone]) : null;
      if (!f) return { people: [], notRegistered: phone ?? term, message: "This number isn't on WalletPro yet." };
      if (f.id === u.id) return { people: [], message: "That's your own number." };
      return { people: [{ ...personView(f), canReceive: f.kyc_status === 'verified' }] };
    }
    const rows = await q(
      pool,
      `select distinct u.id, u.full_name, u.phone, u.first_name, u.surname
         from group_members me join group_members gm on gm.group_id = me.group_id and gm.status = 'active'
         join users u on u.id = gm.user_id
        where me.user_id = $1 and me.status = 'active' and u.id <> $1 and u.status = 'active' and u.kyc_status = 'verified'
          and lower(u.full_name) like '%' || lower($2) || '%'
        order by u.full_name limit 20`,
      [u.id, term.replace(/[%_\\]/g, '')],
    );
    return { people: rows.map((r) => ({ ...personView(r), canReceive: true })) };
  });

  /** The last people I sent to (for the "Recent" list). */
  app.get('/api/people/recent', { config: kyc }, async (req) => {
    const u = me(req);
    const rows = await q(
      pool,
      `select u.id, u.full_name, u.phone, u.first_name, u.surname, max(t.created_at) as last_at
         from wallet_transfers t join users u on u.id = t.to_user_id
        where t.from_user_id = $1 and u.status = 'active' and u.kyc_status = 'verified'
        group by u.id order by last_at desc limit 5`,
      [u.id],
    );
    return { people: rows.map((r) => ({ ...personView(r), canReceive: true })) };
  });

  // What the limits are, and what is left today (for the amount screen).
  app.get('/api/transfers/limits', { config: user }, async (req) => {
    const u = me(req);
    const lim = transferLimits();
    const used = await sentToday(pool, u.id);
    return { ...lim, sentToday: used, leftToday: Math.max(0, lim.maxPerDay - used) };
  });

  app.post('/api/transfers', { config: kyc }, async (req) => {
    const u = me(req);
    await assertNoWithdrawalHold(pool, u.id); // 24 h pause after a passcode reset
    const lim = transferLimits();
    const body = parse(
      z
        .object({
          toUserId: z.string().uuid().optional(),
          toPhone: z.string().trim().optional(),
          toGroupId: z.string().uuid().optional(),
          toGroupAccountNumber: z.string().trim().min(5).max(20).optional(), // SCRUM-105: GRP-482913-7
          purpose: z.enum(['contribution', 'pot', 'other']).default('contribution'),
          potId: z.string().uuid().optional(),
          amount: kesAmount(lim.minTransfer / 100, 10_000_000),
          fromWalletId: z.string().uuid().optional(),
          note: z.string().trim().max(60, 'Keep the note to 60 characters').optional(),
          passcode: z.string({ required_error: 'Enter your passcode' }).regex(/^\d{4}$/, 'Passcode must be 4 digits'),
          idempotencyKey: z.string().trim().min(8, 'Missing idempotency key').max(64),
        })
        .refine((b) => [b.toUserId, b.toPhone, b.toGroupId, b.toGroupAccountNumber].filter(Boolean).length === 1, 'Choose one person or one group to pay'),
      req.body,
    );
    // Paying a group by its account number: a typo gets a clear error, a stranger's group looks like an unknown one.
    if (body.toGroupAccountNumber) body.toGroupId = (await groupByAccountNumber(pool, u.id, body.toGroupAccountNumber)).id;
    const key = `transfer:${u.id}:${body.idempotencyKey}`;

    // A retry with the same key returns the original transfer: nothing is sent twice.
    const prior = await maybe(pool, `select * from wallet_transfers where from_user_id = $1 and idempotency_key = $2`, [u.id, body.idempotencyKey]);
    if (prior) return await existing(prior);

    if (body.amount > lim.maxTransfer) throw bad('LIMIT_EXCEEDED', `The most you can send at once is ${kes(lim.maxTransfer)}.`);
    if (body.toGroupId && body.purpose === 'pot' && !body.potId) throw bad('VALIDATION', 'Choose a pot');
    if (body.toGroupId && body.purpose === 'other' && !body.note) throw bad('VALIDATION', 'Say what this payment is for');

    // Who gets it, checked before the passcode so a wrong group or number costs no passcode try.
    const target = await tx(u.id, async (c) => {
      if (body.toGroupId) {
        const g = await requireMember(c, body.toGroupId, u.id);
        if (g.status !== 'active') throw conflict('GROUP_NOT_ACTIVE', 'Contributions are blocked until the group is active (all three officials in place).');
        const pot = body.potId ? await maybe(c, `select id, name, account_id from group_pots where id = $1 and group_id = $2`, [body.potId, body.toGroupId]) : null;
        if (body.potId && !pot) throw notFound('Pot not found');
        return { kind: 'group' as const, group: g, pot };
      }
      let id = body.toUserId ?? null;
      if (!id) {
        const phone = normalisePhone(body.toPhone!);
        const f = phone ? await maybe(c, `select id from users where phone = $1 and status = 'active'`, [phone]) : null;
        if (!f) throw new AppError(404, 'NOT_REGISTERED', "This number isn't on WalletPro yet.");
        id = f.id;
      }
      if (id === u.id) throw bad('SELF_TRANSFER', "You can't send money to yourself. To move money between your own wallets, use Move.");
      const r = await maybe(c, `select id, full_name, phone, first_name, surname, kyc_status from users where id = $1 and status = 'active'`, [id]);
      if (!r) throw new AppError(404, 'NOT_REGISTERED', "This person isn't on WalletPro.");
      if (r.kyc_status !== 'verified') throw conflict('RECIPIENT_NOT_VERIFIED', "This member hasn't finished verifying their identity, so they can't receive money yet.");
      return { kind: 'person' as const, person: r };
    });

    await checkPasscode(u.id, body.passcode);

    return tx(u.id, async (c) => {
      // One member's sends run one at a time: the daily limit and the balance check hold.
      await q(c, `select pg_advisory_xact_lock(hashtext($1))`, [`send:${u.id}`]);
      const again = await maybe(c, `select * from wallet_transfers where from_user_id = $1 and idempotency_key = $2`, [u.id, body.idempotencyKey]);
      if (again) return existing(again, c);

      const from = await resolveWallet(c, u.id, body.fromWalletId);
      const fromName = (await one(c, `select name from user_wallets where account_id = $1`, [from])).name as string;
      let to: string;
      let toUserId: string | null = null;
      if (target.kind === 'person') {
        const recipientId: string = target.person.id;
        toUserId = recipientId;
        to = await resolveWallet(c, recipientId, null); // received money lands in the recipient's Main wallet
      } else {
        to = target.pot?.account_id ?? target.group.wallet_account_id;
      }

      const used = await sentToday(c, u.id);
      if (used + body.amount > lim.maxPerDay) {
        throw conflict('DAILY_LIMIT', `You can send up to ${kes(lim.maxPerDay)} a day. ${kes(Math.max(0, lim.maxPerDay - used))} is left today.`);
      }
      await q(c, `select id from accounts where id = any($1::uuid[]) order by id for update`, [[from, to]]);
      const bal = await availability(c, from);
      if (body.amount > Number(bal.available)) throw conflict('INSUFFICIENT_FUNDS', `You have ${kes(Number(bal.available))} in ${fromName}. Choose another wallet, use M-Pesa or lower the amount.`);

      const sender = await one(c, `select full_name from users where id = $1`, [u.id]);
      const ref = `WP${newToken().slice(0, 8).toUpperCase().replace(/[^A-Z0-9]/g, '7')}`;
      const label = target.kind === 'person' ? `Sent to ${target.person.full_name}` : `${body.purpose === 'pot' ? `Contribution to ${target.pot!.name}` : 'Contribution'} from ${sender.full_name} (from wallet)`;
      const txnId = await post(c, {
        kind: target.kind === 'person' ? 'p2p_transfer' : 'contribution',
        key,
        description: target.kind === 'person' ? `${label}${body.note ? ` · ${body.note}` : ''}` : label,
        groupId: target.kind === 'group' ? body.toGroupId : undefined,
        userId: u.id,
        externalRef: ref,
        lines: [
          { accountId: from, amount: -body.amount },
          { accountId: to, amount: body.amount },
        ],
      });
      const t = await one(
        c,
        `insert into wallet_transfers (ref, from_user_id, from_account_id, to_user_id, to_group_id, to_pot_id, to_account_id, purpose, amount, note, idempotency_key, ledger_txn_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,
        [ref, u.id, from, toUserId, target.kind === 'group' ? body.toGroupId : null, target.kind === 'group' ? target.pot?.id ?? null : null, to, target.kind === 'group' ? body.purpose : null, body.amount, body.note ?? null, body.idempotencyKey, txnId],
      );
      if (target.kind === 'person') {
        await notify(c, [toUserId!], { kind: 'transfer', title: `${sender.full_name} sent you ${kes(body.amount)}`, body: `${body.note ? `"${body.note}". ` : ''}Ref ${ref}.`, link: '/wallet', dedupeKey: `transfer-in:${t.id}` });
        await notify(c, [u.id], { kind: 'transfer', title: `You sent ${kes(body.amount)} to ${target.person.full_name}`, body: `From ${fromName}. Ref ${ref}.`, link: '/wallet', dedupeKey: `transfer-out:${t.id}` });
      } else {
        await notifyGroup(c, body.toGroupId!, { kind: 'contribution', title: `${kes(body.amount)} received`, body: `${sender.full_name} paid ${kes(body.amount)} into ${target.group.name} from their WalletPro wallet. Ref ${ref}.`, link: `/groups/${body.toGroupId}/activity`, dedupeKey: `transfer-group:${t.id}` });
      }
      await evaluateMonitoring(c, txnId);
      if (target.kind === 'group' && !target.pot) await afterContribution(c, body.toGroupId!, u.id, txnId, body.amount);
      const after = await availability(c, from);
      return {
        transfer: transferView(t, {
          to: target.kind === 'person' ? { type: 'person', ...personView(target.person) } : { type: 'group', id: body.toGroupId, accountNumber: target.group.account_number, name: target.group.name, purpose: body.purpose, pot: target.pot?.name ?? null },
          fromWallet: { id: from, name: fromName, balanceAfter: Number(after.available) },
        }),
        duplicate: false,
        message: target.kind === 'person' ? `${kes(body.amount)} sent to ${target.person.full_name}.` : `${kes(body.amount)} paid into ${target.group.name}.`,
      };
    });
  });

  async function existing(t: any, c: pg.PoolClient | pg.Pool = pool) {
    const who = t.to_user_id
      ? { type: 'person', ...personView(await one(c, `select id, full_name, phone, first_name, surname from users where id = $1`, [t.to_user_id])) }
      : { type: 'group', ...(await one(c, `select id, name from groups where id = $1`, [t.to_group_id])) };
    return { transfer: transferView(t, { to: who }), duplicate: true, message: 'This payment was already sent.' };
  }

  // A transfer I sent or received (the receipt screen), by id.
  app.get('/api/transfers/:id', { config: user }, async (req) => {
    const u = me(req);
    const id = (req.params as any).id;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Transfer not found');
    const t = await maybe(pool, `select * from wallet_transfers where id = $1 and (from_user_id = $2 or to_user_id = $2)`, [id, u.id]);
    if (!t) throw notFound('Transfer not found');
    const mine = t.from_user_id === u.id;
    const other = t.to_user_id
      ? personView(await one(pool, `select id, full_name, phone, first_name, surname from users where id = $1`, [mine ? t.to_user_id : t.from_user_id]))
      : null;
    return { transfer: transferView(t, { direction: mine ? 'out' : 'in', counterparty: other, group: t.to_group_id ? await one(pool, `select id, name from groups where id = $1`, [t.to_group_id]) : null }) };
  });
}
