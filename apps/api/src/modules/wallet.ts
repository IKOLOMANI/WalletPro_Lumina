import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { config } from '../config.js';
import { maybe, one, pool, q, tx } from '../db.js';
import { AppError, bad, conflict, me, notFound, parse } from '../http.js';
import { kes, post, systemAccount } from '../ledger.js';
import { kesAmount } from '../money.js';
import { assertCallbackSource, CALLBACK_KEY, callbackSourceIp, handleB2cResult, handleB2cTimeout, handleStkCallback, initiateStk, logCallback, onStkSuccess, simulateCustomer } from '../mpesa.js';
import { notifyGroup } from '../notify.js';
import { hmac, normalisePhone } from '../security.js';
import { evaluateMonitoring } from '../monitoring.js';
import { requireMember } from './groups.js';

export { CALLBACK_KEY };

// Group contribution confirmed by M-Pesa -> credit the group wallet.
onStkSuccess('group_contribution', async (c, stk, receipt) => {
  const g = await one(c, `select id, name, wallet_account_id from groups where id = $1`, [stk.group_id]);
  const payer = await one(c, `select full_name from users where id = $1`, [stk.user_id]);
  const pot = stk.pot_id ? await one(c, `select name, account_id from group_pots where id = $1`, [stk.pot_id]) : null;
  const txnId = await post(c, {
    kind: 'contribution',
    key: `stk:${stk.checkout_request_id}`,
    description: pot ? `Contribution from ${payer.full_name} to ${pot.name}` : `Contribution from ${payer.full_name}`,
    groupId: g.id,
    userId: stk.user_id,
    externalRef: receipt,
    lines: [
      { accountId: await systemAccount(c, 'MPESA_FLOAT'), amount: -stk.amount },
      { accountId: pot?.account_id ?? g.wallet_account_id, amount: stk.amount },
    ],
  });
  await notifyGroup(c, g.id, { kind: 'contribution', title: `${kes(stk.amount)} received`, body: `${payer.full_name} contributed ${kes(stk.amount)} to ${g.name}. M-Pesa ref ${receipt}.`, link: `/groups/${g.id}/activity`, dedupeKey: `contrib:${receipt}` });
  await evaluateMonitoring(c, txnId);
  return txnId;
});

/** BL-032: the group's full history, identical for every member, newest first, keyset-paginated. */
export async function groupHistory(c: pg.PoolClient | pg.Pool, groupId: string, opts: { before?: number; limit?: number; from?: string; to?: string }) {
  // SCRUM-55: take the newest entries of each group account from the (account_id, id desc)
  // index first, then join only that page. Joining every entry before sorting grew with the
  // group's whole history (78 ms for 4,400 entries and climbing); this stays flat.
  const rows = await q(
    c,
    `select e.id as cursor, t.id, t.kind, t.description, t.external_ref, t.created_at, e.amount, a.kind as account_kind, a.name as account_name,
            u.full_name as by_name, t.reverses_id,
            (select r.id from ledger_transactions r where r.reverses_id = t.id) as reversed_by
       from accounts a
       cross join lateral (
         select le.id, le.transaction_id, le.amount
           from ledger_entries le join ledger_transactions lt on lt.id = le.transaction_id
          where le.account_id = a.id
            and ($2::bigint is null or le.id < $2)
            and ($3::date is null or (lt.created_at at time zone 'Africa/Nairobi')::date >= $3)
            and ($4::date is null or (lt.created_at at time zone 'Africa/Nairobi')::date <= $4)
          order by le.id desc
          limit $5) e
       join ledger_transactions t on t.id = e.transaction_id
       left join users u on u.id = t.user_id
      where a.owner_group_id = $1
      order by e.id desc
      limit $5`,
    [groupId, opts.before ?? null, opts.from ?? null, opts.to ?? null, opts.limit ?? 25],
  );
  return rows;
}

