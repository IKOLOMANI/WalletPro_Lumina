import type { FastifyInstance } from 'fastify';
import { importMpesaStatement } from '../statements.js';
import { z } from 'zod';
import { maybe, one, pool, q, today, tx } from '../db.js';
import { bad, conflict, forbidden, me, notFound, parse } from '../http.js';
import { kes, reverse } from '../ledger.js';
import { notify, notifyGroup } from '../notify.js';
import { decryptPii, maskPhone, newToken } from '../security.js';
import { rateOn } from './savings.js';

const ops = { policy: { auth: 'user', roles: ['ops', 'admin'] } as const };
const admin = { policy: { auth: 'user', roles: ['admin'] } as const };

/** Next business day (Mon–Fri) after a timestamp, for the 1-business-day KYC review promise (BL-014). */
function addBusinessDay(d: Date): Date {
  const out = new Date(d);
  do out.setDate(out.getDate() + 1);
  while (out.getDay() === 0 || out.getDay() === 6);
  return out;
}

// ---------------- Reconciliation (BL-071) ----------------

export async function reconcile(): Promise<{ matched: number; exceptions: number; newExceptions: number }> {
  return tx(null, async (c) => {
    const run = await one(c, `insert into recon_runs (run_date, matched, exceptions) values ((app_now() at time zone 'Africa/Nairobi')::date, 0, 0) returning id`);
    let matched = 0;
    let newEx = 0;
    const raise = async (kind: string, receipt: string, ledger: number | null, partner: number | null) => {
      const r = await q(
        c,
        `insert into recon_exceptions (run_id, kind, receipt, ledger_amount, partner_amount) values ($1,$2,$3,$4,$5) on conflict (receipt, kind) do nothing returning id`,
        [run.id, kind, receipt, ledger, partner],
      );
      newEx += r.length;
    };
    // Partner side -> ledger.
    const lines = await q(c, `select * from partner_statement_lines`);
    for (const l of lines) {
      const led = await maybe(
        c,
        `select t.id, (select sum(e.amount) from ledger_entries e join accounts a on a.id = e.account_id
                         where e.transaction_id = t.id and a.code in ('MPESA_FLOAT','BANK_FLOAT')) as float_move,
                exists (select 1 from ledger_transactions r where r.reverses_id = t.id) as reversed
           from ledger_transactions t where t.external_ref = $1 and t.kind <> 'reversal' limit 1`,
        [l.receipt],
      );
      // Customer pays in: float goes down by the amount (we owe it to the wallet). Payout: float goes up.
      const expected = l.channel === 'mpesa_c2b' ? -l.amount : -l.amount;
      if (!led || led.reversed) await raise('missing_in_ledger', l.receipt, null, l.amount);
      else if (led.float_move !== expected) await raise('amount_mismatch', l.receipt, -led.float_move, l.amount);
      else matched++;
    }
    // Ledger side -> partner: confirmed money movements the partner has no record of (older than 10 min).
    const orphans = await q(
      c,
      `select t.external_ref, (select sum(e.amount) from ledger_entries e join accounts a on a.id = e.account_id where e.transaction_id = t.id and a.code in ('MPESA_FLOAT','BANK_FLOAT')) as float_move
         from ledger_transactions t
        where t.external_ref is not null and t.kind in ('contribution','savings_deposit','loan_repayment','payout','savings_withdrawal')
          and t.created_at < app_now() - interval '10 minutes'
          and not exists (select 1 from ledger_transactions r where r.reverses_id = t.id)
          and not exists (select 1 from payouts p where p.partner_ref = t.external_ref and p.status = 'processing')
          and not exists (select 1 from partner_statement_lines s where s.receipt = t.external_ref)`,
    );
    for (const o of orphans) await raise('missing_at_partner', o.external_ref, -o.float_move, null);
    const open = await one(c, `select count(*)::int as n from recon_exceptions where status = 'open'`);
    await q(c, `update recon_runs set matched = $2, exceptions = $3 where id = $1`, [run.id, matched, open.n]);
    if (newEx > 0) {
      // Raised to operations straight away (AC: within 1 hour; the job runs every few minutes).
      const staff = await q(c, `select id from users where roles && array['ops','admin']`);
      await notify(c, staff.map((s) => s.id), { kind: 'recon', title: 'Reconciliation exceptions', body: `${newEx} new mismatch(es) between the ledger and partner statements need review.`, link: '/ops/recon' });
    }
    return { matched, exceptions: open.n, newExceptions: newEx };
  });
}

