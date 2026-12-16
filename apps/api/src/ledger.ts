import type pg from 'pg';
import { maybe, one, q } from './db.js';
import { AppError } from './http.js';

export type Line = { accountId: string; amount: number };

export type PostInput = {
  kind: string;
  key: string; // idempotency key: a retry returns the original posting
  description: string;
  groupId?: string | null;
  userId?: string | null;
  externalRef?: string | null;
  reversesId?: string | null;
  lines: Line[];
};

export async function systemAccount(c: pg.PoolClient, code: string): Promise<string> {
  return (await one(c, `select id from accounts where code = $1`, [code])).id;
}

/**
 * BL-031: post a balanced transaction. Wallets are locked in ascending id order before any
 * line is written, so concurrent postings cannot overdraw (accounts.balance has a CHECK).
 */
export async function post(c: pg.PoolClient, input: PostInput): Promise<string> {
  const existing = await maybe(c, `select id from ledger_transactions where idempotency_key = $1`, [input.key]);
  if (existing) return existing.id;

  const lines = input.lines.filter((l) => l.amount !== 0);
  if (lines.length < 2) throw new AppError(400, 'LEDGER_RULE', 'A posting needs at least two lines.');
  if (lines.reduce((s, l) => s + l.amount, 0) !== 0) throw new AppError(400, 'LEDGER_RULE', 'Posting does not balance.');
  if (lines.some((l) => !Number.isInteger(l.amount))) throw new AppError(400, 'LEDGER_RULE', 'Amounts must be whole cents.');

  const ids = [...new Set(lines.map((l) => l.accountId))].sort();
  const accounts = await q(c, `select id, status from accounts where id = any($1::uuid[]) order by id for update`, [ids]);
  if (accounts.length !== ids.length) throw new AppError(400, 'LEDGER_RULE', 'Unknown account in posting.');
  if (accounts.some((a) => a.status !== 'active')) throw new AppError(409, 'ACCOUNT_FROZEN', 'One of the wallets is frozen.');

  const txn = await one(
    c,
    `insert into ledger_transactions (kind, idempotency_key, description, group_id, user_id, external_ref, reverses_id)
     values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [input.kind, input.key, input.description, input.groupId ?? null, input.userId ?? null, input.externalRef ?? null, input.reversesId ?? null],
  );
  for (const l of lines) {
    await q(c, `insert into ledger_entries (transaction_id, account_id, amount) values ($1,$2,$3)`, [txn.id, l.accountId, l.amount]);
  }
  return txn.id;
}

/** BL-033: a reversal cancels the original in full and links back to it. */
export async function reverse(c: pg.PoolClient, originalId: string, reason: string, actorId: string | null): Promise<string> {
  const orig = await maybe(c, `select * from ledger_transactions where id = $1`, [originalId]);
  if (!orig) throw new AppError(404, 'NOT_FOUND', 'Transaction not found.');
  if (orig.kind === 'reversal') throw new AppError(409, 'LEDGER_RULE', 'A reversal cannot itself be reversed.');
  const already = await maybe(c, `select id from ledger_transactions where reverses_id = $1`, [originalId]);
  if (already) throw new AppError(409, 'ALREADY_REVERSED', 'This transaction has already been reversed.');
  const entries = await q(c, `select account_id, amount from ledger_entries where transaction_id = $1`, [originalId]);
  return post(c, {
    kind: 'reversal',
    key: `reversal:${originalId}`,
    description: `Reversal: ${orig.description} — ${reason}`,
    groupId: orig.group_id,
    userId: actorId,
    reversesId: originalId,
    externalRef: orig.external_ref,
    lines: entries.map((e) => ({ accountId: e.account_id, amount: -e.amount })),
  });
}

/** BL-044: hold funds for a pending request so the same balance can't be promised twice. */
export async function reserve(c: pg.PoolClient, accountId: string, amount: number, reason: string, refId: string | null): Promise<string> {
  await one(c, `select id from accounts where id = $1 for update`, [accountId]);
  const { available } = await one(c, `select available from account_availability where id = $1`, [accountId]);
  if (available < amount) {
    throw new AppError(409, 'INSUFFICIENT_FUNDS', `Only KES ${(available / 100).toLocaleString('en-KE')} is available after pending requests.`);
  }
  return (await one(c, `insert into reservations (account_id, amount, reason, ref_id) values ($1,$2,$3,$4) returning id`, [accountId, amount, reason, refId])).id;
}

export async function closeReservation(c: pg.PoolClient, id: string | null, status: 'released' | 'consumed') {
  if (!id) return;
  await q(c, `update reservations set status = $2, closed_at = app_now() where id = $1 and status = 'active'`, [id, status]);
}

export async function availability(c: pg.PoolClient | pg.Pool, accountId: string) {
  return one<{ balance: number; reserved: number; available: number }>(c, `select balance, reserved, available from account_availability where id = $1`, [accountId]);
}

/**
 * Every user has a Main personal wallet (SCRUM-102: they may add more). Money from groups, loans
 * and transfers lands in Main unless a wallet is chosen.
 */
export async function ensurePersonalWallet(c: pg.PoolClient, userId: string): Promise<string> {
  const existing = await maybe(c, `select account_id from user_wallets where user_id = $1 and is_main`, [userId]);
  if (existing) return existing.account_id;
  // Serialise first-time creation for this user (two requests could race to create Main).
  await q(c, `select pg_advisory_xact_lock(hashtext($1))`, [`main-wallet:${userId}`]);
  const again = await maybe(c, `select account_id from user_wallets where user_id = $1 and is_main`, [userId]);
  if (again) return again.account_id;
  const name = (await one(c, `select full_name from users where id = $1`, [userId])).full_name ?? 'Member';
  // SCRUM-104: every wallet gets a stable number (also the bank pay-in reference).
  const id = (await one(c, `insert into accounts (kind, name, owner_user_id, wallet_number) values ('personal_wallet', $1, $2, next_wallet_number()) returning id`, [`${name} · Main`, userId])).id;
  await q(c, `insert into user_wallets (account_id, user_id, name, is_main, position) values ($1,$2,'Main',true,0)`, [id, userId]);
  return id;
}

/**
 * One of the member's open wallets: the one asked for, or Main when walletId is empty. A wallet
 * that is not theirs, or is closed, is "not found" (no hint that it exists).
 */
export async function resolveWallet(c: pg.PoolClient | pg.Pool, userId: string, walletId?: string | null): Promise<string> {
  if (!walletId) return ensurePersonalWallet(c as pg.PoolClient, userId);
  const w = /^[0-9a-f-]{36}$/i.test(walletId)
    ? await maybe(c, `select account_id from user_wallets where account_id = $1 and user_id = $2 and closed_at is null`, [walletId, userId])
    : null;
  if (!w) throw new AppError(404, 'NOT_FOUND', 'Wallet not found');
  return w.account_id;
}

export const kes =(cents: number) => `KES ${(cents / 100).toLocaleString('en-KE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
