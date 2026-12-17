/**
 * My wallet (SCRUM-104). A member's own money: the personal_wallet ledger account, loaded from
 * M-Pesa (STK push) or a bank transfer and withdrawn to M-Pesa or a bank account.
 *
 * Money rules: integer cents; every movement through post() with an idempotency key; a
 * withdrawal holds the funds with reserve() until the rail answers, then the hold is consumed
 * (and the debit posted) on success or released on failure. Contract: docs/api/my-wallet.md.
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { config } from '../config.js';
import { maybe, one, pool, q, tx } from '../db.js';
import { AppError, bad, conflict, me, notFound, parse } from '../http.js';
import { availability, closeReservation, ensurePersonalWallet, kes, post, reserve, resolveWallet, systemAccount } from '../ledger.js';
import { kesAmount } from '../money.js';
import { initiateStk, onStkSuccess, sendMpesaWithdrawal } from '../mpesa.js';
import { bankDepositsUnavailable, bankPayInConfig, bankPayInDetails, checkBankCallbackKey, handleBankCredit, sendBankTransfer, simulateBankCredit, type RailResult } from '../bank.js';
import { assertNoWithdrawalHold } from '../holds.js';
import { assertPayoutRail } from '../rails.js';
import { evaluateMonitoring } from '../monitoring.js';
import { notify } from '../notify.js';
import { maskPhone, newToken, normalisePhone, verifyPin } from '../security.js';

const PASSCODE_LOCK_MINUTES = 30;

/** Withdrawal limits in cents (config; KES values in env). */
export function withdrawalLimits() {
  const kesEnv = (name: string, dflt: number) => Math.round(Number(process.env[name] ?? dflt) * 100);
  return {
    minWithdrawal: 1000, // KES 10 (ticket)
    maxWithdrawal: kesEnv('WALLET_WITHDRAW_MAX_KES', 150_000),
    maxWithdrawalPerDay: kesEnv('WALLET_WITHDRAW_DAILY_MAX_KES', 300_000),
  };
}

// Wallet top-up confirmed by M-Pesa: credit the member's wallet (once; the stk row is locked).
onStkSuccess('wallet_deposit', async (c, stk, receipt) => {
  // SCRUM-102: the wallet chosen at top-up, or Main (also if that wallet was closed meanwhile).
  const chosen = stk.wallet_account_id
    ? await maybe(c, `select account_id, name from user_wallets where account_id = $1 and user_id = $2 and closed_at is null`, [stk.wallet_account_id, stk.user_id])
    : null;
  const walletId = chosen?.account_id ?? (await ensurePersonalWallet(c, stk.user_id));
  const txnId = await post(c, {
    kind: 'wallet_deposit',
    key: `stk:${stk.checkout_request_id}`,
    description: 'Added from M-Pesa',
    userId: stk.user_id,
    externalRef: receipt,
    lines: [
      { accountId: await systemAccount(c, 'MPESA_FLOAT'), amount: -stk.amount },
      { accountId: walletId, amount: stk.amount },
    ],
  });
  await notify(c, [stk.user_id], { kind: 'wallet', title: `${kes(stk.amount)} added to your wallet`, body: `Your M-Pesa top-up is confirmed. M-Pesa ref ${receipt}.`, link: '/wallet' });
  await evaluateMonitoring(c, txnId);
  return txnId;
});

function withdrawalView(w: any) {
  return {
    id: w.id,
    ref: w.ref,
    method: w.method,
    destination: w.method === 'mpesa' ? maskPhone(w.destination) : `•••• ${String(w.destination).slice(-4)}`,
    bankCode: w.bank_code ?? null,
    amount: Number(w.amount),
    status: w.status,
    receipt: w.receipt,
    failureReason: w.failure_reason,
    createdAt: w.created_at,
    completedAt: w.completed_at,
  };
}

