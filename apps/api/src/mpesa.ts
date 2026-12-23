/**
 * M-Pesa integration, simulated for the MVP (BL-030, BL-043).
 *
 * The simulator speaks the same shapes as Safaricom Daraja: STK push requests produce a
 * CheckoutRequestID, results arrive on the callback URL, and B2C payouts report back
 * asynchronously. Swapping in the real Daraja client only replaces `sendStkPush` and
 * `sendB2C`; callbacks, idempotency and ledger postings stay the same.
 */
import { assertPayoutRail } from './rails.js';
import type pg from 'pg';
import { maybe, one, pool, q, tx } from './db.js';
import { AppError } from './http.js';
import { kes, post, reverse, systemAccount } from './ledger.js';
import { notify, notifyGroup } from './notify.js';
import { newToken } from './security.js';

export type StkPurpose = 'group_contribution' | 'savings_deposit' | 'loan_repayment' | 'wallet_deposit';

type CreditHandler = (c: pg.PoolClient, stk: any, receipt: string) => Promise<string>; // returns ledger txn id
const creditHandlers: Partial<Record<StkPurpose, CreditHandler>> = {};
export function onStkSuccess(purpose: StkPurpose, fn: CreditHandler) {
  creditHandlers[purpose] = fn;
}

const after = (ms: number, fn: () => Promise<unknown>) =>
  setTimeout(() => fn().catch((e) => console.error('[mpesa-sim]', e)), ms).unref();

export async function initiateStk(
  c: pg.PoolClient,
  input: { userId: string; phone: string; amount: number; purpose: StkPurpose; groupId?: string; savingsAccountId?: string; loanId?: string },
) {
  const checkout = `ws_CO_${Date.now()}_${newToken().slice(0, 10)}`;
  const row = await one(
    c,
    `insert into mpesa_stk_requests (checkout_request_id, user_id, phone, amount, purpose, group_id, savings_account_id, loan_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8) returning id, checkout_request_id, amount, phone, status, created_at`,
    [checkout, input.userId, input.phone, input.amount, input.purpose, input.groupId ?? null, input.savingsAccountId ?? null, input.loanId ?? null],
  );
  return row;
}

/** Daraja-style callback body. */
export function stkCallbackBody(checkoutId: string, ok: boolean, amount: number, phone: string, receipt?: string, desc?: string) {
  return {
    Body: {
      stkCallback: {
        MerchantRequestID: `mr-${checkoutId.slice(-8)}`,
        CheckoutRequestID: checkoutId,
        ResultCode: ok ? 0 : 1032,
        ResultDesc: ok ? 'The service request is processed successfully.' : desc ?? 'Request cancelled by user',
        ...(ok
          ? {
              CallbackMetadata: {
                Item: [
                  { Name: 'Amount', Value: amount / 100 },
                  { Name: 'MpesaReceiptNumber', Value: receipt },
                  { Name: 'PhoneNumber', Value: Number(phone.replace('+', '')) },
                ],
              },
            }
          : {}),
      },
    },
  };
}

/**
 * BL-030: the balance changes only after a confirmed callback, and a repeated callback
 * credits once. The stk row is locked, so concurrent duplicates serialise.
 */
export async function handleStkCallback(body: any): Promise<{ status: string; duplicate: boolean }> {
  const cb = body?.Body?.stkCallback;
  if (!cb?.CheckoutRequestID) throw new AppError(400, 'BAD_CALLBACK', 'Malformed callback');
  return tx(null, async (c) => {
    const stk = await maybe(c, `select * from mpesa_stk_requests where checkout_request_id = $1 for update`, [cb.CheckoutRequestID]);
    if (!stk) throw new AppError(404, 'NOT_FOUND', 'Unknown checkout request');
    await q(c, `update mpesa_stk_requests set callback_count = callback_count + 1 where id = $1`, [stk.id]);
    if (stk.status !== 'pending') return { status: stk.status, duplicate: true };

    if (Number(cb.ResultCode) !== 0) {
      await q(c, `update mpesa_stk_requests set status = 'failed', result_code = $2, result_desc = $3, completed_at = app_now() where id = $1`, [stk.id, cb.ResultCode, cb.ResultDesc]);
      await notify(c, [stk.user_id], { kind: 'payment_failed', title: 'Payment not completed', body: `${kes(stk.amount)}: ${cb.ResultDesc}. No money was taken.` });
      return { status: 'failed', duplicate: false };
    }
    const items: any[] = cb.CallbackMetadata?.Item ?? [];
    const val = (n: string) => items.find((i) => i.Name === n)?.Value;
    const receipt = String(val('MpesaReceiptNumber') ?? '');
    const paid = Math.round(Number(val('Amount')) * 100);
    if (!receipt) throw new AppError(400, 'BAD_CALLBACK', 'Missing receipt');
    if (paid !== stk.amount) {
      // Never credit a different amount than requested; park it for operations.
      await q(c, `update mpesa_stk_requests set status = 'failed', result_code = -1, result_desc = $2, receipt = $3, completed_at = app_now() where id = $1`, [stk.id, `Amount mismatch: paid ${paid}`, receipt]);
      return { status: 'failed', duplicate: false };
    }
    const handler = creditHandlers[stk.purpose as StkPurpose];
    if (!handler) throw new Error(`No handler for ${stk.purpose}`);
    const txnId = await handler(c, stk, receipt);
    await q(c, `update mpesa_stk_requests set status = 'succeeded', result_code = 0, result_desc = $2, receipt = $3, ledger_txn_id = $4, completed_at = app_now() where id = $1`, [stk.id, cb.ResultDesc, receipt, txnId]);
    return { status: 'succeeded', duplicate: false };
  });
}

