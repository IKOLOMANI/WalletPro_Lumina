/**
 * Email verification and passkey (WebAuthn) sign-in. Owner request, 12 Dec.
 * Contract: docs/api/identity-and-governance.md, part A.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { config } from '../config.js';
import { maybe, one, pool, q, tx } from '../db.js';
import { AppError, bad, conflict, me, notFound, parse } from '../http.js';
import { hmac, normalisePhone, otpCode } from '../security.js';
import { onboardingStep, startSession } from './auth.js';

const EMAIL_RESEND_SECONDS = 30;
const EMAIL_MAX_ATTEMPTS = 5;
const CHALLENGE_TTL_MINUTES = 5;

export const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);

const codeHash = (userId: string, email: string, code: string) => hmac(`email:${userId}:${email}:${code}`);

/** A verified address belongs to one account only. */
async function assertEmailFree(c: pg.PoolClient | pg.Pool, email: string, userId: string) {
  const taken = await maybe(c, `select id from users where lower(email) = $1 and email_verified_at is not null and id <> $2`, [email, userId]);
  if (taken) throw conflict('EMAIL_TAKEN', 'This email address is already used by another account.');
}

/**
 * Save the address (unverified) and email a 6-digit code. A new code cancels older ones.
 * Notifications only go to verified addresses (notify.ts), so nothing else is sent until then.
 */
export async function startEmailVerification(c: pg.PoolClient, userId: string, email: string) {
  await assertEmailFree(c, email, userId);
  const recent = await maybe(
    c,
    `select extract(epoch from (app_now() - created_at))::int as age from email_verifications where user_id = $1 order by created_at desc limit 1`,
    [userId],
  );
  if (recent && recent.age < EMAIL_RESEND_SECONDS) {
    throw new AppError(429, 'EMAIL_COOLDOWN', `Please wait ${EMAIL_RESEND_SECONDS - recent.age} seconds before requesting another code.`);
  }
  const hourly = await one(c, `select count(*)::int as n from email_verifications where user_id = $1 and created_at > app_now() - interval '1 hour'`, [userId]);
  if (hourly.n >= 5) throw new AppError(429, 'EMAIL_LIMIT', 'Too many codes requested. Try again in an hour.');

  await q(c, `update users set email = $2, email_verified_at = null where id = $1 and email is distinct from $2`, [userId, email]);
  await q(c, `update email_verifications set consumed_at = app_now() where user_id = $1 and consumed_at is null`, [userId]);
  const code = otpCode();
  const v = await one(
    c,
    `insert into email_verifications (user_id, email, code_hash, expires_at) values ($1,$2,$3, app_now() + make_interval(mins => $4)) returning expires_at`,
    [userId, email, codeHash(userId, email, code), config.emailCodeTtlMinutes],
  );
  await q(c, `insert into message_outbox (user_id, channel, recipient, body) values ($1,'email',$2,$3)`, [
    userId,
    email,
    `Your WalletPro email verification code is ${code}. It expires in ${config.emailCodeTtlMinutes} minutes. If you did not ask for it, ignore this email.`,
  ]);
  return { sent: true as const, expiresAt: v.expires_at as Date, resendInSeconds: EMAIL_RESEND_SECONDS };
}

/** Passkey settings for this request: configured, or (demo mode only) taken from the request. */
function relyingParty(req: FastifyRequest): { rpID: string; origins: string[] } {
  const { rpId, origins } = config.webauthn;
  if (rpId && origins.length) return { rpID: rpId, origins };
  if (config.demoMode) return { rpID: rpId ?? req.hostname, origins: origins.length ? origins : [`${req.protocol}://${req.host}`] };
  throw new AppError(503, 'PASSKEYS_NOT_CONFIGURED', 'Passkey sign-in is not available yet. Use your passcode.');
}

async function newChallenge(purpose: 'register' | 'login', userId: string | null, challenge: string): Promise<string> {
  const r = await one(
    pool,
    `insert into webauthn_challenges (purpose, user_id, challenge, expires_at) values ($1,$2,$3, app_now() + make_interval(mins => $4)) returning id`,
    [purpose, userId, challenge, CHALLENGE_TTL_MINUTES],
  );
  return r.id;
}

/** Challenges are single use: consumed before checking, so a replay finds nothing. */
async function takeChallenge(id: string, purpose: 'register' | 'login') {
  const ch = await maybe(
    pool,
    `update webauthn_challenges set consumed_at = app_now()
      where id = $1 and purpose = $2 and consumed_at is null
      returning *, expires_at < app_now() as expired`,
    [id, purpose],
  );
  if (!ch || ch.expired) throw bad('CHALLENGE_EXPIRED', 'This request has expired. Please try again.');
  return ch;
}