const historyQuery = z.object({
  before: z.coerce.number().int().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export default async function walletRoutes(app: FastifyInstance) {
  // BL-030: contribute via STK push. Nothing is credited until M-Pesa confirms.
  app.post('/api/groups/:id/contributions', { config: { policy: { auth: 'user', kyc: true } } }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const body = parse(z.object({ amount: kesAmount(10, 250_000), phone: z.string().optional(), potId: z.string().uuid().optional() }), req.body);
    return tx(u.id, async (c) => {
      const g = await requireMember(c, groupId, u.id);
      if (g.status !== 'active') throw conflict('GROUP_NOT_ACTIVE', 'Contributions open once all three officials have accepted.');
      const phone = body.phone ? normalisePhone(body.phone) : u.phone;
      if (!phone) throw bad('VALIDATION', 'Enter a Kenyan M-Pesa number');
      if (body.potId && !(await maybe(c, `select 1 from group_pots where id = $1 and group_id = $2`, [body.potId, groupId]))) throw notFound('Pot not found');
      const stk = await initiateStk(c, { userId: u.id, phone, amount: body.amount, purpose: 'group_contribution', groupId });
      if (body.potId) await q(c, `update mpesa_stk_requests set pot_id = $2 where id = $1`, [stk.id, body.potId]);
      return { checkout: stk, message: `Check your phone ${phone} and enter your M-Pesa PIN to pay ${kes(body.amount)}.` };
    });
  });

  app.get('/api/mpesa/stk/:checkoutId', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const stk = await maybe(pool, `select checkout_request_id, amount, phone, purpose, status, result_desc, receipt, created_at, completed_at from mpesa_stk_requests where checkout_request_id = $1 and user_id = $2`, [(req.params as any).checkoutId, u.id]);
    if (!stk) throw notFound();
    return { stk };
  });

  // Daraja calls these URLs. They carry a secret key in the query string (and, when
  // MPESA_CALLBACK_IPS is set, must come from Safaricom's addresses). All are idempotent.
  const callback = (kind: 'stk' | 'b2c_result' | 'b2c_timeout', handle: (body: any) => Promise<{ status: string; duplicate?: boolean; ref?: string }>) =>
    async (req: FastifyRequest) => {
      const ip = callbackSourceIp(req.headers['x-forwarded-for'], req.socket.remoteAddress);
      assertCallbackSource((req.query as any)?.key, ip, kind);
      const body: any = req.body;
      const ref = body?.Body?.stkCallback?.CheckoutRequestID ?? body?.Result?.OriginatorConversationID ?? null;
      try {
        const r = await handle(body);
        await logCallback(kind, r.ref ?? ref, ip, r.duplicate ? `duplicate (${r.status})` : r.status, body);
        return { ResultCode: 0, ResultDesc: r.duplicate ? 'Duplicate ignored' : 'Accepted' };
      } catch (e) {
        await logCallback(kind, typeof ref === 'string' ? ref : null, ip, `rejected: ${(e as Error).message}`, body);
        throw e;
      }
    };
  app.post('/api/mpesa/stk/callback', { config: { policy: { auth: 'public' } } }, callback('stk', handleStkCallback));
  app.post('/api/mpesa/b2c/result', { config: { policy: { auth: 'public' } } }, callback('b2c_result', handleB2cResult));
  app.post('/api/mpesa/b2c/timeout', { config: { policy: { auth: 'public' } } }, callback('b2c_timeout', handleB2cTimeout));

  // Demo only: the simulated phone where the customer approves or cancels the STK prompt.
  app.post('/api/demo/mpesa/:checkoutId', { config: { policy: { auth: 'public', demoOnly: true } } }, async (req) => {
    const body = parse(z.object({ outcome: z.enum(['success', 'cancelled', 'insufficient']) }), req.body);
    return simulateCustomer((req.params as any).checkoutId, body.outcome);
  });

  app.get('/api/groups/:id/transactions', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    await requireMember(pool, groupId, u.id);
    const query = parse(historyQuery, req.query);
    const items = await groupHistory(pool, groupId, { ...query, limit: 25 });
    return { items, nextCursor: items.length === 25 ? items[items.length - 1].cursor : null };
  });

  // BL-034: export matches the on-screen list for the same date range.
  app.get('/api/groups/:id/transactions/export', { config: { policy: { auth: 'user' } } }, async (req, reply) => {
    const u = me(req);
    const groupId = (req.params as any).id;
    const g = await requireMember(pool, groupId, u.id);
    const query = parse(historyQuery.extend({ format: z.enum(['csv', 'pdf']).default('csv') }), req.query);
    const items = await groupHistory(pool, groupId, { from: query.from, to: query.to, limit: 100000 });
    const range = `${query.from ?? 'start'}_to_${query.to ?? 'today'}`;
    const fmtDate = (d: Date) => new Date(d).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short' });
    if (query.format === 'csv') {
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [
        ['Date', 'Type', 'Description', 'Wallet', 'Amount (KES)', 'Reference', 'By', 'Transaction ID', 'Reverses', 'Reversed by'].join(','),
        ...items.map((r) =>
          [fmtDate(r.created_at), r.kind, r.description, r.account_name, (r.amount / 100).toFixed(2), r.external_ref, r.by_name, r.id, r.reverses_id, r.reversed_by].map(esc).join(','),
        ),
      ];
      reply.header('content-type', 'text/csv; charset=utf-8');
      reply.header('content-disposition', `attachment; filename="${g.name.replace(/[^a-z0-9]+/gi, '-')}-${range}.csv"`);
      return lines.join('\n');
    }
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    reply.header('content-type', 'application/pdf');
    reply.header('content-disposition', `attachment; filename="${g.name.replace(/[^a-z0-9]+/gi, '-')}-${range}.pdf"`);
    doc.fontSize(16).text(`${g.name} — transaction history`);
    doc.fontSize(9).fillColor('#555').text(`Range: ${query.from ?? 'start'} to ${query.to ?? 'today'} · ${items.length} entries · generated ${fmtDate(new Date())}`);
    doc.moveDown();
    const cols = [40, 140, 340, 450];
    doc.fillColor('#000').fontSize(9).font('Helvetica-Bold');
    ['Date', 'Description', 'Reference', 'Amount (KES)'].forEach((h, i) => doc.text(h, cols[i], doc.y, { continued: i < 3, width: 200 }));
    doc.font('Helvetica');
    for (const r of items) {
      if (doc.y > 770) doc.addPage();
      const y = doc.y + 4;
      doc.text(fmtDate(r.created_at), cols[0], y, { width: 95 });
      doc.text(r.description + (r.reversed_by ? ' (reversed)' : ''), cols[1], y, { width: 195 });
      doc.text(r.external_ref ?? '', cols[2], y, { width: 105 });
      doc.text((r.amount / 100).toLocaleString('en-KE', { minimumFractionDigits: 2 }), cols[3], y, { width: 100, align: 'right' });
    }
    doc.end();
    return reply.send(doc);
  });

  void config;
}
