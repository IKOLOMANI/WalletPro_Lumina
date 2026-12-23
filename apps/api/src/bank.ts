/**
 * Bank integration, simulated until a bank partner is signed (SCRUM-104).
 *
 * Same pattern as mpesa.ts: the "send" half (pay-out to a bank account) and the pay-in details
 * are the only partner-specific parts. Incoming transfers arrive on a keyed, idempotent credit
 * callback and are posted to the ledger exactly once. A real bank adapter replaces
 * `sendBankTransfer` and calls `handleBankCredit` from its webhook; nothing else changes.
 */
import { timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { maybe, pool, q, tx } from './db.js';
import { AppError } from './http.js';
import { kes, post, systemAccount } from './ledger.js';
import { evaluateMonitoring } from './monitoring.js';
import { notify, notifyGroup } from './notify.js';
import { normaliseGroupAccountNumber } from './groupNumber.js';
import { hmac, newToken } from './security.js';

export type BankPayIn = { bankName: string; accountName: string; accountNumber: string; branch: string | null; swift: string | null };

/**
 * Where members send bank transfers. There are NO built-in real-bank details: the partner bank
 * is not chosen yet. Outside demo mode the details exist only when BANK_PAYIN_BANK_NAME,
 * BANK_PAYIN_ACCOUNT_NAME and BANK_PAYIN_ACCOUNT_NUMBER are all set (BANK_PAYIN_BRANCH and
 * BANK_PAYIN_SWIFT are optional). In demo mode, with nothing set, obviously fake details are used.
 * Returns null when bank deposits are not available.
 */
export function bankPayInConfig(): BankPayIn | null {
  const env = process.env;
  const clean = (v: string | undefined) => (v && v.trim() ? v.trim() : null);
  const bankName = clean(env.BANK_PAYIN_BANK_NAME);
  const accountName = clean(env.BANK_PAYIN_ACCOUNT_NAME);
  const accountNumber = clean(env.BANK_PAYIN_ACCOUNT_NUMBER);
  if (bankName && accountName && accountNumber) {
    return { bankName, accountName, accountNumber, branch: clean(env.BANK_PAYIN_BRANCH), swift: clean(env.BANK_PAYIN_SWIFT) };
  }
  if (config.demoMode) {
    return { bankName: 'Demo Bank (not real)', accountName: 'Demo account (not real, do not send money)', accountNumber: 'DEMO-000-000', branch: null, swift: null };
  }
  return null;
}

export const bankDepositsUnavailable = () =>
  new AppError(503, 'bank_deposits_unavailable', "Bank deposits aren't available yet. Add money with M-Pesa for now.");

/** For startup: say plainly that bank deposits are off, so nobody wonders why the Bank tab is empty. */
export function bankPayInWarning(): string | null {
  return bankPayInConfig() ? null : 'Bank deposits are OFF: set BANK_PAYIN_BANK_NAME, BANK_PAYIN_ACCOUNT_NAME and BANK_PAYIN_ACCOUNT_NUMBER once the partner bank account is open.';
}

export function bankPayInDetails(reference: string, target: 'wallet' | 'group' = 'wallet') {
  const d = bankPayInConfig();
  if (!d) throw bankDepositsUnavailable();
  return {
    ...d,
    reference,
    note: target === 'group' ? 'Use the group account number as the reference. Money usually arrives within 1 working day.' : 'Use your wallet number as the reference. Money usually arrives within 1 working day.',
  };
}

/** Secret carried in the bank callback URL (derived from APP_SECRET, like the M-Pesa one). */
export const BANK_CALLBACK_KEY = () => hmac('bank-callback').slice(0, 24);

export function checkBankCallbackKey(key: unknown): boolean {
  const want = Buffer.from(BANK_CALLBACK_KEY());
  const got = Buffer.from(typeof key === 'string' ? key : '');
  return got.length === want.length && timingSafeEqual(got, want);
}

export type BankCredit = { transactionRef: string; reference: string; amount: number; payerName?: string | null; paidAt?: string | null };

/**
 * An incoming transfer. Idempotent on the bank's transaction reference: a repeat returns the
 * first result and credits nothing. A reference that matches no wallet is kept as `unmatched`
 * for operations; nothing is credited.
 */
export async function handleBankCredit(input: BankCredit): Promise<{ status: 'credited' | 'unmatched'; duplicate: boolean; ledgerTxnId: string | null }> {
  if (!input.transactionRef || !Number.isInteger(input.amount) || input.amount <= 0) throw new AppError(400, 'BAD_CALLBACK', 'Malformed bank credit');
  return tx(null, async (c) => {
    // Serialise duplicates of the same transfer.
    await q(c, `select pg_advisory_xact_lock(hashtext($1))`, [`bank-credit:${input.transactionRef}`]);
    const seen = await maybe(c, `select status, ledger_txn_id from bank_credits where transaction_ref = $1`, [input.transactionRef]);
    if (seen) return { status: seen.status, duplicate: true, ledgerTxnId: seen.ledger_txn_id };

    const wallet = await maybe(
      c,
      // SCRUM-102: each wallet has its own number. A closed wallet's money goes to the owner's Main.
      `select case when w.closed_at is null then a.id else m.account_id end as id, a.owner_user_id
         from accounts a join user_wallets w on w.account_id = a.id
         join user_wallets m on m.user_id = w.user_id and m.is_main
        where a.kind = 'personal_wallet' and a.wallet_number = $1`,
      [input.reference.replace(/\s+/g, '')],
    );
    // SCRUM-105: a transfer whose reference is a group account number pays into that (active) group's wallet.
    const groupNumber = wallet ? null : normaliseGroupAccountNumber(input.reference);
    const group = groupNumber ? await maybe(c, `select id, name, wallet_account_id from groups where account_number = $1 and status = 'active' and wallet_account_id is not null`, [groupNumber]) : null;
    if (group) {
      const txnId = await post(c, {
        kind: 'contribution',
        key: `bank:${input.transactionRef}`,
        description: `Bank transfer to ${group.name}${input.payerName ? ` from ${input.payerName}` : ''}`,
        groupId: group.id,
        externalRef: input.transactionRef,
        lines: [
          { accountId: await systemAccount(c, 'BANK_FLOAT'), amount: -input.amount },
          { accountId: group.wallet_account_id, amount: input.amount },
        ],
      });
      await q(
        c,
        `insert into bank_credits (transaction_ref, reference, amount, payer_name, paid_at, status, account_id, ledger_txn_id) values ($1,$2,$3,$4,$5,'credited',$6,$7)`,
        [input.transactionRef, input.reference, input.amount, input.payerName ?? null, input.paidAt ?? null, group.wallet_account_id, txnId],
      );
      await notifyGroup(c, group.id, { kind: 'contribution', title: `${kes(input.amount)} received`, body: `A bank transfer of ${kes(input.amount)} arrived for ${group.name}. Ref ${input.transactionRef}.`, link: `/groups/${group.id}/activity`, dedupeKey: `bank-group:${input.transactionRef}` });
      await evaluateMonitoring(c, txnId);
      return { status: 'credited' as const, duplicate: false, ledgerTxnId: txnId };
    }
    if (!wallet) {
      await q(
        c,
        `insert into bank_credits (transaction_ref, reference, amount, payer_name, paid_at, status) values ($1,$2,$3,$4,$5,'unmatched')`,
        [input.transactionRef, input.reference, input.amount, input.payerName ?? null, input.paidAt ?? null],
      );
      return { status: 'unmatched', duplicate: false, ledgerTxnId: null };
    }
    const txnId = await post(c, {
      kind: 'wallet_deposit',
      key: `bank:${input.transactionRef}`,
      description: 'Added from bank transfer',
      userId: wallet.owner_user_id,
      externalRef: input.transactionRef,
      lines: [
        { accountId: await systemAccount(c, 'BANK_FLOAT'), amount: -input.amount },
        { accountId: wallet.id, amount: input.amount },
      ],
    });
    await q(
      c,
      `insert into bank_credits (transaction_ref, reference, amount, payer_name, paid_at, status, account_id, ledger_txn_id) values ($1,$2,$3,$4,$5,'credited',$6,$7)`,
      [input.transactionRef, input.reference, input.amount, input.payerName ?? null, input.paidAt ?? null, wallet.id, txnId],
    );
    await notify(c, [wallet.owner_user_id], { kind: 'wallet', title: `${kes(input.amount)} added to your wallet`, body: `Your bank transfer of ${kes(input.amount)} has arrived. Ref ${input.transactionRef}.`, link: '/wallet' });
    await evaluateMonitoring(c, txnId);
    return { status: 'credited', duplicate: false, ledgerTxnId: txnId };
  });
}

/** Demo only: an incoming transfer to this wallet, also played on the partner's statement. */
export async function simulateBankCredit(walletNumber: string, amount: number, payerName: string | null) {
  const transactionRef = `BNK${newToken().slice(0, 10).toUpperCase().replace(/[^A-Z0-9]/g, '7')}`;
  await q(pool, `insert into partner_statement_lines (channel, receipt, amount) values ('bank',$1,$2) on conflict (receipt) do nothing`, [transactionRef, amount]);
  const r = await handleBankCredit({ transactionRef, reference: walletNumber, amount, payerName, paidAt: new Date().toISOString() });
  return { ...r, transactionRef };
}

export type RailResult = { ok: boolean; receipt: string | null; reason: string | null };

/**
 * Pay out to a bank account. Simulated: answers after PAYOUT_SIM_DELAY_MS; account numbers
 * ending in 000 are rejected. The simulator also plays the bank's statement line.
 */
export function sendBankTransfer(w: { ref: string; amount: number; accountNumber: string }, done: (r: RailResult) => Promise<unknown>) {
  const fail = w.accountNumber.endsWith('000');
  const receipt = `BT${newToken().slice(0, 10).toUpperCase().replace(/[^A-Z0-9]/g, '7')}`;
  setTimeout(() => {
    (async () => {
      if (!fail) await q(pool, `insert into partner_statement_lines (channel, receipt, amount) values ('bank',$1,$2) on conflict (receipt) do nothing`, [receipt, -w.amount]);
      await done(fail ? { ok: false, receipt: null, reason: 'Bank rejected: account number not found' } : { ok: true, receipt, reason: null });
    })().catch((e) => console.error('[bank-sim]', (e as Error).message));
  }, Number(process.env.PAYOUT_SIM_DELAY_MS ?? 3000)).unref();
}

