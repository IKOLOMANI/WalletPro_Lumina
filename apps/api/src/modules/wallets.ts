/**
 * Multiple personal wallets (SCRUM-102). Every member has a Main wallet and may add more (e.g.
 * "School fees", "Rent"), up to a configured limit. Each wallet is its own personal_wallet ledger
 * account; user_wallets holds the name, colour, target and which one is Main.
 *
 * Money rules: moves between a member's own wallets are one post() with an idempotency key,
 * both accounts locked in id order, never below the available balance. A wallet can close only
 * at a zero balance with no holds; Main never closes. Contract: docs/api/wallets.md.
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { maybe, one, q, tx } from '../db.js';
import { bad, conflict, forbidden, me, notFound, parse } from '../http.js';
import { availability, ensurePersonalWallet, kes, post, resolveWallet } from '../ledger.js';
import { kesAmount } from '../money.js';
import { notifyGroup } from '../notify.js';
import { evaluateMonitoring } from '../monitoring.js';
import { newToken } from '../security.js';
import { requireMember } from './groups.js';
import { afterContribution } from './paymentStatus.js';
import { checkPasscode } from './mywallet.js';

/** How many wallets a member may add on top of Main (config; TBC by the owner). */
export function walletLimits() {
  const extra = Number(process.env.WALLETS_MAX_EXTRA ?? 5);
  return { maxExtraWallets: Number.isInteger(extra) && extra >= 0 ? extra : 5 };
}

export const WALLET_COLOURS = ['green', 'blue', 'gold', 'purple', 'coral', 'teal'] as const;

const name = z
  .string({ required_error: 'Give the wallet a name' })
  .trim()
  .min(2, 'Wallet names are 2 to 30 characters')
  .max(30, 'Wallet names are 2 to 30 characters');
const target = {
  colour: z.enum(WALLET_COLOURS).optional(),
  targetAmount: kesAmount(1, 100_000_000).nullable().optional(),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must look like 2027-01-15').nullable().optional(),
};

async function listWallets(c: pg.PoolClient | pg.Pool, userId: string) {
  const rows = await q(
    c,
    `select w.account_id, w.name, w.colour, w.target_amount, w.target_date, w.is_main, w.created_at,
            a.wallet_number, v.balance, v.reserved, v.available
       from user_wallets w join accounts a on a.id = w.account_id join account_availability v on v.id = w.account_id
      where w.user_id = $1 and w.closed_at is null
      order by w.is_main desc, w.position, w.created_at`,
    [userId],
  );
  return rows.map(view);
}

function view(r: any) {
  return {
    id: r.account_id,
    name: r.name,
    colour: r.colour,
    isMain: r.is_main,
    number: r.wallet_number,
    maskedNumber: `•••• ${String(r.wallet_number).slice(-4)}`,
    balance: Number(r.balance),
    held: Number(r.reserved),
    available: Number(r.available),
    target: r.target_amount ? { amount: Number(r.target_amount), date: r.target_date ? String(r.target_date instanceof Date ? r.target_date.toISOString().slice(0, 10) : r.target_date) : null } : null,
  };
}

async function walletOf(c: pg.PoolClient, userId: string, id: string, lock = false) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Wallet not found');
  const w = await maybe(c, `select * from user_wallets where account_id = $1 and user_id = $2 and closed_at is null ${lock ? 'for update' : ''}`, [id, userId]);
  if (!w) throw notFound('Wallet not found');
  return w;
}

async function nameTaken(c: pg.PoolClient, userId: string, n: string, except?: string) {
  return !!(await maybe(c, `select 1 from user_wallets where user_id = $1 and lower(name) = lower($2) and closed_at is null and account_id <> coalesce($3::uuid, '00000000-0000-0000-0000-000000000000')`, [
    userId,
    n,
    except ?? null,
  ]));
}

const dupName = (n: string) => conflict('NAME_TAKEN', `You already have a wallet called "${n}".`);

/**
 * AT4 / AC4: pay a group from one of my wallets (default Main). Passcode first, then the move
 * under a lock, never below the wallet's available balance. Idempotent on clientRef.
 */