async function walletRow(c: pg.PoolClient, userId: string, walletId?: string | null) {
  const id = await resolveWallet(c, userId, walletId);
  return one(
    c,
    `select a.id, a.wallet_number, u.full_name, w.name, w.is_main from accounts a join users u on u.id = a.owner_user_id join user_wallets w on w.account_id = a.id where a.id = $1`,
    [id],
  );
}

const walletQuery = z.object({ walletId: z.string().uuid().optional() });

async function withdrawnToday(c: pg.PoolClient | pg.Pool, userId: string): Promise<number> {
  return Number(
    (await one(
      c,
      `select coalesce(sum(amount),0)::bigint as n from wallet_withdrawals
        where user_id = $1 and status in ('processing','succeeded')
          and (created_at at time zone 'Africa/Nairobi')::date = (app_now() at time zone 'Africa/Nairobi')::date`,
      [userId],
    )).n,
  );
}

/**
 * Check the 4-digit passcode (the sign-in PIN). Wrong answers count towards the same lock as
 * sign-in. The counter is written outside any money transaction so a refusal still records it.
 */
export async function checkPasscode(userId: string, passcode: string) {
  const u = await one(pool, `select pin_hash, pin_failed_attempts, pin_locked_until > app_now() as locked from users where id = $1`, [userId]);
  if (u.locked) throw new AppError(423, 'PASSCODE_LOCKED', `Too many wrong passcodes. Try again in ${PASSCODE_LOCK_MINUTES} minutes.`);
  if (u.pin_hash && (await verifyPin(passcode, u.pin_hash))) {
    if (u.pin_failed_attempts > 0) await q(pool, `update users set pin_failed_attempts = 0 where id = $1`, [userId]);
    return;
  }
  const attempts = u.pin_failed_attempts + 1;
  if (attempts >= config.pinMaxAttempts) {
    await q(pool, `update users set pin_failed_attempts = 0, pin_locked_until = app_now() + make_interval(mins => $2) where id = $1`, [userId, PASSCODE_LOCK_MINUTES]);
    throw new AppError(423, 'PASSCODE_LOCKED', `Too many wrong passcodes. Try again in ${PASSCODE_LOCK_MINUTES} minutes.`);
  }
  await q(pool, `update users set pin_failed_attempts = $2 where id = $1`, [userId, attempts]);
  const left = config.pinMaxAttempts - attempts;
  throw new AppError(403, 'WRONG_PASSCODE', `That passcode is not correct. ${left} ${left === 1 ? 'try' : 'tries'} left.`);
}

/**
 * The rail's answer for a withdrawal. Idempotent: only a processing withdrawal changes.
 * Success: post the debit (wallet → float), consume the hold, store the receipt.
 * Failure: release the hold (the money was never moved) and record the reason.
 */
export async function completeWithdrawal(ref: string, result: RailResult) {
  return tx(null, async (c) => {
    const w = await maybe(c, `select * from wallet_withdrawals where ref = $1 for update`, [ref]);
    if (!w || w.status !== 'processing') return w ? withdrawalView(w) : null;
    if (result.ok) {
      const txnId = await post(c, {
        kind: 'wallet_withdrawal',
        key: `withdrawal:${w.id}`,
        description: w.method === 'mpesa' ? 'Withdrawn to M-Pesa' : 'Withdrawn to bank account',
        userId: w.user_id,
        externalRef: result.receipt,
        lines: [
          { accountId: w.account_id, amount: -Number(w.amount) },
          { accountId: await systemAccount(c, w.method === 'mpesa' ? 'MPESA_FLOAT' : 'BANK_FLOAT'), amount: Number(w.amount) },
        ],
      });
      await closeReservation(c, w.reservation_id, 'consumed');
      await q(c, `update wallet_withdrawals set status = 'succeeded', receipt = $2, ledger_txn_id = $3, completed_at = app_now() where id = $1`, [w.id, result.receipt, txnId]);
      await notify(c, [w.user_id], { kind: 'withdrawal', title: 'Withdrawal sent', body: `${kes(Number(w.amount))} was sent ${w.method === 'mpesa' ? 'to your M-Pesa' : 'to your bank account'}. Ref ${result.receipt}.`, link: '/wallet' });
      await evaluateMonitoring(c, txnId);
    } else {
      await closeReservation(c, w.reservation_id, 'released');
      const reason = result.reason ?? 'The payment could not be completed';
      await q(c, `update wallet_withdrawals set status = 'failed', failure_reason = $2, completed_at = app_now() where id = $1`, [w.id, reason]);
      await notify(c, [w.user_id], { kind: 'withdrawal', title: 'Withdrawal failed: money returned', body: `${kes(Number(w.amount))} could not be sent: ${reason}. The money is back in your wallet.`, link: '/wallet' });
    }
    return withdrawalView(await one(c, `select * from wallet_withdrawals where id = $1`, [w.id]));
  });
}