export function mpesaReceipt(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789';
  let s = 'T';
  for (let i = 0; i < 9; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

/** Simulated customer action on the STK prompt; also records Safaricom's side for reconciliation. */
export async function simulateCustomer(checkoutId: string, outcome: 'success' | 'cancelled' | 'insufficient') {
  const stk = await maybe(pool, `select * from mpesa_stk_requests where checkout_request_id = $1`, [checkoutId]);
  if (!stk) throw new AppError(404, 'NOT_FOUND', 'Unknown checkout request');
  if (outcome !== 'success') {
    return handleStkCallback(stkCallbackBody(checkoutId, false, stk.amount, stk.phone, undefined, outcome === 'insufficient' ? 'The balance is insufficient for the transaction' : 'Request cancelled by user'));
  }
  const receipt = stk.receipt ?? mpesaReceipt();
  await q(pool, `insert into partner_statement_lines (channel, receipt, amount) values ('mpesa_c2b',$1,$2) on conflict (receipt) do nothing`, [receipt, stk.amount]);
  return handleStkCallback(stkCallbackBody(checkoutId, true, stk.amount, stk.phone, receipt));
}

// ---------------- Payouts (B2C / bank) ----------------

type PayoutDone = (c: pg.PoolClient, payout: any, ok: boolean) => Promise<void>;
const payoutDone: PayoutDone[] = [];
export function onPayoutResult(fn: PayoutDone) {
  payoutDone.push(fn);
}

/**
 * BL-043: money leaves the wallet when the payout is sent; a failure reverses that posting
 * (linked to the original) so the funds return to the wallet.
 */
export async function startPayout(
  c: pg.PoolClient,
  input: { requestId: string | null; channel: 'mpesa_b2c' | 'bank'; amount: number; destination: string; fromAccountId: string; groupId: string | null; userId: string; description: string; kind: string },
): Promise<{ payoutId: string; ledgerTxnId: string }> {
  assertPayoutRail(input.channel); // fail closed: no real rail and not demo mode means nothing is posted
  const float = await systemAccount(c, input.channel === 'bank' ? 'BANK_FLOAT' : 'MPESA_FLOAT');
  const partnerRef = `${input.channel === 'bank' ? 'BNK' : 'B2C'}${newToken().slice(0, 10).toUpperCase()}`;
  const ledgerTxnId = await post(c, {
    kind: input.kind,
    key: `payout:${partnerRef}`,
    description: input.description,
    groupId: input.groupId,
    userId: input.userId,
    externalRef: partnerRef,
    lines: [
      { accountId: input.fromAccountId, amount: -input.amount },
      { accountId: float, amount: input.amount },
    ],
  });
  const p = await one(
    c,
    `insert into payouts (request_id, channel, amount, destination, partner_ref) values ($1,$2,$3,$4,$5) returning id`,
    [input.requestId, input.channel, input.amount, input.destination, partnerRef],
  );
  // Simulated partner answers asynchronously. Demo rule: destinations ending in 999 (M-Pesa) or 000 (bank) fail.
  const fail = input.channel === 'bank' ? input.destination.endsWith('000') : input.destination.endsWith('999');
  after(Number(process.env.PAYOUT_SIM_DELAY_MS ?? 3000), () =>
    completePayout(partnerRef, !fail, fail ? (input.channel === 'bank' ? 'Bank rejected: account number not found' : 'Recipient number is not registered for M-Pesa') : null),
  );
  return { payoutId: p.id, ledgerTxnId };
}

export async function completePayout(partnerRef: string, ok: boolean, reason: string | null) {
  return tx(null, async (c) => {
    const p = await maybe(c, `select * from payouts where partner_ref = $1 for update`, [partnerRef]);
    if (!p || p.status !== 'processing') return; // idempotent
    if (ok) {
      await q(c, `update payouts set status = 'succeeded', completed_at = app_now() where id = $1`, [p.id]);
      await q(c, `insert into partner_statement_lines (channel, receipt, amount) values ($1,$2,$3) on conflict (receipt) do nothing`, [p.channel === 'bank' ? 'bank' : 'mpesa_b2c', partnerRef, -p.amount]);
    } else {
      await q(c, `update payouts set status = 'failed', failure_reason = $2, completed_at = app_now() where id = $1`, [p.id, reason]);
      const original = await one(c, `select id from ledger_transactions where idempotency_key = $1`, [`payout:${partnerRef}`]);
      await reverse(c, original.id, `payout failed: ${reason}`, null);
    }
    const fresh = await one(c, `select * from payouts where id = $1`, [p.id]);
    for (const fn of payoutDone) await fn(c, fresh, ok);
  });
}

/**
 * SCRUM-104: B2C send for a wallet withdrawal. Unlike startPayout, nothing is posted here: the
 * wallet holds the funds with a reservation and posts the debit only when the result is a success.
 * Simulated: answers after PAYOUT_SIM_DELAY_MS; numbers ending in 999 fail. The simulator also
 * plays Safaricom's statement line for reconciliation.
 */
export function sendMpesaWithdrawal(
  w: { ref: string; amount: number; phone: string },
  done: (r: { ok: boolean; receipt: string | null; reason: string | null }) => Promise<unknown>,
) {
  const fail = w.phone.endsWith('999');
  const receipt = mpesaReceipt();
  after(Number(process.env.PAYOUT_SIM_DELAY_MS ?? 3000), async () => {
    if (!fail) await q(pool, `insert into partner_statement_lines (channel, receipt, amount) values ('mpesa_b2c',$1,$2) on conflict (receipt) do nothing`, [receipt, -w.amount]);
    await done(fail ? { ok: false, receipt: null, reason: 'Recipient number is not registered for M-Pesa' } : { ok: true, receipt, reason: null });
  });
}

export { notifyGroup };
