import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { assertNoWithdrawalHold } from '../holds.js';
import { maybe, one, pool, q, today, tx } from '../db.js';
import { availability, ensurePersonalWallet, kes, post, systemAccount } from '../ledger.js';
import { bad, conflict, me, notFound, parse } from '../http.js';
import { kesAmount } from '../money.js';
import { initiateStk, onPayoutResult, onStkSuccess, startPayout } from '../mpesa.js';
import { evaluateMonitoring } from '../monitoring.js';
import { notify } from '../notify.js';

// Savings deposit confirmed by M-Pesa (BL-050).
onStkSuccess('savings_deposit', async (c, stk, receipt) => {
  const sa = await one(c, `select s.*, p.lock_days, p.name from savings_accounts s join savings_products p on p.id = s.product_id where s.id = $1`, [stk.savings_account_id]);
  const txnId = await post(c, {
    kind: 'savings_deposit',
    key: `stk:${stk.checkout_request_id}`,
    description: `Deposit to ${sa.name}`,
    userId: stk.user_id,
    externalRef: receipt,
    lines: [
      { accountId: await systemAccount(c, 'MPESA_FLOAT'), amount: -stk.amount },
      { accountId: sa.account_id, amount: stk.amount },
    ],
  });
  if (sa.lock_days > 0 && !sa.locked_until) {
    await q(c, `update savings_accounts set locked_until = app_now() + make_interval(days => $2) where id = $1`, [sa.id, sa.lock_days]);
  }
  await notify(c, [stk.user_id], { kind: 'savings', title: `${kes(stk.amount)} saved`, body: `Your deposit to ${sa.name} is confirmed. M-Pesa ref ${receipt}.`, link: '/savings' });
  await evaluateMonitoring(c, txnId);
  return txnId;
});

// Personal withdrawals (no group request) report back here.
onPayoutResult(async (c, payout, ok) => {
  if (payout.request_id) return;
  const owner = await maybe(
    c,
    `select a.owner_user_id from ledger_transactions t join ledger_entries e on e.transaction_id = t.id join accounts a on a.id = e.account_id
      where t.idempotency_key = $1 and a.owner_user_id is not null limit 1`,
    [`payout:${payout.partner_ref}`],
  );
  if (!owner) return;
  await notify(c, [owner.owner_user_id], ok
    ? { kind: 'withdrawal', title: 'Withdrawal sent', body: `${kes(payout.amount)} was sent to your M-Pesa. Ref ${payout.partner_ref}.`, link: '/savings' }
    : { kind: 'withdrawal', title: 'Withdrawal failed — money returned', body: `${kes(payout.amount)} could not be sent: ${payout.failure_reason}. The money is back in your account.`, link: '/savings' });
});

/** Annual rate in force for a product on a date (BL-051: changes apply from their effective date only). */
export async function rateOn(c: pg.PoolClient | pg.Pool, productId: string, date: string): Promise<number> {
  const r = await maybe(c, `select annual_rate_bps from savings_product_rates where product_id = $1 and effective_from <= $2 order by effective_from desc limit 1`, [productId, date]);
  return r?.annual_rate_bps ?? 0;
}

async function accountView(c: pg.PoolClient | pg.Pool, sa: any, day: string) {
  const bal = await availability(c as pg.PoolClient, sa.account_id);
  const accrued = await one(
    c,
    `select coalesce(sum(a.amount),0)::bigint as amount from interest_accruals a
      where a.savings_account_id = $1 and not exists (
        select 1 from interest_credits ic where ic.savings_account_id = a.savings_account_id and ic.period_month = date_trunc('month', a.accrual_date)::date)`,
    [sa.id],
  );
  const earned = await one(c, `select coalesce(sum(net),0)::bigint as net, coalesce(sum(tax),0)::bigint as tax from interest_credits where savings_account_id = $1`, [sa.id]);
  return {
    id: sa.id, product_id: sa.product_id, product: sa.product_name, description: sa.description, min_balance: sa.min_balance, lock_days: sa.lock_days,
    locked_until: sa.locked_until, opened_at: sa.opened_at, balance: bal.balance, available: bal.available,
    annual_rate_bps: await rateOn(c, sa.product_id, day), accrued_unpaid: accrued.amount, interest_paid_net: earned.net, tax_withheld: earned.tax,
  };
}