function dispatchWithdrawal(w: any) {
  const done = (r: RailResult) => completeWithdrawal(w.ref, r);
  if (w.method === 'mpesa') sendMpesaWithdrawal({ ref: w.ref, amount: Number(w.amount), phone: w.destination }, done);
  else sendBankTransfer({ ref: w.ref, amount: Number(w.amount), accountNumber: w.destination }, done);
}

/** Wallet entries for one member, newest first, keyset-paginated. */
async function walletLines(accountId: string, opts: { direction?: 'in' | 'out'; month?: string; before?: number; limit: number; ascending?: boolean }) {
  return q(
    pool,
    `select e.id as cursor, t.id, t.kind, t.description, t.external_ref, t.created_at, e.amount,
            case when e.amount > 0 then 'in' else 'out' end as direction, t.reverses_id,
            a.name as account_name, a.kind as account_kind -- kept for the current Savings page
       from ledger_entries e join ledger_transactions t on t.id = e.transaction_id join accounts a on a.id = e.account_id
      where e.account_id = $1
        and ($2::text is null or ($2 = 'in' and e.amount > 0) or ($2 = 'out' and e.amount < 0))
        and ($3::text is null or to_char(t.created_at at time zone 'Africa/Nairobi', 'YYYY-MM') = $3)
        and ($4::bigint is null or e.id < $4)
      order by e.id ${opts.ascending ? 'asc' : 'desc'}
      limit $5`,
    [accountId, opts.direction ?? null, opts.month ?? null, opts.before ?? null, opts.limit],
  );
}

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must look like 2026-12');