/** Find an account by phone number or verified email. */
export async function findByIdentifier(c: pg.PoolClient | pg.Pool, identifier: string) {
  const id = identifier.trim();
  if (id.includes('@')) {
    return maybe(c, `select * from users where lower(email) = lower($1) and email_verified_at is not null`, [id]);
  }
  const phone = normalisePhone(id);
  return phone ? maybe(c, `select * from users where phone = $1`, [phone]) : null;
}

const credentialResponse = z.object({ id: z.string().min(1), rawId: z.string(), type: z.literal('public-key'), response: z.record(z.any()) }).passthrough();

export default async function identityRoutes(app: FastifyInstance) {
  // ---------- Email ----------
  app.post('/api/me/email', { config: { policy: { auth: 'registration' } } }, async (req) => {
    const u = me(req);
    const { email } = parse(z.object({ email: emailSchema }), req.body);
    return tx(u.id, (c) => startEmailVerification(c, u.id, email));
  });

  app.post('/api/me/email/verify', { config: { policy: { auth: 'registration' } } }, async (req) => {
    const u = me(req);
    const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') }), req.body);
    const v = await maybe(
      pool,
      `select *, expires_at < app_now() as expired from email_verifications where user_id = $1 and consumed_at is null order by created_at desc limit 1`,
      [u.id],
    );
    const user = await one(pool, `select email from users where id = $1`, [u.id]);
    if (!v || v.email !== user.email) throw bad('EMAIL_CODE_INVALID', 'This code is no longer valid. Request a new one.');
    if (v.expired) throw bad('EMAIL_CODE_EXPIRED', 'This code has expired. Request a new one.');
    if (v.attempts >= EMAIL_MAX_ATTEMPTS) throw bad('EMAIL_CODE_LOCKED', 'Too many wrong attempts. Request a new code.');
    if (codeHash(u.id, v.email, code) !== v.code_hash) {
      // Counted outside a transaction so the failed attempt is kept (as for phone OTPs).
      await q(pool, `update email_verifications set attempts = attempts + 1 where id = $1`, [v.id]);
      const left = EMAIL_MAX_ATTEMPTS - v.attempts - 1;
      throw bad('EMAIL_CODE_WRONG', left > 0 ? `That code is not right. ${left} attempt${left === 1 ? '' : 's'} left.` : 'Too many wrong attempts. Request a new code.');
    }
    return tx(u.id, async (c) => {
      // Consume first: a code works once even if two requests race.
      const taken = await q(c, `update email_verifications set consumed_at = app_now() where id = $1 and consumed_at is null returning id`, [v.id]);
      if (!taken.length) throw bad('EMAIL_CODE_INVALID', 'This code is no longer valid. Request a new one.');
      await assertEmailFree(c, v.email, u.id);
      await q(c, `update users set email_verified_at = app_now() where id = $1 and email = $2`, [u.id, v.email]);
      await q(c, `insert into audit_log (actor_id, action, entity_type, entity_id, details) values ($1,'email_verified','users',$2,'{}')`, [u.id, u.id]);
      return { emailVerified: true };
    });
  });

  // ---------- Passkeys: register (full session) ----------
  app.post('/api/auth/passkeys/register/options', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const { rpID } = relyingParty(req);
    const existing = await q(pool, `select credential_id, transports from webauthn_credentials where user_id = $1 and revoked_at is null`, [u.id]);
    const options = await generateRegistrationOptions({
      rpName: config.webauthn.rpName,
      rpID,
      userName: u.phone,
      userDisplayName: u.full_name ?? u.phone,
      userID: new TextEncoder().encode(u.id),
      attestationType: 'none',
      excludeCredentials: existing.map((e) => ({ id: e.credential_id, transports: e.transports })),
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    });
    return { challengeId: await newChallenge('register', u.id, options.challenge), options };
  });

  app.post('/api/auth/passkeys/register/verify', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const body = parse(z.object({ challengeId: z.string().uuid(), response: credentialResponse, name: z.string().trim().min(1).max(60).optional() }), req.body);
    const { rpID, origins } = relyingParty(req);
    const ch = await takeChallenge(body.challengeId, 'register');
    if (ch.user_id !== u.id) throw bad('CHALLENGE_EXPIRED', 'This request has expired. Please try again.');
    let result;
    try {
      result = await verifyRegistrationResponse({
        response: body.response as any,
        expectedChallenge: ch.challenge,
        expectedOrigin: origins,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
    } catch (e) {
      req.log.warn({ err: (e as Error).message }, 'passkey registration rejected');
      throw bad('PASSKEY_FAILED', 'We could not save this passkey. Please try again.');
    }
    if (!result.verified || !result.registrationInfo) throw bad('PASSKEY_FAILED', 'We could not save this passkey. Please try again.');
    const cred = result.registrationInfo.credential;
    const row = await tx(u.id, async (c) => {
      const dup = await maybe(c, `select id from webauthn_credentials where credential_id = $1`, [cred.id]);
      if (dup) throw conflict('PASSKEY_EXISTS', 'This passkey is already registered.');
      return one(
        c,
        `insert into webauthn_credentials (user_id, credential_id, public_key, counter, transports, name)
         values ($1,$2,$3,$4,$5,$6) returning id, name, created_at`,
        [u.id, cred.id, Buffer.from(cred.publicKey), cred.counter, cred.transports ?? body.response.response?.transports ?? [], body.name ?? 'Passkey'],
      );
    });
    return { passkey: row };
  });

  app.get('/api/me/passkeys', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const items = await q(pool, `select id, name, created_at, last_used_at from webauthn_credentials where user_id = $1 and revoked_at is null order by created_at`, [u.id]);
    return { items };
  });

  app.delete('/api/me/passkeys/:id', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const id = (req.params as any).id;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Passkey not found');
    const r = await tx(u.id, (c) => q(c, `update webauthn_credentials set revoked_at = app_now() where id = $1 and user_id = $2 and revoked_at is null returning id`, [id, u.id]));
    if (!r.length) throw notFound('Passkey not found');
    return { ok: true };
  });

  // ---------- Passkeys: sign in (public) ----------
  app.post('/api/auth/passkeys/login/options', { config: { policy: { auth: 'public' } } }, async (req) => {
    const { identifier } = parse(z.object({ identifier: z.string().trim().max(254).optional() }), req.body ?? {});
    const { rpID } = relyingParty(req);
    let userId: string | null = null;
    let allow: { id: string; transports: any[] }[] = [];
    if (identifier) {
      // Unknown identifiers get the same response shape, so this does not reveal who has an account.
      const user = await findByIdentifier(pool, identifier);
      if (user) {
        userId = user.id;
        allow = (await q(pool, `select credential_id, transports from webauthn_credentials where user_id = $1 and revoked_at is null`, [user.id])).map((r) => ({ id: r.credential_id, transports: r.transports }));
      }
    }
    const options = await generateAuthenticationOptions({ rpID, allowCredentials: allow, userVerification: 'required' });
    return { challengeId: await newChallenge('login', userId, options.challenge), options };
  });

  app.post('/api/auth/passkeys/login/verify', { config: { policy: { auth: 'public' } } }, async (req, reply) => {
    const body = parse(z.object({ challengeId: z.string().uuid(), response: credentialResponse }), req.body);
    const { rpID, origins } = relyingParty(req);
    const ch = await takeChallenge(body.challengeId, 'login');
    const failed = new AppError(401, 'PASSKEY_FAILED', 'That passkey was not accepted. Try again or use your passcode.');
    const cred = await maybe(
      pool,
      `select c.*, u.status from webauthn_credentials c join users u on u.id = c.user_id where c.credential_id = $1 and c.revoked_at is null`,
      [body.response.id],
    );
    if (!cred || cred.status !== 'active' || (ch.user_id && ch.user_id !== cred.user_id)) throw failed;
    let result;
    try {
      result = await verifyAuthenticationResponse({
        response: body.response as any,
        expectedChallenge: ch.challenge,
        expectedOrigin: origins,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: { id: cred.credential_id, publicKey: new Uint8Array(cred.public_key), counter: Number(cred.counter), transports: cred.transports },
      });
    } catch (e) {
      req.log.warn({ err: (e as Error).message }, 'passkey sign-in rejected');
      throw failed;
    }
    if (!result.verified) throw failed;
    await q(pool, `update webauthn_credentials set counter = $2, last_used_at = app_now() where id = $1`, [cred.id, result.authenticationInfo.newCounter]);
    await startSession(cred.user_id, 'full', reply);
    return { step: await onboardingStep(cred.user_id) };
  });
}