export default async function opsRoutes(app: FastifyInstance) {
  app.get('/api/ops/overview', { config: ops }, async () => {
    const r = await one(
      pool,
      `select (select count(*)::int from users where pin_hash is not null) as users,
              (select count(*)::int from users where kyc_status = 'verified') as verified,
              (select count(*)::int from users where kyc_status = 'in_review') as kyc_queue,
              (select count(*)::int from groups where status = 'active') as active_groups,
              (select count(*)::int from groups) as groups,
              (select coalesce(sum(balance),0)::bigint from accounts where kind in ('group_wallet','group_pot')) as group_funds,
              (select coalesce(sum(balance),0)::bigint from accounts where kind in ('savings','personal_wallet')) as member_funds,
              (select count(*)::int from loans where status = 'active') as active_loans,
              (select count(*)::int from loans where overdue_flag) as overdue_loans,
              (select count(*)::int from recon_exceptions where status = 'open') as recon_open,
              (select count(*)::int from monitoring_alerts where status = 'open') as alerts_open,
              (select count(*)::int from outflow_requests where status = 'pending') as pending_requests,
              (select coalesce(sum(amount),0)::bigint from ledger_entries) as ledger_sum,
              (select count(*)::int from accounts a where a.balance <> (select coalesce(sum(amount),0) from ledger_entries e where e.account_id = a.id)) as balance_mismatches`,
    );
    const clock = await one(pool, `select app_now() as now, offset_seconds from demo_clock`);
    return { ...r, ledgerBalanced: r.ledger_sum === 0 && r.balance_mismatches === 0, clock };
  });

  // BL-015: KYC review queue and decisions (logged with a reason).
  app.get('/api/ops/kyc', { config: ops }, async () => {
    const users = await q(
      pool,
      `select u.id, u.full_name, u.phone, u.national_id_last4, u.date_of_birth, u.kyc_status, u.kyc_attempts, u.created_at,
              (select max(decided_at) from kyc_checks k where k.user_id = u.id) as last_check_at
         from users u where u.kyc_status in ('in_review') order by last_check_at nulls last`,
    );
    const items = [];
    for (const u of users) {
      const checks = await q(pool, `select attempt, status, failure_reason, partner_ref, created_at, decided_at from kyc_checks where user_id = $1 order by attempt`, [u.id]);
      items.push({ ...u, phone: maskPhone(u.phone), checks, decide_by: u.last_check_at ? addBusinessDay(new Date(u.last_check_at)) : null });
    }
    const recent = await q(pool, `select r.decision, r.reason, r.created_at, u.full_name, rv.full_name as reviewer from kyc_reviews r join users u on u.id = r.user_id join users rv on rv.id = r.reviewer_id order by r.created_at desc limit 20`);
    return { items, recent };
  });

  app.get('/api/ops/kyc/:userId/national-id', { config: ops }, async (req) => {
    const u = me(req);
    const row = await maybe(pool, `select national_id_enc from users where id = $1 and kyc_status = 'in_review'`, [(req.params as any).userId]);
    if (!row?.national_id_enc) throw notFound();
    // Viewing the raw ID is itself an audited action.
    await q(pool, `insert into audit_log (actor_id, action, entity_type, entity_id) values ($1,'view_national_id','users',$2)`, [u.id, (req.params as any).userId]);
    return { nationalId: decryptPii(row.national_id_enc) };
  });

  app.post('/api/ops/kyc/:userId/decision', { config: ops }, async (req) => {
    const reviewer = me(req);
    const userId = (req.params as any).userId;
    const body = parse(z.object({ decision: z.enum(['approve', 'reject']), reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)') }), req.body);
    if (userId === reviewer.id) throw forbidden('You cannot review your own verification.');
    return tx(reviewer.id, async (c) => {
      const u = await maybe(c, `select * from users where id = $1 for update`, [userId]);
      if (!u) throw notFound();
      if (u.kyc_status !== 'in_review') throw conflict('NOT_IN_REVIEW', 'This user is not waiting for review.');
      await q(c, `insert into kyc_reviews (user_id, reviewer_id, decision, reason) values ($1,$2,$3,$4)`, [userId, reviewer.id, body.decision, body.reason]);
      await q(c, `update users set kyc_status = $2 where id = $1`, [userId, body.decision === 'approve' ? 'verified' : 'rejected']);
      await notify(c, [userId], body.decision === 'approve'
        ? { kind: 'kyc', title: 'Identity verified', body: 'Our team verified your documents. You can now use WalletPro fully.', link: '/' }
        : { kind: 'kyc', title: 'Verification declined', body: `We could not verify your identity: ${body.reason}. Contact support for help.` });
      return { ok: true };
    });
  });

  // Ledger search and BL-033 reversals.
  app.get('/api/ops/transactions', { config: ops }, async (req) => {
    const { search } = parse(z.object({ search: z.string().optional() }), req.query);
    const items = await q(
      pool,
      `select t.id, t.kind, t.description, t.external_ref, t.created_at, t.reverses_id, g.name as group_name, u.full_name as by_name,
              (select r.id from ledger_transactions r where r.reverses_id = t.id) as reversed_by,
              (select max(abs(amount)) from ledger_entries e where e.transaction_id = t.id) as amount
         from ledger_transactions t left join groups g on g.id = t.group_id left join users u on u.id = t.user_id
        where ($1::text is null or t.description ilike '%' || $1 || '%' or t.external_ref ilike '%' || $1 || '%' or g.name ilike '%' || $1 || '%')
        order by t.created_at desc limit 50`,
      [search || null],
    );
    return { items };
  });

  app.post('/api/ops/transactions/:id/reverse', { config: admin }, async (req) => {
    const u = me(req);
    const { reason } = parse(z.object({ reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)') }), req.body);
    return tx(u.id, async (c) => {
      const t = await maybe(c, `select * from ledger_transactions where id = $1`, [(req.params as any).id]);
      if (!t) throw notFound();
      if (!['contribution', 'savings_deposit', 'member_transfer', 'adjustment', 'loan_repayment'].includes(t.kind)) {
        throw bad('NOT_REVERSIBLE', 'Payouts are reversed automatically when they fail; this type cannot be reversed by hand.');
      }
      const id = await reverse(c, t.id, reason, u.id);
      if (t.group_id) await notifyGroup(c, t.group_id, { kind: 'reversal', title: 'Transaction reversed', body: `"${t.description}" was reversed by WalletPro operations: ${reason}.`, link: `/groups/${t.group_id}/activity` });
      return { id };
    });
  });

  // BL-071
  app.get('/api/ops/recon', { config: ops }, async () => {
    const runs = await q(pool, `select * from recon_runs order by created_at desc limit 10`);
    const exceptions = await q(pool, `select e.*, u.full_name as resolved_by_name from recon_exceptions e left join users u on u.id = e.resolved_by order by e.status, e.created_at desc limit 100`);
    const lines = await one(pool, `select count(*)::int as n, coalesce(sum(amount),0)::bigint as total from partner_statement_lines`);
    return { runs, exceptions, statement: lines };
  });

  app.post('/api/ops/recon/run', { config: ops }, async () => reconcile());

  // SCRUM-51: import the M-Pesa organisation statement (CSV from the org portal) for reconciliation.
  app.post('/api/ops/statements/mpesa', { config: ops }, async (req) => {
    const u = me(req);
    const body = parse(z.object({ csv: z.string().min(20, 'Choose the statement CSV').max(4_500_000), fileName: z.string().max(200).optional() }), req.body);
    return importMpesaStatement(body.csv, { fileName: body.fileName ?? null, actorId: u.id });
  });

  app.get('/api/ops/statements', { config: ops }, async () => {
    const items = await q(pool, `select i.*, u.full_name as imported_by_name from statement_imports i left join users u on u.id = i.imported_by order by i.created_at desc limit 50`);
    return { items };
  });

  app.post('/api/ops/recon/exceptions/:id/resolve', { config: ops }, async (req) => {
    const u = me(req);
    const { resolution } = parse(z.object({ resolution: z.string().trim().min(5) }), req.body);
    return tx(u.id, async (c) => {
      const r = await q(c, `update recon_exceptions set status = 'resolved', resolution = $2, resolved_by = $3, resolved_at = app_now() where id = $1 and status = 'open' returning id`, [(req.params as any).id, resolution, u.id]);
      if (!r.length) throw conflict('NOT_OPEN', 'Already resolved.');
      return { ok: true };
    });
  });

  // BL-073: monitoring alerts and suspicious transaction reports.
  app.get('/api/ops/alerts', { config: ops }, async () => {
    const items = await q(
      pool,
      `select a.*, u.full_name, g.name as group_name, t.description as txn_description, s.reference as str_reference
         from monitoring_alerts a left join users u on u.id = a.user_id left join groups g on g.id = a.group_id
         left join ledger_transactions t on t.id = a.ledger_txn_id left join str_reports s on s.alert_id = a.id
        order by (a.status = 'open') desc, a.created_at desc limit 100`,
    );
    return { items };
  });

  app.post('/api/ops/alerts/:id/dismiss', { config: ops }, async (req) => {
    const u = me(req);
    const { reason } = parse(z.object({ reason: z.string().trim().min(5) }), req.body);
    return tx(u.id, async (c) => {
      const r = await q(c, `update monitoring_alerts set status = 'dismissed' where id = $1 and status = 'open' returning id`, [(req.params as any).id]);
      if (!r.length) throw conflict('NOT_OPEN', 'This alert is not open.');
      await q(c, `insert into audit_log (actor_id, action, entity_type, entity_id, reason) values ($1,'dismiss_alert','monitoring_alerts',$2,$3)`, [u.id, (req.params as any).id, reason]);
      return { ok: true };
    });
  });

  app.post('/api/ops/alerts/:id/str', { config: ops }, async (req) => {
    const u = me(req);
    const { narrative } = parse(z.object({ narrative: z.string().trim().min(20, 'Describe why this is suspicious (at least 20 characters)') }), req.body);
    return tx(u.id, async (c) => {
      const a = await maybe(c, `select * from monitoring_alerts where id = $1 for update`, [(req.params as any).id]);
      if (!a) throw notFound();
      if (a.status !== 'open') throw conflict('NOT_OPEN', 'This alert is not open.');
      const reference = `STR-${(await today(c)).slice(0, 4)}-${newToken().slice(0, 6).toUpperCase()}`;
      await q(c, `insert into str_reports (alert_id, filed_by, narrative, reference) values ($1,$2,$3,$4)`, [a.id, u.id, narrative, reference]);
      await q(c, `update monitoring_alerts set status = 'reported' where id = $1`, [a.id]);
      return { reference };
    });
  });

  app.get('/api/ops/audit', { config: ops }, async (req) => {
    const { entity, before } = parse(z.object({ entity: z.string().optional(), before: z.coerce.number().optional() }), req.query);
    const items = await q(
      pool,
      `select a.id, a.occurred_at, a.action, a.entity_type, a.entity_id, a.reason, a.details, u.full_name as actor
         from audit_log a left join users u on u.id = a.actor_id
        where ($1::text is null or a.entity_type = $1) and ($2::bigint is null or a.id < $2)
        order by a.id desc limit 50`,
      [entity || null, before ?? null],
    );
    return { items };
  });

  app.get('/api/ops/messages', { config: ops }, async () => {
    const items = await q(pool, `select channel, recipient, body, created_at, status, provider, attempts, last_error, sent_at, delivered_at from message_outbox order by created_at desc limit 100`);
    return { items: items.map((m) => ({ ...m, recipient: m.channel === 'sms' ? maskPhone(m.recipient) : m.recipient, body: m.body.replace(/\b\d{6}\b/g, '******') })) };
  });

  app.get('/api/ops/data-requests', { config: ops }, async () => {
    const items = await q(pool, `select d.*, u.full_name from data_requests d join users u on u.id = d.user_id order by d.created_at desc limit 50`);
    const jobs = await q(pool, `select job, run_at, details from job_runs where job = 'retention' order by run_at desc limit 5`);
    return { items, retentionRuns: jobs };
  });

  // ---------------- Admin: products and settings (BL-051, BL-084, BL-093) ----------------
  app.get('/api/admin/products', { config: ops }, async () => {
    const d = await today(pool);
    const products = await q(pool, `select * from savings_products order by created_at`);
    for (const p of products) {
      p.current_rate_bps = await rateOn(pool, p.id, d);
      p.rates = await q(pool, `select r.annual_rate_bps, r.effective_from, r.created_at, u.full_name as created_by from savings_product_rates r left join users u on u.id = r.created_by where r.product_id = $1 order by r.effective_from desc`, [p.id]);
      p.accounts = (await one(pool, `select count(*)::int as n from savings_accounts where product_id = $1`, [p.id])).n;
    }
    return { products };
  });

  app.post('/api/admin/products', { config: admin }, async (req) => {
    const u = me(req);
    const body = parse(
      z.object({ name: z.string().trim().min(3).max(60), description: z.string().trim().max(200).default(''), minBalance: z.number().min(0), lockDays: z.number().int().min(0).max(3650), annualRatePct: z.number().min(0).max(30).optional() }),
      req.body,
    );
    return tx(u.id, async (c) => {
      const def = Number((await one(c, `select value from platform_settings where key = 'default_savings_rate_bps'`)).value);
      const p = await one(c, `insert into savings_products (name, description, min_balance, lock_days) values ($1,$2,$3,$4) returning id`, [body.name, body.description, Math.round(body.minBalance * 100), body.lockDays]);
      // BL-093: new products default to the platform rate (7% p.a.) unless overridden.
      const bps = body.annualRatePct === undefined ? def : Math.round(body.annualRatePct * 100);
      await q(c, `insert into savings_product_rates (product_id, annual_rate_bps, effective_from, created_by) values ($1,$2,(app_now() at time zone 'Africa/Nairobi')::date,$3)`, [p.id, bps, u.id]);
      return { id: p.id };
    });
  });

  // BL-051: a rate change applies from its effective date only, and is logged.
  app.post('/api/admin/products/:id/rates', { config: admin }, async (req) => {
    const u = me(req);
    const body = parse(z.object({ annualRatePct: z.number().min(0).max(30), effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }), req.body);
    return tx(u.id, async (c) => {
      const d = await today(c);
      if (body.effectiveFrom < d) throw bad('BACKDATED', 'A rate change cannot be backdated. Choose today or a future date.');
      const p = await maybe(c, `select id from savings_products where id = $1`, [(req.params as any).id]);
      if (!p) throw notFound();
      await q(c, `insert into savings_product_rates (product_id, annual_rate_bps, effective_from, created_by) values ($1,$2,$3,$4)`, [p.id, Math.round(body.annualRatePct * 100), body.effectiveFrom, u.id]).catch((e) => {
        if (e.code === '23505') throw conflict('DUPLICATE', 'There is already a rate change on that date.');
        throw e;
      });
      return { ok: true };
    });
  });

  app.post('/api/admin/products/:id/active', { config: admin }, async (req) => {
    const u = me(req);
    const { active } = parse(z.object({ active: z.boolean() }), req.body);
    await tx(u.id, (c) => q(c, `update savings_products set active = $2 where id = $1`, [(req.params as any).id, active]));
    return { ok: true };
  });

  app.get('/api/admin/settings', { config: ops }, async () => ({ items: await q(pool, `select key, value, updated_at from platform_settings order by key`) }));

  app.put('/api/admin/settings/:key', { config: admin }, async (req) => {
    const u = me(req);
    const key = (req.params as any).key;
    const { value } = parse(z.object({ value: z.unknown() }), req.body);
    const allowed: Record<string, z.ZodTypeAny> = {
      loan_caps: z.object({ max_annual_rate_bps: z.number().int().min(0).max(10000), max_term_months: z.number().int().min(1).max(60), max_penalty_monthly_bps: z.number().int().min(0).max(2000) }),
      wht_rate_bps: z.number().int().min(0).max(5000),
      default_savings_rate_bps: z.number().int().min(0).max(3000),
      interest_crediting_enabled: z.boolean(),
    };
    if (!allowed[key]) throw bad('NOT_EDITABLE', 'That setting cannot be changed here.');
    const v = parse(allowed[key], value);
    await tx(u.id, (c) => q(c, `update platform_settings set value = $2, updated_by = $3, updated_at = app_now() where key = $1`, [key, JSON.stringify(v), u.id]));
    return { ok: true };
  });

  void kes;
}