export default async function myWalletRoutes(app: FastifyInstance) {
  const user = { policy: { auth: 'user' } as const };
  const kyc = { policy: { auth: 'user', kyc: true } as const };

  app.get('/api/wallet', { config: user }, async (req) => {
    const u = me(req);
    const { walletId } = parse(walletQuery, req.query);
    return tx(u.id, async (c) => {
      const w = await walletRow(c, u.id, walletId);
      const bal = await availability(c, w.id);
      const pending = await q(c, `select * from wallet_withdrawals where account_id = $1 and status = 'processing' order by created_at desc`, [w.id]);
      return {
        wallet: {
          id: w.id,
          name: w.name,
          isMain: w.is_main,
          number: w.wallet_number,
          maskedNumber: `•••• ${String(w.wallet_number).slice(-4)}`,
          holderName: w.full_name,
          currency: 'KES',
          balance: Number(bal.balance),
          held: Number(bal.reserved),
          available: Number(bal.available),
        },
        limits: { ...withdrawalLimits(), withdrawnToday: await withdrawnToday(c, u.id) },
        pending: pending.map(withdrawalView),
      };
    });
  });

  // AT2/AT3: top up via M-Pesa STK. Credited only on the confirmed (idempotent) callback.
  app.post('/api/wallet/deposits/mpesa', { config: kyc }, async (req) => {
    const u = me(req);
    const body = parse(
      z.object({ amount: kesAmount(10, 250_000).refine((c) => c % 100 === 0, 'M-Pesa takes whole shillings'), phone: z.string().optional(), walletId: z.string().uuid().optional() }),
      req.body,
    );
    const phone = body.phone ? normalisePhone(body.phone) : u.phone;
    if (!phone) throw bad('VALIDATION', 'Enter a Kenyan M-Pesa number, e.g. 0712 345 678');
    return tx(u.id, async (c) => {
      const target = await resolveWallet(c, u.id, body.walletId);
      const checkout = await initiateStk(c, { userId: u.id, phone, amount: body.amount, purpose: 'wallet_deposit' });
      await q(c, `update mpesa_stk_requests set wallet_account_id = $2 where checkout_request_id = $1`, [checkout.checkout_request_id, target]);
      return { checkout, message: `Check your phone ${phone} and enter your M-Pesa PIN to add ${kes(body.amount)}.` };
    });
  });

  app.get('/api/wallet/deposits/bank', { config: user }, async (req) => {
    const u = me(req);
    const { walletId } = parse(walletQuery, req.query);
    const w = await tx(u.id, (c) => walletRow(c, u.id, walletId));
    return bankPayInDetails(w.wallet_number);
  });

  // Bank partner webhook (keyed URL, idempotent on the bank's transaction reference).
  app.post('/api/bank/credits/callback', { config: { policy: { auth: 'public' } } }, async (req) => {
    if (!checkBankCallbackKey((req.query as any)?.key)) throw new AppError(401, 'BAD_KEY', 'Invalid callback key');
    if (!bankPayInConfig()) throw bankDepositsUnavailable(); // no pay-in account configured: credit nothing
    const b = parse(
      z.object({ transactionRef: z.string().min(4).max(64), reference: z.string().min(4).max(40), amount: kesAmount(1, 10_000_000), payerName: z.string().max(120).optional(), paidAt: z.string().optional() }),
      req.body,
    );
    const r = await handleBankCredit(b);
    return { ok: true, status: r.status, duplicate: r.duplicate };
  });

  // AT4 (demo): an incoming bank transfer to my own wallet.
  app.post('/api/demo/bank/credit', { config: user }, async (req) => {
    if (!config.demoMode) throw notFound();
    const u = me(req);
    const { amount, walletId } = parse(z.object({ amount: kesAmount(10, 1_000_000), walletId: z.string().uuid().optional() }), req.body);
    const w = await tx(u.id, (c) => walletRow(c, u.id, walletId));
    const r = await simulateBankCredit(w.wallet_number, amount, w.full_name);
    return { status: r.status, transactionRef: r.transactionRef, amount };
  });

  // AT5/AT6: withdraw to own M-Pesa or to a bank account. Passcode, limits, then a hold.
  app.post('/api/wallet/withdraw', { config: kyc }, async (req) => {
    const u = me(req);
    await assertNoWithdrawalHold(pool, u.id); // first: a paused account gets the hold message whatever else is wrong
    const lim = withdrawalLimits();
    const body = parse(
      z.object({
        amount: kesAmount(lim.minWithdrawal / 100, 10_000_000),
        passcode: z.string({ required_error: 'Enter your passcode' }).regex(/^\d{4}$/, 'Passcode must be 4 digits'),
        method: z.enum(['mpesa', 'bank']).default('mpesa'),
        bank: z
          .object({
            bankCode: z.string().trim().regex(/^[0-9A-Z]{2,11}$/i, 'Choose your bank'),
            accountName: z.string().trim().min(2, 'Enter the account name').max(80),
            accountNumber: z.string().trim().regex(/^\d{6,20}$/, 'Account number should be 6 to 20 digits'),
          })
          .optional(),
        clientRef: z.string().trim().min(1).max(64).optional(),
        walletId: z.string().uuid().optional(),
      }),
      req.body,
    );
    assertPayoutRail(body.method === 'bank' ? 'bank' : 'mpesa_b2c'); // before the passcode, a hold or any debit
    if (body.method === 'bank' && !body.bank) throw bad('VALIDATION', 'Enter the bank details');
    if (body.method === 'mpesa' && body.amount % 100 !== 0) throw bad('WHOLE_SHILLINGS', 'M-Pesa withdrawals are in whole shillings.');
    if (body.amount > lim.maxWithdrawal) throw bad('LIMIT_EXCEEDED', `The most you can withdraw at once is ${kes(lim.maxWithdrawal)}.`);

    // A retry with the same clientRef returns the original withdrawal (no second hold).
    if (body.clientRef) {
      const prior = await maybe(pool, `select * from wallet_withdrawals where user_id = $1 and client_ref = $2`, [u.id, body.clientRef]);
      if (prior) return { withdrawal: withdrawalView(prior), message: 'This withdrawal was already requested.', duplicate: true };
    }
    await checkPasscode(u.id, body.passcode);

    let w: any = null;
    try {
      w = await tx(u.id, async (c) => {
      await assertNoWithdrawalHold(c, u.id); // 24 h pause after a passcode reset (before any hold is taken)
      // One member's withdrawals run one at a time: the daily limit spans all their wallets.
      await q(c, `select pg_advisory_xact_lock(hashtext($1))`, [`withdraw:${u.id}`]);
      const walletId = await resolveWallet(c, u.id, body.walletId);
      await one(c, `select id from accounts where id = $1 for update`, [walletId]);
      // Re-check under the lock: a concurrent retry with the same clientRef may have committed meanwhile.
      if (body.clientRef && (await maybe(c, `select 1 from wallet_withdrawals where user_id = $1 and client_ref = $2`, [u.id, body.clientRef]))) return null;
      const used = await withdrawnToday(c, u.id);
      if (used + body.amount > lim.maxWithdrawalPerDay) {
        throw conflict('DAILY_LIMIT', `You can withdraw up to ${kes(lim.maxWithdrawalPerDay)} a day. ${kes(Math.max(0, lim.maxWithdrawalPerDay - used))} is left today.`);
      }
      const bal = await availability(c, walletId);
      if (body.amount > bal.available) throw conflict('INSUFFICIENT_FUNDS', `You can withdraw up to ${kes(Number(bal.available))}.`);
      const ref = `WD${newToken().slice(0, 10).toUpperCase().replace(/[^A-Z0-9]/g, '7')}`;
      const reservationId = await reserve(c, walletId, body.amount, `Withdrawal ${ref}`, null);
      return one(
        c,
        `insert into wallet_withdrawals (ref, user_id, account_id, amount, method, destination, bank_code, account_name, client_ref, reservation_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
        [ref, u.id, walletId, body.amount, body.method, body.method === 'mpesa' ? u.phone : body.bank!.accountNumber, body.bank?.bankCode ?? null, body.bank?.accountName ?? null, body.clientRef ?? null, reservationId],
      );
      });
    } catch (e: any) {
      // unique(user_id, client_ref) lost a race: the whole tx rolled back, so no hold was left behind.
      if (!(e?.code === '23505' && body.clientRef)) throw e;
    }
    if (!w) {
      const prior = await maybe(pool, `select * from wallet_withdrawals where user_id = $1 and client_ref = $2`, [u.id, body.clientRef]);
      if (prior) return { withdrawal: withdrawalView(prior), message: 'This withdrawal was already requested.', duplicate: true };
      throw conflict('DUPLICATE_REQUEST', 'This withdrawal is already being processed. Please check your wallet.');
    }
    dispatchWithdrawal(w); // after commit: the rail only ever sees a held, recorded withdrawal
    const view = withdrawalView(w);
    return { withdrawal: view, message: `${kes(body.amount)} is on its way to ${view.destination}.` };
  });

  app.get('/api/wallet/withdrawals/:id', { config: user }, async (req) => {
    const u = me(req);
    const id = (req.params as any).id;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Withdrawal not found');
    const w = await maybe(pool, `select * from wallet_withdrawals where id = $1 and user_id = $2`, [id, u.id]);
    if (!w) throw notFound('Withdrawal not found');
    return { withdrawal: withdrawalView(w) };
  });

  app.get('/api/wallet/transactions', { config: user }, async (req) => {
    const u = me(req);
    const qy = parse(walletQuery.extend({ direction: z.enum(['in', 'out']).optional(), month: month.optional(), before: z.coerce.number().int().positive().optional() }), req.query);
    const walletId = await tx(u.id, (c) => resolveWallet(c, u.id, qy.walletId));
    const items = await walletLines(walletId, { ...qy, limit: 25 });
    return { items, nextCursor: items.length === 25 ? items[items.length - 1].cursor : null };
  });

  // Monthly statement: JSON for the screen, CSV/PDF to download.
  app.get('/api/wallet/statement', { config: user }, async (req, reply) => {
    const u = me(req);
    const qy = parse(walletQuery.extend({ month, format: z.enum(['json', 'csv', 'pdf']).default('json') }), req.query);
    const w = await tx(u.id, (c) => walletRow(c, u.id, qy.walletId));
    const opening = Number(
      (await one(
        pool,
        `select coalesce(sum(e.amount),0)::bigint as b from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
          where e.account_id = $1 and to_char(t.created_at at time zone 'Africa/Nairobi', 'YYYY-MM') < $2`,
        [w.id, qy.month],
      )).b,
    );
    const lines = await walletLines(w.id, { month: qy.month, limit: 100000, ascending: true });
    const totalIn = lines.filter((l) => l.amount > 0).reduce((s, l) => s + Number(l.amount), 0);
    const totalOut = lines.filter((l) => l.amount < 0).reduce((s, l) => s - Number(l.amount), 0);
    const closing = opening + totalIn - totalOut;
    const statement = { month: qy.month, walletName: w.name, walletNumber: `•••• ${String(w.wallet_number).slice(-4)}`, holderName: w.full_name, opening, closing, totalIn, totalOut, lines };
    if (qy.format === 'json') return statement;

    const fmtDate = (d: Date) => new Date(d).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short' });
    const file = `WalletPro-wallet-statement-${qy.month}`;
    if (qy.format === 'csv') {
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const rows = [
        ['Date', 'Description', 'Type', 'In (KES)', 'Out (KES)', 'Reference', 'Transaction ID'].join(','),
        ...lines.map((l) =>
          [fmtDate(l.created_at), l.description, l.kind, l.amount > 0 ? (l.amount / 100).toFixed(2) : '', l.amount < 0 ? (-l.amount / 100).toFixed(2) : '', l.external_ref, l.id].map(esc).join(','),
        ),
        ['', 'Opening balance', '', '', '', '', ''].map(esc).join(',') + `,${(opening / 100).toFixed(2)}`,
        ['', 'Closing balance', '', '', '', '', ''].map(esc).join(',') + `,${(closing / 100).toFixed(2)}`,
      ];
      reply.header('content-type', 'text/csv; charset=utf-8');
      reply.header('content-disposition', `attachment; filename="${file}.csv"`);
      return rows.join('\n');
    }
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    reply.header('content-type', 'application/pdf');
    reply.header('content-disposition', `attachment; filename="${file}.pdf"`);
    doc.fontSize(16).text(`${w.is_main ? 'My wallet' : w.name}: statement`);
    doc.fontSize(9).fillColor('#555').text(`${w.full_name} · Wallet ${statement.walletNumber} · ${qy.month} · generated ${fmtDate(new Date())}`);
    doc.moveDown().fillColor('#000').fontSize(10);
    doc.text(`Opening balance: ${kes(opening)}   Money in: ${kes(totalIn)}   Money out: ${kes(totalOut)}   Closing balance: ${kes(closing)}`);
    doc.moveDown().fontSize(9);
    for (const l of lines) {
      if (doc.y > 770) doc.addPage();
      doc.text(`${fmtDate(l.created_at)}  ${l.description}  ${l.external_ref ?? ''}  ${l.amount > 0 ? '+' : '−'}${kes(Math.abs(Number(l.amount)))}`);
    }
    if (!lines.length) doc.text('No transactions this month.');
    doc.end();
    return reply.send(doc);
  });
}