export default async function savingsRoutes(app: FastifyInstance) {
  const kyc = { policy: { auth: 'user', kyc: true } as const };

  app.get('/api/savings', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const day = await today(pool);
    const rows = await q(
      pool,
      `select s.*, p.name as product_name, p.description, p.min_balance, p.lock_days from savings_accounts s join savings_products p on p.id = s.product_id where s.user_id = $1 order by s.opened_at`,
      [u.id],
    );
    const accounts = [];
    for (const r of rows) accounts.push(await accountView(pool, r, day));
    const products = await q(pool, `select id, name, description, min_balance, lock_days from savings_products where active order by name`);
    for (const p of products) p.annual_rate_bps = await rateOn(pool, p.id, day);
    const wallet = await maybe(pool, `select id, balance from accounts where owner_user_id = $1 and kind = 'personal_wallet'`, [u.id]);
    return { accounts, products, wallet: { balance: wallet?.balance ?? 0 } };
  });

  app.post('/api/savings/open', { config: kyc }, async (req) => {
    const u = me(req);
    const { productId } = parse(z.object({ productId: z.string().uuid() }), req.body);
    return tx(u.id, async (c) => {
      const p = await maybe(c, `select * from savings_products where id = $1 and active`, [productId]);
      if (!p) throw notFound('Product not found');
      const exists = await maybe(c, `select id from savings_accounts where user_id = $1 and product_id = $2`, [u.id, productId]);
      if (exists) throw conflict('ALREADY_OPEN', `You already have a ${p.name} account.`);
      const acct = await one(c, `insert into accounts (kind, name, owner_user_id) values ('savings', $1, $2) returning id`, [`${u.full_name}: ${p.name}`, u.id]);
      const sa = await one(c, `insert into savings_accounts (user_id, product_id, account_id) values ($1,$2,$3) returning id`, [u.id, productId, acct.id]);
      return { id: sa.id };
    });
  });

  app.post('/api/savings/:id/deposit', { config: kyc }, async (req) => {
    const u = me(req);
    const { amount } = parse(z.object({ amount: kesAmount(10, 500_000) }), req.body);
    return tx(u.id, async (c) => {
      const sa = await maybe(c, `select * from savings_accounts where id = $1 and user_id = $2`, [(req.params as any).id, u.id]);
      if (!sa) throw notFound('Savings account not found');
      const stk = await initiateStk(c, { userId: u.id, phone: u.phone, amount, purpose: 'savings_deposit', savingsAccountId: sa.id });
      return { checkout: stk, message: `Check your phone and enter your M-Pesa PIN to save ${kes(amount)}.` };
    });
  });

  // BL-050: withdrawal to the user's own M-Pesa needs no approvals.
  app.post('/api/savings/:id/withdraw', { config: kyc }, async (req) => {
    const u = me(req);
    const { amount } = parse(z.object({ amount: kesAmount(10, 500_000) }), req.body);
    return tx(u.id, async (c) => {
      await assertNoWithdrawalHold(c, u.id);
      const sa = await maybe(
        c,
        `select s.*, p.name, p.min_balance, s.locked_until > app_now() as locked from savings_accounts s join savings_products p on p.id = s.product_id where s.id = $1 and s.user_id = $2`,
        [(req.params as any).id, u.id],
      );
      if (!sa) throw notFound('Savings account not found');
      if (sa.locked) throw conflict('LOCKED', `This account is locked until ${new Date(sa.locked_until).toLocaleDateString('en-KE', { dateStyle: 'medium' })}.`);
      const bal = await availability(c, sa.account_id);
      if (amount > bal.available) throw conflict('INSUFFICIENT_FUNDS', `You can withdraw up to ${kes(bal.available)}.`);
      const remaining = bal.balance - amount;
      if (remaining > 0 && remaining < sa.min_balance) throw conflict('MIN_BALANCE', `${sa.name} needs at least ${kes(sa.min_balance)} left in it, or withdraw everything.`);
      const out = await startPayout(c, {
        requestId: null, channel: 'mpesa_b2c', amount, destination: u.phone, fromAccountId: sa.account_id, groupId: null, userId: u.id,
        description: `Withdrawal from ${sa.name} to M-Pesa`, kind: 'savings_withdrawal',
      });
      await evaluateMonitoring(c, out.ledgerTxnId);
      return { ok: true, message: `${kes(amount)} is on its way to ${u.phone}.` };
    });
  });

  // Personal wallet (money received from groups and loans) -> own M-Pesa.
  app.post('/api/wallet/withdraw', { config: kyc }, async (req) => {
    const u = me(req);
    const { amount } = parse(z.object({ amount: kesAmount(10, 500_000) }), req.body);
    return tx(u.id, async (c) => {
      await assertNoWithdrawalHold(c, u.id);
      const acct = await ensurePersonalWallet(c, u.id);
      const bal = await availability(c, acct);
      if (amount > bal.available) throw conflict('INSUFFICIENT_FUNDS', `You can withdraw up to ${kes(bal.available)}.`);
      await startPayout(c, { requestId: null, channel: 'mpesa_b2c', amount, destination: u.phone, fromAccountId: acct, groupId: null, userId: u.id, description: 'Wallet withdrawal to M-Pesa', kind: 'payout' });
      return { ok: true, message: `${kes(amount)} is on its way to ${u.phone}.` };
    });
  });

  app.get('/api/wallet/transactions', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const items = await q(
      pool,
      `select t.id, t.kind, t.description, t.external_ref, t.created_at, e.amount, a.kind as account_kind, a.name as account_name, t.reverses_id
         from ledger_entries e join ledger_transactions t on t.id = e.transaction_id join accounts a on a.id = e.account_id
        where a.owner_user_id = $1 order by e.id desc limit 100`,
      [u.id],
    );
    return { items };
  });

  // BL-053: monthly statement with interest and withholding tax.
  app.get('/api/savings/:id/statement', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const { month } = parse(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }), req.query);
    const sa = await maybe(
      pool,
      `select s.*, p.name as product_name, p.description, p.min_balance, p.lock_days from savings_accounts s join savings_products p on p.id = s.product_id where s.id = $1 and s.user_id = $2`,
      [(req.params as any).id, u.id],
    );
    if (!sa) throw notFound('Savings account not found');
    const start = `${month}-01`;
    const opening = await one(
      pool,
      `select coalesce(sum(amount),0)::bigint as b from ledger_entries where account_id = $1 and (created_at at time zone 'Africa/Nairobi')::date < $2::date`,
      [sa.account_id, start],
    );
    const lines = await q(
      pool,
      `select t.created_at, t.kind, t.description, t.external_ref, e.amount from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
        where e.account_id = $1 and (t.created_at at time zone 'Africa/Nairobi')::date >= $2::date
          and (t.created_at at time zone 'Africa/Nairobi')::date < ($2::date + interval '1 month')::date order by e.id`,
      [sa.account_id, start],
    );
    const accruals = await q(pool, `select accrual_date, balance, annual_rate_bps, amount from interest_accruals where savings_account_id = $1 and date_trunc('month', accrual_date) = $2::date order by accrual_date`, [sa.id, start]);
    const credit = await maybe(pool, `select gross, tax, net, wht_rate_bps, created_at from interest_credits where savings_account_id = $1 and period_month = $2::date`, [sa.id, start]);
    const closing = opening.b + lines.reduce((s, l) => s + l.amount, 0);
    return {
      account: { id: sa.id, product: sa.product_name },
      month, opening: opening.b, closing, lines, accruals,
      interest: credit ?? { gross: accruals.reduce((s, a) => s + a.amount, 0), tax: null, net: null, wht_rate_bps: null, pending: true },
    };
  });
}

