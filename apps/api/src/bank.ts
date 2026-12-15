/**
 * Bank integration, simulated until a bank partner is signed (SCRUM-104).
 *
 * Same pattern as mpesa.ts: the "send" half (pay-out to a bank account) and the pay-in details
 * are the only partner-specific parts. Incoming transfers arrive on a keyed, idempotent credit
 * callback and are posted to the ledger exactly once. A real bank adapter replaces
 * `sendBankTransfer` and calls `handleBankCredit` from its webhook; nothing else changes.
 */
import { timingSafeEqual } from 'node:crypto';
import { maybe, pool, q, tx } from './db.js';
import { AppError } from './http.js';
import { kes, post, systemAccount } from './ledger.js';
import { evaluateMonitoring } from './monitoring.js';
import { notify } from './notify.js';
import { hmac, newToken } from './security.js';

/** Where members send bank transfers. Placeholders until the client-funds account is opened. */
export function bankPayInDetails(walletNumber: string) {
  const env = process.env;
  return {
    bankName: env.BANK_PAYIN_BANK_NAME ?? 'Equity Bank Kenya',
    accountName: env.BANK_PAYIN_ACCOUNT_NAME ?? 'WalletPro Lumina Ltd – Client Funds',
    accountNumber: env.BANK_PAYIN_ACCOUNT_NUMBER ?? '0180290000000',
    branch: env.BANK_PAYIN_BRANCH ?? 'Upper Hill',
    swift: env.BANK_PAYIN_SWIFT ?? 'EQBLKENA',
    reference: walletNumber,
    note: 'Use your wallet number as the reference. Money usually arrives within 1 working day.',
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

