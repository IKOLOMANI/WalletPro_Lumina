/**
 * M-Pesa integration (BL-030, BL-043; SCRUM-24, SCRUM-33).
 *
 * Two senders share one set of callbacks: the simulator (default, and always in DEMO_MODE
 * without credentials) and Safaricom Daraja (src/daraja.ts), selected by MPESA_* variables.
 * Callbacks, idempotency and ledger postings are the same for both.
 */
import { timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import { config } from './config.js';
import { afterCommit, maybe, one, pool, q, tx } from './db.js';
import { AppError } from './http.js';
import { kes, post, reverse, systemAccount } from './ledger.js';
import { notify, notifyGroup } from './notify.js';
import { hmac, newToken } from './security.js';
import { b2cPayment, DarajaError, darajaConfig, stkPush, stkQuery, type DarajaConfig } from './daraja.js';

/** Active Daraja settings, or null for the simulator. Throws on partial or unsafe config. */
export function mpesaConfig(): DarajaConfig | null {
  return darajaConfig(process.env, config.demoMode);
}

/** 'simulator' | 'daraja-sandbox' | 'daraja-production' (B2C may still be simulated in sandbox). */
export function mpesaMode(): string {
  const cfg = mpesaConfig();
  return cfg ? `daraja-${cfg.env}${cfg.b2c ? '' : ' (B2C simulated)'}` : 'simulator';
}

/** Secret carried in callback URLs so only Safaricom (who received the URL) can post to them. */
export const CALLBACK_KEY = () => hmac('mpesa-callback').slice(0, 24);

function callbackUrl(cfg: DarajaConfig, path: string) {
  return `${cfg.publicBaseUrl}${path}?key=${CALLBACK_KEY()}`;
}

/**
 * Callback hardening: the URL key must match (constant-time) and, when MPESA_CALLBACK_IPS is set,
 * the request must come from an allowed address. Throws 401/403; logs the source, never the key.
 */
export function assertCallbackSource(key: unknown, ip: string, kind: string) {
  const want = Buffer.from(CALLBACK_KEY());
  const got = Buffer.from(typeof key === 'string' ? key : '');
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    console.warn(`[mpesa] rejected ${kind} callback from ${ip}: bad key`);
    throw new AppError(401, 'BAD_KEY', 'Invalid callback key');
  }
  const allow = mpesaConfig()?.callbackIps;
  if (allow && !allow.includes(ip)) {
    console.warn(`[mpesa] rejected ${kind} callback from ${ip}: address not allowed`);
    throw new AppError(403, 'FORBIDDEN', 'Callback source not allowed');
  }
}

/**
 * The address a callback really came from. The server trusts X-Forwarded-For (trustProxy), whose
 * left-most entries the caller controls, so count MPESA_TRUSTED_PROXY_HOPS (default 1, e.g. Render's
 * load balancer) back from the socket address instead.
 */
export function callbackSourceIp(xff: string | string[] | undefined, socketIp: string | undefined): string {
  const hops = Math.max(0, Number(process.env.MPESA_TRUSTED_PROXY_HOPS ?? 1));
  const chain = [...String(Array.isArray(xff) ? xff.join(',') : xff ?? '').split(',').map((x) => x.trim()).filter(Boolean), socketIp ?? ''];
  return (chain[chain.length - 1 - hops] ?? chain[0] ?? '').replace(/^::ffff:/, '');
}

/** Callback bodies are kept long-term: mask payer numbers (2547XX***123) so the log holds no full MSISDN. */
export function maskMsisdns(v: unknown): unknown {
  const mask = (t: string) => t.replace(/(\+?254\d{3})\d{3}(\d{3})/g, '$1***$2');
  if (typeof v === 'string') return mask(v);
  if (typeof v === 'number' && /^254\d{9}$/.test(String(v))) return mask(String(v));
  if (Array.isArray(v)) return v.map(maskMsisdns);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskMsisdns(x)]));
  return v;
}

/** Keep every accepted callback for operations and disputes (append-only, payer numbers masked). */
export async function logCallback(kind: 'stk' | 'b2c_result' | 'b2c_timeout', ref: string | null, ip: string | null, outcome: string, body: unknown) {
  await q(pool, `insert into mpesa_callbacks (kind, ref, source_ip, outcome, body) values ($1,$2,$3,$4,$5)`, [kind, ref, ip, outcome, JSON.stringify(maskMsisdns(body ?? {}))]).catch((e) =>
    console.error('[mpesa] could not log callback', (e as Error).message),
  );
}

