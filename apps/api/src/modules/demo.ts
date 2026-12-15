import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { maybe, one, pool, q } from '../db.js';
import { SESSION_COOKIE, bad, notFound, parse } from '../http.js';
import { runJobs } from '../jobs.js';
import { handleStkCallback, mpesaReceipt, stkCallbackBody } from '../mpesa.js';
import { hmac, newToken, normalisePhone } from '../security.js';
import { onboardingStep } from './auth.js';
import { resetDemoData } from '../seed.js';

/**
 * Demo-only helpers (DEMO_MODE=true). They let one presenter play every role:
 * read simulated SMS, switch persona, approve M-Pesa prompts and fast-forward time.
 */
export const DEMO_PHONE_PREFIX = '+25470000';

export default async function demoRoutes(app: FastifyInstance) {
  const demo = { policy: { auth: 'public', demoOnly: true } as const };

  app.get('/api/demo/personas', { config: demo }, async () => {
    const items = await q(
      pool,
      `select u.id, u.full_name, u.phone, u.roles, u.kyc_status,
              (select string_agg(g.name || ' (' || s.seat || ')', ', ') from official_seats s join groups g on g.id = s.group_id where s.user_id = u.id and s.status = 'accepted') as seats
         from users u where u.phone like $1 || '%' and u.pin_hash is not null order by u.created_at`,
      [DEMO_PHONE_PREFIX],
    );
    return { items };
  });

  app.post('/api/demo/login', { config: demo }, async (req, reply) => {
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.body);
    const u = await maybe(pool, `select id, phone from users where id = $1 and pin_hash is not null`, [userId]);
    if (!u || !u.phone.startsWith(DEMO_PHONE_PREFIX)) throw notFound('Persona not found');
    const token = newToken();
    await q(pool, `insert into sessions (token_hash, user_id, stage) values ($1,$2,'full')`, [hmac(token), u.id]);
    reply.setCookie(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: 86400 });
    return { step: await onboardingStep(u.id) };
  });

  // The simulated phone's SMS inbox (shows OTP codes during the demo).
  app.get('/api/demo/sms', { config: demo }, async (req) => {
    const { phone } = parse(z.object({ phone: z.string() }), req.query);
    const p = normalisePhone(phone);
    if (!p) throw bad('VALIDATION', 'Bad phone');
    const items = await q(pool, `select body, created_at from message_outbox where channel = 'sms' and recipient = $1 order by created_at desc limit 10`, [p]);
    return { items };
  });

  // The simulated email inbox (shows email verification codes during the demo).
  app.get('/api/demo/email', { config: demo }, async (req) => {
    const { email } = parse(z.object({ email: z.string().trim().toLowerCase() }), req.query);
    const items = await q(pool, `select body, created_at from message_outbox where channel = 'email' and lower(recipient) = $1 order by created_at desc limit 10`, [email]);
    return { items };
  });

  app.get('/api/demo/clock', { config: demo }, async () => one(pool, `select app_now() as now, offset_seconds from demo_clock`));

  // Fast-forward time to show 72-hour expiry, interest accrual and overdue loans. Time never goes back.
  app.post('/api/demo/clock/advance', { config: demo }, async (req) => {
    const { days, hours } = parse(z.object({ days: z.number().int().min(0).max(400).default(0), hours: z.number().int().min(0).max(1000).default(0) }), req.body);
    const secs = days * 86400 + hours * 3600;
    if (secs <= 0) throw bad('VALIDATION', 'Advance by at least one hour.');
    await q(pool, `update demo_clock set offset_seconds = offset_seconds + $1`, [secs]);
    // Keep the presenter signed in across the jump.
    await q(pool, `update sessions set last_seen_at = last_seen_at + make_interval(secs => $1) where revoked_at is null and last_seen_at > app_now() - make_interval(secs => $1) - interval '15 minutes'`, [secs]);
    const jobs = await runJobs();
    return { ...(await one(pool, `select app_now() as now, offset_seconds from demo_clock`)), jobs };
  });

  app.post('/api/demo/jobs/run', { config: demo }, async () => runJobs());

  // Put the demo back to freshly seeded data and the real-time clock (e.g. the morning of a demo).
  // Admin only, so a viewer of the demo link can't wipe it mid-presentation. Signs everyone out.
  app.post('/api/demo/reset', { config: { policy: { auth: 'user', roles: ['admin'] } } }, async (_req, reply) => {
    if (!config.demoMode) throw notFound();
    await resetDemoData();
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  // Re-deliver an M-Pesa callback to show it is credited only once.
  app.post('/api/demo/mpesa/:checkoutId/replay', { config: demo }, async (req) => {
    const stk = await maybe(pool, `select * from mpesa_stk_requests where checkout_request_id = $1`, [(req.params as any).checkoutId]);
    if (!stk?.receipt) throw notFound('No completed payment to replay');
    const r = await handleStkCallback(stkCallbackBody(stk.checkout_request_id, true, stk.amount, stk.phone, stk.receipt, undefined, stk.merchant_request_id));
    const after = await one(pool, `select callback_count from mpesa_stk_requests where id = $1`, [stk.id]);
    return { ...r, callbackCount: after.callback_count };
  });

  // Put a line on the partner statement that the ledger doesn't have, to show reconciliation.
  app.post('/api/demo/recon/inject', { config: demo }, async () => {
    const receipt = mpesaReceipt();
    await q(pool, `insert into partner_statement_lines (channel, receipt, amount, note) values ('mpesa_c2b',$1, 150000, 'Injected for demo')`, [receipt]);
    return { receipt };
  });
}
