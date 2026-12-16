import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import { config } from './config.js';
import { maybe, pool, q } from './db.js';
import { hmac } from './security.js';

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}
export const bad = (code: string, msg: string, details?: unknown) => new AppError(400, code, msg, details);
export const conflict = (code: string, msg: string) => new AppError(409, code, msg);
export const forbidden = (msg = 'You do not have permission to do that.') => new AppError(403, 'FORBIDDEN', msg);
export const notFound = (what = 'Not found') => new AppError(404, 'NOT_FOUND', what);

export type PlatformRole = 'ops' | 'admin';

/**
 * BL-003: every route declares a policy. Routes without one fail at start-up (deny by default).
 *  - public:        no session needed
 *  - registration:  a session from a verified OTP, before PIN/profile are complete
 *  - user:          a full session; kyc=true also requires KYC status Verified (BL-013);
 *                   roles restricts to platform roles (ops console, admin).
 */
export type Policy =
  | { auth: 'public'; demoOnly?: boolean }
  | { auth: 'registration' }
  | { auth: 'user'; kyc?: boolean; roles?: readonly PlatformRole[] };

export type SessionUser = {
  id: string;
  phone: string;
  full_name: string | null;
  kyc_status: string;
  roles: string[];
  stage: 'registration' | 'full';
  session_id: string;
};

declare module 'fastify' {
  interface FastifyRequest {
    user?: SessionUser;
  }
  interface FastifyContextConfig {
    policy?: Policy;
  }
}

export const SESSION_COOKIE = 'wp_session';

export function readToken(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7);
  return req.cookies?.[SESSION_COOKIE];
}

async function loadSession(req: FastifyRequest): Promise<SessionUser | 'expired' | undefined> {
  const token = readToken(req);
  if (!token) return undefined;
  const row = await maybe<SessionUser & { idle: boolean; revoked: boolean }>(
    pool,
    `select u.id, u.phone, u.full_name, u.kyc_status, u.roles, s.stage, s.id as session_id,
            s.last_seen_at < app_now() - make_interval(mins => $2) as idle,
            s.revoked_at is not null as revoked
       from sessions s join users u on u.id = s.user_id
      where s.token_hash = $1 and u.status = 'active'`,
    [hmac(token), config.sessionIdleMinutes],
  );
  if (!row || row.revoked) return undefined;
  if (row.idle) {
    // BL-012: 15 minutes idle ends the session.
    await q(pool, `update sessions set revoked_at = app_now() where id = $1`, [row.session_id]);
    return 'expired';
  }
  await q(pool, `update sessions set last_seen_at = app_now() where id = $1`, [row.session_id]);
  const { idle: _i, revoked: _r, ...user } = row;
  return user;
}

export function installPolicy(app: FastifyInstance) {
  app.addHook('onRoute', (opts) => {
    const url = opts.url;
    if (!url.startsWith('/api/')) return;
    if (!opts.config?.policy) {
      throw new Error(`Route ${opts.method} ${url} has no access policy (deny by default)`);
    }
  });

  app.addHook('preHandler', async (req) => {
    const policy = req.routeOptions.config?.policy;
    if (!req.url.startsWith('/api/')) return;
    if (!policy) throw notFound();
    if (policy.auth === 'public') {
      if (policy.demoOnly && !config.demoMode) throw notFound();
      const s = await loadSession(req);
      if (s && s !== 'expired') req.user = s;
      return;
    }
    const s = await loadSession(req);
    if (s === 'expired') throw new AppError(401, 'SESSION_EXPIRED', 'Your session ended after 15 minutes of inactivity. Please sign in again.');
    if (!s) throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in.');
    req.user = s;
    if (policy.auth === 'registration') return; // either stage may continue registration
    if (s.stage !== 'full') throw new AppError(401, 'REGISTRATION_INCOMPLETE', 'Finish setting up your account first.');
    if (policy.roles && !policy.roles.some((r) => s.roles.includes(r))) throw forbidden();
    if (policy.kyc && s.kyc_status !== 'verified') {
      throw new AppError(403, 'KYC_REQUIRED', 'Verify your identity before you can create or join groups or move money.');
    }
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return reply.status(400).send({
        error: { code: 'VALIDATION', message: `${first.path.join('.') || 'input'}: ${first.message}`, details: err.issues },
      });
    }
    if (err?.validation) return reply.status(400).send({ error: { code: 'VALIDATION', message: err.message } });
    // Malformed requests Fastify rejects itself (empty or invalid JSON body, wrong content type,
    // body too large...) are the caller's mistake: answer with their 4xx, not a 500.
    if (typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500) {
      return reply.status(err.statusCode).send({ error: { code: err.statusCode === 413 ? 'TOO_LARGE' : 'BAD_REQUEST', message: err.statusCode === 413 ? 'That request is too large.' : 'We could not read that request. Check what you sent and try again.' } });
    }
    // Database rules surface as friendly conflicts.
    if (err?.code === '23514' && String(err.constraint ?? '').startsWith('accounts')) {
      return reply.status(409).send({ error: { code: 'INSUFFICIENT_FUNDS', message: 'Not enough available balance.' } });
    }
    if (err?.code === '23505') {
      return reply.status(409).send({ error: { code: 'DUPLICATE', message: 'That already exists.' } });
    }
    if (typeof err?.code === 'string' && /^P000\d$/.test(err.code)) {
      return reply.status(409).send({ error: { code: 'LEDGER_RULE', message: err.message } });
    }
    req.log.error(err);
    if (process.env.DEBUG_ERRORS) console.error(err);
    return reply.status(500).send({ error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } });
  });
}

export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  return schema.parse(data ?? {});
}

export function me(req: FastifyRequest): SessionUser {
  if (!req.user) throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in.');
  return req.user;
}

export type Handler = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