export type StkPurpose = 'group_contribution' | 'savings_deposit' | 'loan_repayment';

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
  const cfg = mpesaConfig();
  const values = [input.userId, input.phone, input.amount, input.purpose, input.groupId ?? null, input.savingsAccountId ?? null, input.loanId ?? null];
  if (!cfg) {
    return one(
      c,
      `insert into mpesa_stk_requests (checkout_request_id, user_id, phone, amount, purpose, group_id, savings_account_id, loan_id)
       values ($8,$1,$2,$3,$4,$5,$6,$7) returning id, checkout_request_id, amount, phone, status, created_at`,
      [...values, `ws_CO_${Date.now()}_${newToken().slice(0, 10)}`],
    );
  }
  if (input.amount % 100 !== 0) throw new AppError(400, 'WHOLE_SHILLINGS', 'M-Pesa payments are in whole shillings. Enter an amount without cents.');
  // The request row is committed on its own connection BEFORE the prompt is sent, so whatever happens
  // to the caller's transaction afterwards, a payment the customer makes can always be matched and
  // credited (by its callback, or by the status query job). push_state tracks the hand-off.
  const row = await one(
    pool,
    `insert into mpesa_stk_requests (checkout_request_id, user_id, phone, amount, purpose, group_id, savings_account_id, loan_id, provider, push_state)
     values ($8,$1,$2,$3,$4,$5,$6,$7,'daraja','sending') returning id`,
    [...values, `wp_pending_${newToken().slice(0, 16)}`],
  );
  let r;
  try {
    r = await stkPush(cfg, { phone: input.phone, amountCents: input.amount, description: STK_DESC[input.purpose], callbackUrl: callbackUrl(cfg, '/api/mpesa/stk/callback') });
  } catch (e) {
    const err = e instanceof DarajaError ? e : new DarajaError((e as Error).message, 'ERROR', false, true);
    console.warn('[mpesa] STK push failed', err.code, err.message);
    if (err.definite || !err.sent) {
      await q(pool, `update mpesa_stk_requests set status = 'failed', push_state = 'refused', result_code = -4, result_desc = $2, completed_at = app_now() where id = $1 and status = 'pending'`, [row.id, `Prompt not sent (${err.code})`]);
      throw new AppError(502, 'MPESA_UNAVAILABLE', 'M-Pesa could not send the payment prompt right now. No money was taken. Please try again in a moment.');
    }
    // No answer: the prompt may have reached the phone. Leave the row 'sending' so a callback can still be matched.
    throw new AppError(502, 'MPESA_UNCONFIRMED', 'We could not confirm the M-Pesa prompt. If it reached your phone and you pay, the payment will be credited automatically.');
  }
  // A fast callback may already have adopted the row (see settleStk); only fill in what is still missing.
  await q(
    pool,
    `update mpesa_stk_requests set checkout_request_id = $2, merchant_request_id = $3, push_state = 'sent' where id = $1 and push_state = 'sending'`,
    [row.id, r.checkoutRequestId, r.merchantRequestId || null],
  );
  return one(c, `select id, checkout_request_id, amount, phone, status, created_at from mpesa_stk_requests where id = $1`, [row.id]);
}

const STK_DESC: Record<StkPurpose, string> = { group_contribution: 'Contribution', savings_deposit: 'Savings', loan_repayment: 'Loan payment' };