export async function payGroupFromWallet(
  userId: string,
  groupId: string,
  input: { amount: number; walletId?: string; potId?: string; passcode: string; clientRef?: string },
) {
  // Check membership and the group before asking for the passcode (a wrong group must not cost a try).
  await tx(userId, async (c) => {
    const g = await requireMember(c, groupId, userId);
    if (g.status !== 'active') throw conflict('GROUP_NOT_ACTIVE', 'Contributions open once all three officials have accepted.');
  });
  await checkPasscode(userId, input.passcode);
  return tx(userId, async (c) => {
    const g = await requireMember(c, groupId, userId);
    const pot = input.potId ? await maybe(c, `select name, account_id from group_pots where id = $1 and group_id = $2`, [input.potId, groupId]) : null;
    if (input.potId && !pot) throw notFound('Pot not found');
    const from = await resolveWallet(c, userId, input.walletId);
    const to = pot?.account_id ?? g.wallet_account_id;
    const key = `wallet-contrib:${userId}:${input.clientRef ?? newToken()}`;
    const prior = await maybe(c, `select id from ledger_transactions where idempotency_key = $1`, [key]);
    if (prior) return { ledgerTxnId: prior.id, duplicate: true };
    await q(c, `select id from accounts where id = any($1::uuid[]) order by id for update`, [[from, to]]);
    const bal = await availability(c, from);
    const w = await one(c, `select name from user_wallets where account_id = $1`, [from]);
    if (input.amount > Number(bal.available)) throw conflict('INSUFFICIENT_FUNDS', `You have ${kes(Number(bal.available))} in ${w.name}.`);
    const payer = await one(c, `select full_name from users where id = $1`, [userId]);
    const txnId = await post(c, {
      kind: 'contribution',
      key,
      description: pot ? `Contribution from ${payer.full_name} to ${pot.name} (from wallet)` : `Contribution from ${payer.full_name} (from wallet)`,
      groupId,
      userId,
      lines: [
        { accountId: from, amount: -input.amount },
        { accountId: to, amount: input.amount },
      ],
    });
    await notifyGroup(c, groupId, { kind: 'contribution', title: `${kes(input.amount)} received`, body: `${payer.full_name} contributed ${kes(input.amount)} to ${g.name} from their WalletPro wallet.`, link: `/groups/${groupId}/activity`, dedupeKey: `contrib:${txnId}` });
    await evaluateMonitoring(c, txnId);
    if (!pot) await afterContribution(c, groupId, userId, txnId, input.amount);
    return { ledgerTxnId: txnId, duplicate: false, fromWallet: { id: from, name: w.name } };
  });
}