// ---------------- Jobs (BL-052) ----------------

/** Daily accrual for every day up to yesterday that hasn't been accrued yet (catches up after downtime). */
export async function accrueInterest(): Promise<number> {
  const yesterday = (await one(pool, `select ((app_now() at time zone 'Africa/Nairobi')::date - 1)::text as d`)).d;
  const accts = await q(pool, `select s.id, s.account_id, s.product_id, (s.opened_at at time zone 'Africa/Nairobi')::date::text as opened from savings_accounts s`);
  let n = 0;
  for (const sa of accts) {
    const last = await one(pool, `select coalesce(max(accrual_date), ($2::date - 1))::text as d from interest_accruals where savings_account_id = $1`, [sa.id, sa.opened]);
    const days = await q(pool, `select d::date::text as d from generate_series($1::date + 1, $2::date, interval '1 day') d`, [last.d, yesterday]);
    for (const { d } of days) {
      // End-of-day balance for that date.
      const bal = await one(
        pool,
        `select coalesce(sum(amount),0)::bigint as b from ledger_entries where account_id = $1 and (created_at at time zone 'Africa/Nairobi')::date <= $2::date`,
        [sa.account_id, d],
      );
      const bps = await rateOn(pool, sa.product_id, d);
      // Rounded to 2 decimals of KES (whole cents).
      const amount = Math.round((bal.b * bps) / 10000 / 365);
      await q(pool, `insert into interest_accruals values ($1,$2,$3,$4,$5) on conflict do nothing`, [sa.id, d, bal.b, bps, amount]);
      n++;
    }
  }
  return n;
}