/** Daraja-style callback body. */
export function stkCallbackBody(checkoutId: string, ok: boolean, amount: number, phone: string, receipt?: string, desc?: string, merchantRequestId?: string | null) {
  return {
    Body: {
      stkCallback: {
        MerchantRequestID: merchantRequestId ?? `mr-${checkoutId.slice(-8)}`,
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

type StkOutcome =
  | { ok: true; receipt: string | null; amountCents: number | null; phone: string | null; desc: string; source: 'callback' | 'status_query' }
  | { ok: false; code: number; desc: string; source: 'callback' | 'status_query' };

/**
 * BL-030: the balance changes only after a confirmed result, and a repeated callback credits
 * once. The stk row is locked, so concurrent duplicates (and a callback racing the status
 * query job) serialise; only the first one to see `pending` acts.
 */
async function settleStk(checkoutId: string, out: StkOutcome, merchantId?: string): Promise<{ status: string; duplicate: boolean }> {
  return tx(null, async (c) => {
    let stk = await maybe(c, `select * from mpesa_stk_requests where checkout_request_id = $1 for update`, [checkoutId]);
    if (!stk && out.source === 'callback' && out.ok && out.phone && out.amountCents !== null) {
      // The callback beat us to recording Daraja's CheckoutRequestID (or the server stopped between the
      // push and that update). Adopt the one unconfirmed push for this payer and amount, if exactly one.
      const cands = await q(
        c,
        `select * from mpesa_stk_requests where push_state = 'sending' and status = 'pending' and phone = $1 and amount = $2
            and created_at > app_now() - interval '15 minutes' for update`,
        [out.phone, out.amountCents],
      );
      if (cands.length === 1) {
        await q(c, `update mpesa_stk_requests set checkout_request_id = $2, merchant_request_id = $3, push_state = 'sent' where id = $1`, [cands[0].id, checkoutId, merchantId ?? null]);
        stk = { ...cands[0], checkout_request_id: checkoutId, merchant_request_id: merchantId ?? null, push_state: 'sent' };
      }
    }
    if (!stk) throw new AppError(404, 'NOT_FOUND', 'Unknown checkout request');
    if (stk.merchant_request_id && merchantId && merchantId !== stk.merchant_request_id) {
      throw new AppError(400, 'BAD_CALLBACK', 'MerchantRequestID does not match');
    }
    if (out.source === 'callback') await q(c, `update mpesa_stk_requests set callback_count = callback_count + 1 where id = $1`, [stk.id]);
    if (stk.status !== 'pending') {
      // Resolved earlier by the status query, which has no receipt: keep the one the late callback brings.
      if (out.ok && out.receipt && !stk.receipt && stk.status === 'succeeded') {
        await q(c, `update mpesa_stk_requests set receipt = $2 where id = $1`, [stk.id, out.receipt]);
        if ((out.amountCents !== null && out.amountCents !== stk.amount) || (out.phone && out.phone !== stk.phone)) {
          // Credited by the status query for the requested amount; the late callback disagrees.
          afterCommit(c, () => void alertOps(`STK ${stk.checkout_request_id} was credited ${kes(stk.amount)} by status query, but the late callback (receipt ${out.receipt}) reports a different amount or payer. Check before closing.`).catch(() => {}));
        }
      }
      return { status: stk.status, duplicate: true };
    }

    if (!out.ok) {
      await q(c, `update mpesa_stk_requests set status = 'failed', result_code = $2, result_desc = $3, resolved_by = $4, completed_at = app_now() where id = $1`, [stk.id, out.code, out.desc, out.source]);
      await notify(c, [stk.user_id], { kind: 'payment_failed', title: 'Payment not completed', body: `${kes(stk.amount)}: ${out.desc}. No money was taken.` });
      return { status: 'failed', duplicate: false };
    }
    if (out.source === 'callback' && !out.receipt) throw new AppError(400, 'BAD_CALLBACK', 'Missing receipt');
    // Never credit a different amount or payer than requested; park it for operations
    // (reconciliation raises the receipt as missing in the ledger).
    const park = async (why: string, code: number) => {
      await q(c, `update mpesa_stk_requests set status = 'failed', result_code = $4, result_desc = $2, receipt = $3, resolved_by = $5, completed_at = app_now() where id = $1`, [stk.id, why, out.receipt, code, out.source]);
      return { status: 'failed', duplicate: false };
    };
    if (out.amountCents !== null && out.amountCents !== stk.amount) return park(`Amount mismatch: paid ${out.amountCents}`, -1);
    if (out.phone && out.phone !== stk.phone) return park('Phone mismatch: paid from a different number', -2);

    const handler = creditHandlers[stk.purpose as StkPurpose];
    if (!handler) throw new Error(`No handler for ${stk.purpose}`);
    // The status query has no M-Pesa receipt; the checkout id is the reference until a statement or late callback supplies one.
    const txnId = await handler(c, stk, out.receipt ?? stk.checkout_request_id);
    await q(c, `update mpesa_stk_requests set status = 'succeeded', result_code = 0, result_desc = $2, receipt = $3, ledger_txn_id = $4, resolved_by = $5, completed_at = app_now() where id = $1`, [stk.id, out.desc, out.receipt, txnId, out.source]);
    return { status: 'succeeded', duplicate: false };
  });
}

/** Daraja STK callback (also produced by the simulator). */
export async function handleStkCallback(body: any): Promise<{ status: string; duplicate: boolean }> {
  const cb = body?.Body?.stkCallback;
  if (!cb?.CheckoutRequestID || typeof cb.CheckoutRequestID !== 'string' || cb.ResultCode === undefined) throw new AppError(400, 'BAD_CALLBACK', 'Malformed callback');
  if (Number(cb.ResultCode) !== 0) {
    return settleStk(cb.CheckoutRequestID, { ok: false, code: Number(cb.ResultCode), desc: String(cb.ResultDesc ?? 'Payment not completed'), source: 'callback' }, cb.MerchantRequestID);
  }
  const items: any[] = Array.isArray(cb.CallbackMetadata?.Item) ? cb.CallbackMetadata.Item : [];
  const val = (n: string) => items.find((i) => i?.Name === n)?.Value;
  const receipt = String(val('MpesaReceiptNumber') ?? '');
  const amount = Number(val('Amount'));
  // Safaricom may mask the payer's number; only compare a full 2547XXXXXXXX / 2541XXXXXXXX value.
  const rawPhone = String(val('PhoneNumber') ?? '');
  const phone = /^254[17]\d{8}$/.test(rawPhone) ? `+${rawPhone}` : null;
  return settleStk(
    cb.CheckoutRequestID,
    { ok: true, receipt: receipt || null, amountCents: Number.isFinite(amount) ? Math.round(amount * 100) : -1, phone, desc: String(cb.ResultDesc ?? 'Processed'), source: 'callback' },
    cb.MerchantRequestID,
  );
}

/**
 * STK status query job: Daraja requests with no callback after a few minutes are asked about
 * directly, so a lost callback never leaves a payment hanging. Runs only with Daraja configured.
 */
export async function resolveStuckStk(): Promise<{ checked: number; succeeded: number; failed: number; pending: number } | { skipped: string }> {
  const cfg = mpesaConfig();
  if (!cfg) return { skipped: 'simulator' };
  const afterSecs = Number(process.env.MPESA_STK_QUERY_AFTER_SECONDS ?? 120);
  // Pushes that never got Daraja's CheckoutRequestID cannot be queried. STK prompts expire within
  // minutes, so after 15 minutes park them (no "no money taken" message: a matching statement line
  // still shows up in reconciliation if the customer did pay).
  await q(
    pool,
    `update mpesa_stk_requests set status = 'failed', result_code = -3, result_desc = 'M-Pesa never confirmed the payment prompt', completed_at = app_now()
      where push_state = 'sending' and status = 'pending' and created_at < app_now() - interval '15 minutes'`,
  );
  const rows = await q(
    pool,
    `update mpesa_stk_requests set query_count = query_count + 1, last_query_at = app_now()
      where id in (select id from mpesa_stk_requests
                    where status = 'pending' and provider = 'daraja' and push_state = 'sent'
                      and created_at < app_now() - make_interval(secs => $1)
                      and (last_query_at is null or last_query_at < app_now() - interval '1 minute')
                      and query_count < 20
                    order by created_at limit 25 for update skip locked)
      returning checkout_request_id`,
    [afterSecs],
  );
  const out = { checked: rows.length, succeeded: 0, failed: 0, pending: 0 };
  for (const { checkout_request_id: id } of rows) {
    try {
      const r = await stkQuery(cfg, id);
      if (r.state === 'processing') {
        out.pending++;
        continue;
      }
      const res =
        r.resultCode === 0
          ? await settleStk(id, { ok: true, receipt: null, amountCents: null, phone: null, desc: r.resultDesc, source: 'status_query' })
          : await settleStk(id, { ok: false, code: r.resultCode, desc: r.resultDesc || 'Payment not completed', source: 'status_query' });
      if (!res.duplicate) res.status === 'succeeded' ? out.succeeded++ : out.failed++;
    } catch (e) {
      out.pending++;
      console.warn('[mpesa] STK query failed', e instanceof DarajaError ? e.code : '', (e as Error).message);
    }
  }
  return out;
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
    return handleStkCallback(stkCallbackBody(checkoutId, false, stk.amount, stk.phone, undefined, outcome === 'insufficient' ? 'The balance is insufficient for the transaction' : 'Request cancelled by user', stk.merchant_request_id));
  }
  const receipt = stk.receipt ?? mpesaReceipt();
  await q(pool, `insert into partner_statement_lines (channel, receipt, amount) values ('mpesa_c2b',$1,$2) on conflict (receipt) do nothing`, [receipt, stk.amount]);
  return handleStkCallback(stkCallbackBody(checkoutId, true, stk.amount, stk.phone, receipt, undefined, stk.merchant_request_id));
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
  const cfg = input.channel === 'mpesa_b2c' ? mpesaConfig() : null;
  if (cfg?.b2c) {
    if (input.amount % 100 !== 0) throw new AppError(400, 'WHOLE_SHILLINGS', 'M-Pesa payouts are in whole shillings. Use an amount without cents.');
    const p = await one(
      c,
      `insert into payouts (request_id, channel, amount, destination, partner_ref, provider, send_state) values ($1,$2,$3,$4,$5,'daraja','queued') returning id`,
      [input.requestId, input.channel, input.amount, input.destination, partnerRef],
    );
    // Send only once the debit is committed: a rollback after sending would pay out money the ledger never moved.
    afterCommit(c, () => void dispatchPayout(partnerRef).catch((e) => console.error('[mpesa] dispatch failed', (e as Error).message)));
    return { payoutId: p.id, ledgerTxnId };
  }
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

export async function completePayout(partnerRef: string, ok: boolean, reason: string | null, mpesaReceipt: string | null = null) {
  return tx(null, async (c) => {
    const p = await maybe(c, `select * from payouts where partner_ref = $1 for update`, [partnerRef]);
    if (!p || p.status !== 'processing') return; // idempotent
    if (ok) {
      await q(c, `update payouts set status = 'succeeded', mpesa_receipt = coalesce($2, mpesa_receipt), completed_at = app_now() where id = $1`, [p.id, mpesaReceipt]);
      // The simulator also plays the partner's statement. Real statements are imported separately.
      if (p.provider === 'simulator') {
        await q(c, `insert into partner_statement_lines (channel, receipt, amount) values ($1,$2,$3) on conflict (receipt) do nothing`, [p.channel === 'bank' ? 'bank' : 'mpesa_b2c', partnerRef, -p.amount]);
      }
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
 * Hand a queued payout to Daraja B2C. The row moves queued -> sending before the call, so a
 * payout is sent at most once: if Daraja never answers we do not resend (operations check it
 * with Safaricom; it shows as a stuck payout). A definite refusal returns the money.
 */
export async function dispatchPayout(partnerRef: string): Promise<'sent' | 'refused' | 'unknown' | 'requeued' | 'skipped'> {
  const cfg = mpesaConfig();
  if (!cfg?.b2c) return 'skipped';
  const p = await maybe(
    pool,
    `update payouts set send_state = 'sending', send_attempts = send_attempts + 1
      where partner_ref = $1 and send_state = 'queued' and status = 'processing' and provider = 'daraja' returning *`,
    [partnerRef],
  );
  if (!p) return 'skipped';
  try {
    const r = await b2cPayment(cfg, {
      originatorConversationId: partnerRef,
      phone: p.destination,
      amountCents: p.amount,
      remarks: 'WalletPro payout',
      resultUrl: callbackUrl(cfg, '/api/mpesa/b2c/result'),
      timeoutUrl: callbackUrl(cfg, '/api/mpesa/b2c/timeout'),
      occasion: partnerRef,
    });
    await q(pool, `update payouts set send_state = 'sent', conversation_id = $2 where id = $1`, [p.id, r.conversationId || null]);
    return 'sent';
  } catch (e) {
    const err = e instanceof DarajaError ? e : new DarajaError((e as Error).message, 'ERROR', false, true);
    console.warn('[mpesa] B2C send', err.code, err.message);
    if (!err.sent) {
      await q(pool, `update payouts set send_state = 'queued' where id = $1`, [p.id]);
      return 'requeued';
    }
    if (err.definite) {
      await completePayout(partnerRef, false, `M-Pesa did not accept the payout (${err.code})`);
      return 'refused';
    }
    await flagPayout(p.id, `Payout ${partnerRef} (${kes(p.amount)}) was sent to M-Pesa but got no answer. It will not be resent. Confirm its status with Safaricom.`);
    return 'unknown';
  }
}

/** Alert operations about a payout once (repeated callbacks or retries do not re-alert). */
async function flagPayout(id: string, message: string) {
  const r = await q(pool, `update payouts set attention_at = app_now() where id = $1 and attention_at is null returning id`, [id]);
  if (r.length) await alertOps(message);
}

/** Job: send payouts whose immediate dispatch did not happen (restart, token outage). */
export async function dispatchQueuedPayouts(): Promise<{ sent: number; other: number } | { skipped: string }> {
  if (!mpesaConfig()?.b2c) return { skipped: 'simulator' };
  const rows = await q(pool, `select partner_ref from payouts where send_state = 'queued' and status = 'processing' and created_at < app_now() - interval '30 seconds' order by created_at limit 25`);
  let sent = 0;
  for (const r of rows) if ((await dispatchPayout(r.partner_ref)) === 'sent') sent++;
  return { sent, other: rows.length - sent };
}

const resultParams = (r: any): Record<string, unknown> => {
  const list = r?.ResultParameters?.ResultParameter;
  const arr = Array.isArray(list) ? list : list ? [list] : [];
  return Object.fromEntries(arr.filter((x: any) => x?.Key).map((x: any) => [x.Key, x.Value]));
};

async function findPayout(r: any) {
  const ref = typeof r?.OriginatorConversationID === 'string' ? r.OriginatorConversationID : null;
  const conv = typeof r?.ConversationID === 'string' ? r.ConversationID : null;
  if (!ref && !conv) throw new AppError(400, 'BAD_CALLBACK', 'Malformed callback');
  const p = await maybe(pool, `select * from payouts where provider = 'daraja' and (partner_ref = $1 or (conversation_id is not null and conversation_id = $2)) limit 1`, [ref, conv]);
  if (!p) throw new AppError(404, 'NOT_FOUND', 'Unknown payout');
  return p;
}

/** Daraja B2C ResultURL. Settles the payout once; a failure reverses the debit. */
export async function handleB2cResult(body: any): Promise<{ status: string; duplicate: boolean; ref: string }> {
  const r = body?.Result;
  const p = await findPayout(r);
  if (p.status !== 'processing') return { status: p.status, duplicate: true, ref: p.partner_ref };
  if (r.ResultCode === undefined) throw new AppError(400, 'BAD_CALLBACK', 'Malformed callback');
  if (Number(r.ResultCode) !== 0) {
    await completePayout(p.partner_ref, false, String(r.ResultDesc ?? 'M-Pesa payout failed'));
    return { status: 'failed', duplicate: false, ref: p.partner_ref };
  }
  const params = resultParams(r);
  const amount = Number(params.TransactionAmount);
  if (Number.isFinite(amount) && Math.round(amount * 100) !== p.amount) {
    // Leave it processing for operations: money left, but not the amount we asked for.
    await flagPayout(p.id, `Payout ${p.partner_ref}: M-Pesa reports ${amount} KES sent, expected ${kes(p.amount)}.`);
    return { status: 'amount_mismatch', duplicate: false, ref: p.partner_ref };
  }
  const receipt = typeof r.TransactionID === 'string' && r.TransactionID ? r.TransactionID : String(params.TransactionReceipt ?? '') || null;
  await completePayout(p.partner_ref, true, null, receipt);
  return { status: 'succeeded', duplicate: false, ref: p.partner_ref };
}

/**
 * Daraja QueueTimeOutURL. A timeout does not prove the money stayed: keep the payout processing
 * (no reversal) and ask operations to confirm with Safaricom before returning funds.
 */
export async function handleB2cTimeout(body: any): Promise<{ status: string; ref: string }> {
  const p = await findPayout(body?.Result);
  if (p.status !== 'processing') return { status: p.status, ref: p.partner_ref };
  const r = await q(pool, `update payouts set timed_out_at = app_now() where id = $1 and timed_out_at is null returning id`, [p.id]);
  if (r.length) await alertOps(`Payout ${p.partner_ref} (${kes(p.amount)}) timed out at Safaricom. Confirm its status before returning funds.`);
  return { status: 'timeout', ref: p.partner_ref };
}

async function alertOps(body: string) {
  await tx(null, async (c) => {
    const staff = await q(c, `select id from users where roles && array['ops','admin']`);
    await notify(c, staff.map((s) => s.id), { kind: 'payout_attention', title: 'Payout needs attention', body, link: '/ops' });
  });
}

export { notifyGroup };
