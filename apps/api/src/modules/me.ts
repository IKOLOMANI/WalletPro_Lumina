import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, pool, q, tx } from '../db.js';
import { me, parse } from '../http.js';

export default async function meRoutes(app: FastifyInstance) {
  app.get('/api/me/notifications', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const items = await q(pool, `select id, kind, title, body, link, read_at, created_at from notifications where user_id = $1 order by created_at desc limit 100`, [u.id]);
    return { items };
  });

  app.post('/api/me/notifications/read', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    await q(pool, `update notifications set read_at = app_now() where user_id = $1 and read_at is null`, [u.id]);
    return { ok: true };
  });

  // BL-072: consent per purpose; latest record wins, full history kept.
  app.get('/api/me/consents', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const items = await q(
      pool,
      `select distinct on (purpose) purpose, granted, version, recorded_at from consents where user_id = $1 order by purpose, recorded_at desc`,
      [u.id],
    );
    return { items };
  });

  app.post('/api/me/consents', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const body = parse(z.object({ purpose: z.enum(['marketing', 'credit_check']), granted: z.boolean() }), req.body);
    await q(pool, `insert into consents (user_id, purpose, granted) values ($1,$2,$3)`, [u.id, body.purpose, body.granted]);
    return { ok: true };
  });

  // BL-072: data subject access — export everything we hold about the user.
  app.get('/api/me/data-export', { config: { policy: { auth: 'user' } } }, async (req, reply) => {
    const u = me(req);
    const data = await tx(u.id, async (c) => {
      const out = {
        exportedAt: new Date().toISOString(),
        profile: await one(c, `select phone, full_name, email, national_id_last4, date_of_birth, kyc_status, created_at from users where id = $1`, [u.id]),
        consents: await q(c, `select purpose, granted, version, recorded_at from consents where user_id = $1 order by recorded_at`, [u.id]),
        groups: await q(c, `select g.name, m.status, m.joined_at, m.left_at from group_members m join groups g on g.id = m.group_id where m.user_id = $1`, [u.id]),
        transactions: await q(
          c,
          `select t.created_at, t.kind, t.description, e.amount from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
             join accounts a on a.id = e.account_id where a.owner_user_id = $1 order by t.created_at`,
          [u.id],
        ),
        loans: await q(c, `select principal, status, created_at from loans where borrower_id = $1`, [u.id]),
        notifications: await q(c, `select title, body, created_at from notifications where user_id = $1 order by created_at`, [u.id]),
      };
      await q(c, `insert into data_requests (user_id, kind, status, completed_at) values ($1,'export','completed', app_now())`, [u.id]);
      return out;
    });
    reply.header('content-disposition', 'attachment; filename="walletpro-my-data.json"');
    return data;
  });

  app.post('/api/me/erasure-request', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const r = await one(pool, `insert into data_requests (user_id, kind, note) values ($1,'erasure',$2) returning id, created_at`, [
      u.id,
      'Financial records must be kept for the statutory period; personal details are erased where the law allows.',
    ]);
    return { request: r };
  });
}