/** Credit each finished month's accrued interest as one balanced posting, net of withholding tax. */
export async function creditMonthlyInterest(): Promise<number> {
  const enabled = await maybe(pool, `select value from platform_settings where key = 'interest_crediting_enabled'`);
  if (!enabled || enabled.value !== true) return 0; // BL-094: off until finance signs off the funding model
  const due = await q(
    pool,
    `select a.savings_account_id, date_trunc('month', a.accrual_date)::date::text as month, sum(a.amount)::bigint as gross
       from interest_accruals a
      where date_trunc('month', a.accrual_date) < date_trunc('month', (app_now() at time zone 'Africa/Nairobi')::date)
        and not exists (select 1 from interest_credits c where c.savings_account_id = a.savings_account_id and c.period_month = date_trunc('month', a.accrual_date)::date)
      group by 1, 2 having sum(a.amount) > 0`,
  );
  const whtBps = Number((await one(pool, `select value from platform_settings where key = 'wht_rate_bps'`)).value);
  for (const d of due) {
    await tx(null, async (c) => {
      const sa = await one(c, `select s.*, p.name from savings_accounts s join savings_products p on p.id = s.product_id where s.id = $1`, [d.savings_account_id]);
      const tax = Math.round((d.gross * whtBps) / 10000);
      const net = d.gross - tax;
      const monthName = new Date(`${d.month}T00:00:00Z`).toLocaleString('en-KE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      const txnId = await post(c, {
        kind: 'interest_credit',
        key: `interest:${sa.id}:${d.month}`,
        description: `${monthName} interest on ${sa.name} (gross ${kes(d.gross)}, tax ${kes(tax)})`,
        userId: sa.user_id,
        lines: [
          { accountId: await systemAccount(c, 'INTEREST_EXPENSE'), amount: -d.gross },
          { accountId: sa.account_id, amount: net },
          { accountId: await systemAccount(c, 'WHT_PAYABLE'), amount: tax },
        ],
      });
      await q(c, `insert into interest_credits (savings_account_id, period_month, gross, tax, net, wht_rate_bps, ledger_txn_id) values ($1,$2,$3,$4,$5,$6,$7)`, [sa.id, d.month, d.gross, tax, net, whtBps, txnId]);
      await notify(c, [sa.user_id], { kind: 'interest', title: `${kes(net)} interest earned`, body: `${monthName} interest on ${sa.name}: ${kes(d.gross)} gross, ${kes(tax)} withholding tax.`, link: '/savings' });
    });
  }
  return due.length;
}

void bad;