export default async function walletsRoutes(app: FastifyInstance) {
  const user = { policy: { auth: 'user' } as const };
  const kyc = { policy: { auth: 'user', kyc: true } as const };

  // AT1 / W4: all my wallets, Main first, with the total.
  app.get('/api/wallets', { config: user }, async (req) => {
    const u = me(req);
    const wallets = await tx(u.id, async (c) => {
      await ensurePersonalWallet(c, u.id);
      return listWallets(c, u.id);
    });
    return { total: wallets.reduce((s, w) => s + w.balance, 0), wallets, limits: walletLimits() };
  });

  // AT2: create a wallet. Name unique per member (case-insensitive, open wallets only).
  app.post('/api/wallets', { config: kyc }, async (req) => {
    const u = me(req);
    const body = parse(z.object({ name, ...target }), req.body);
    if (body.name.toLowerCase() === 'main') throw dupName('Main');
    const lim = walletLimits();
    const created = await tx(u.id, async (c) => {
      await ensurePersonalWallet(c, u.id);
      // Serialise this member's wallet changes so the count and name checks hold.
      await q(c, `select pg_advisory_xact_lock(hashtext($1))`, [`wallets:${u.id}`]);
      const extra = Number((await one(c, `select count(*)::int as n from user_wallets where user_id = $1 and not is_main and closed_at is null`, [u.id])).n);
      if (extra >= lim.maxExtraWallets) throw conflict('WALLET_LIMIT', `You can have up to ${lim.maxExtraWallets + 1} wallets, including Main.`);
      if (await nameTaken(c, u.id, body.name)) throw dupName(body.name);
      const holder = (await one(c, `select full_name from users where id = $1`, [u.id])).full_name ?? 'Member';
      const acc = await one(c, `insert into accounts (kind, name, owner_user_id, wallet_number) values ('personal_wallet', $1, $2, next_wallet_number()) returning id`, [`${holder} · ${body.name}`, u.id]);
      const position = Number((await one(c, `select coalesce(max(position),0)+1 as p from user_wallets where user_id = $1`, [u.id])).p);
      await q(c, `insert into user_wallets (account_id, user_id, name, colour, target_amount, target_date, position) values ($1,$2,$3,$4,$5,$6,$7)`, [
        acc.id,
        u.id,
        body.name,
        body.colour ?? null,
        body.targetAmount ?? null,
        body.targetDate ?? null,
        position,
      ]);
      return (await listWallets(c, u.id)).find((w) => w.id === acc.id)!;
    });
    return { wallet: created, message: `${created.name} is ready.` };
  });

  // AC5: rename, recolour, set or clear a target. Main can be recoloured but keeps its name.
  app.patch('/api/wallets/:id', { config: user }, async (req) => {
    const u = me(req);
    const body = parse(z.object({ name: name.optional(), ...target }), req.body);
    return tx(u.id, async (c) => {
      await q(c, `select pg_advisory_xact_lock(hashtext($1))`, [`wallets:${u.id}`]);
      const w = await walletOf(c, u.id, (req.params as any).id, true);
      if (body.name !== undefined && body.name !== w.name) {
        if (w.is_main) throw forbidden('Main keeps its name.');
        if (body.name.toLowerCase() === 'main' || (await nameTaken(c, u.id, body.name, w.account_id))) throw dupName(body.name);
      }
      await q(
        c,
        `update user_wallets set name = coalesce($2, name), colour = coalesce($3, colour),
                target_amount = case when $4::boolean then $5::bigint else target_amount end,
                target_date = case when $6::boolean then $7::date else target_date end
          where account_id = $1`,
        [w.account_id, body.name ?? null, body.colour ?? null, body.targetAmount !== undefined, body.targetAmount ?? null, body.targetDate !== undefined, body.targetDate ?? null],
      );
      return { wallet: (await listWallets(c, u.id)).find((x) => x.id === w.account_id) };
    });
  });

  // AT5 / AT6: close at KES 0 with no holds; never Main. DELETE is the same action.
  const close = async (req: any) => {
    const u = me(req);
    return tx(u.id, async (c) => {
      const w = await walletOf(c, u.id, req.params.id, true);
      if (w.is_main) throw forbidden('Main is your default wallet and can’t be closed.');
      await one(c, `select id from accounts where id = $1 for update`, [w.account_id]);
      const bal = await availability(c, w.account_id);
      if (Number(bal.reserved) > 0) throw conflict('WALLET_HAS_HOLDS', `${kes(Number(bal.reserved))} in ${w.name} is on hold for a payment in progress. Try again when it finishes.`);
      if (Number(bal.balance) !== 0) throw conflict('WALLET_NOT_EMPTY', `Move the ${kes(Number(bal.balance))} out of ${w.name} first.`);
      const pendingTopUp = await maybe(c, `select 1 from mpesa_stk_requests where wallet_account_id = $1 and status = 'pending'`, [w.account_id]);
      if (pendingTopUp) throw conflict('WALLET_HAS_HOLDS', `An M-Pesa top-up to ${w.name} is still waiting. Try again when it finishes.`);
      await q(c, `update user_wallets set closed_at = app_now() where account_id = $1`, [w.account_id]);
      return { closed: true, message: `${w.name} is closed.` };
    });
  };
  app.post('/api/wallets/:id/close', { config: user }, close);
  app.delete('/api/wallets/:id', { config: user }, close);

  // AT3: move money between my own wallets. Instant, no fee, no passcode (it stays mine).
  app.post('/api/wallets/transfer', { config: kyc }, async (req) => {
    const u = me(req);
    const body = parse(
      z.object({
        fromWalletId: z.string().uuid().optional(),
        toWalletId: z.string().uuid({ message: 'Choose the wallet to move money to' }),
        amount: kesAmount(1, 100_000_000),
        clientRef: z.string().trim().min(1).max(64).optional(),
      }),
      req.body,
    );
    return tx(u.id, async (c) => {
      const from = await resolveWallet(c, u.id, body.fromWalletId);
      const to = await resolveWallet(c, u.id, body.toWalletId);
      if (from === to) throw bad('SAME_WALLET', 'Choose two different wallets.');
      const key = `wallet-move:${u.id}:${body.clientRef ?? newToken()}`;
      const prior = await maybe(c, `select id from ledger_transactions where idempotency_key = $1`, [key]);
      const names = await q(c, `select account_id, name from user_wallets where account_id = any($1::uuid[])`, [[from, to]]);
      const nameOf = (id: string) => names.find((n: any) => n.account_id === id)!.name;
      if (!prior) {
        await q(c, `select id from accounts where id = any($1::uuid[]) order by id for update`, [[from, to]]);
        const bal = await availability(c, from);
        if (body.amount > Number(bal.available)) throw conflict('INSUFFICIENT_FUNDS', `You have ${kes(Number(bal.available))} in ${nameOf(from)}.`);
      }
      const txnId = prior?.id ?? (await post(c, {
        kind: 'wallet_transfer',
        key,
        description: `Moved from ${nameOf(from)} to ${nameOf(to)}`,
        userId: u.id,
        lines: [
          { accountId: from, amount: -body.amount },
          { accountId: to, amount: body.amount },
        ],
      }));
      return {
        ledgerTxnId: txnId,
        duplicate: !!prior,
        message: `Moved ${kes(body.amount)} to ${nameOf(to)}.`,
        wallets: await listWallets(c, u.id),
      };
    });
  });
}
