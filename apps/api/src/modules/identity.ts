/**
 * Sign-up and sign-in (owner request, 12 Dec): verified email, the designed sign-up steps,
 * national ID check, passcode reset and change, and passkey (WebAuthn) sign-in.
 * Contract: docs/api/identity-and-governance.md. Screens: docs/design/screens/signup.md, signin.md.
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
import { birthYearOf, weakPasscode } from '../passcode.js';
import { encryptPii, hashNationalId, hashPin, hmac, newToken, normalisePhone, otpCode, safeEqual, verifyPin } from '../security.js';
import { sms } from '../notify.js';
import { startSession, steps } from './auth.js';

const RESEND_SECONDS = 30;
const EMAIL_MAX_ATTEMPTS = 5;
const CHALLENGE_TTL_MINUTES = 5;
const RESET_TTL_MINUTES = 10;
const RESET_MAX_ATTEMPTS = 5;

export const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);

/** Names as on the national ID: letters, spaces, apostrophes and hyphens, 2 to 40 characters. */
export const nameSchema = (label: string) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, ' '))
    .pipe(z.string().min(2, `${label} must be at least 2 characters`).max(40, `${label} must be at most 40 characters`).regex(/^\p{L}[\p{L}\p{M} '’-]*$/u, `${label}: use letters, spaces, apostrophes and hyphens only`));

export const consentsSchema = z.object({
  terms: z.literal(true, { errorMap: () => ({ message: 'You must accept the terms' }) }),
  privacy: z.literal(true, { errorMap: () => ({ message: 'You must accept the privacy notice' }) }),
  kycProcessing: z.literal(true, { errorMap: () => ({ message: 'Consent to identity checks is required' }) }),
  marketing: z.boolean().default(false),
});

const codeHash = (userId: string, email: string, code: string) => hmac(`email:${userId}:${email}:${code}`);
export const identifierHash = (identifier: string) => {
  const id = identifier.trim().toLowerCase();
  return hmac(`identifier:${id.includes('@') ? id : normalisePhone(id) ?? id}`);
};

async function cooldown(c: pg.PoolClient | pg.Pool, table: 'email_verifications' | 'passcode_resets', column: 'user_id' | 'identifier_hash', value: string) {
  const recent = await maybe(c, `select extract(epoch from (app_now() - created_at))::int as age from ${table} where ${column} = $1 order by created_at desc limit 1`, [value]);
  if (recent && recent.age < RESEND_SECONDS) {
    throw new AppError(429, 'CODE_COOLDOWN', `Please wait ${RESEND_SECONDS - recent.age} seconds before requesting another code.`, { retryInSeconds: RESEND_SECONDS - recent.age });
  }
  const hourly = await one(c, `select count(*)::int as n from ${table} where ${column} = $1 and created_at > app_now() - interval '1 hour'`, [value]);
  if (hourly.n >= 5) throw new AppError(429, 'CODE_LIMIT', 'Too many codes requested. Try again in an hour.');
}

/** A verified address belongs to one account. */
async function assertEmailFree(c: pg.PoolClient | pg.Pool, email: string, userId: string) {
  const taken = await maybe(c, `select id from users where lower(email) = $1 and email_verified_at is not null and id <> $2`, [email, userId]);
  if (taken) throw conflict('EMAIL_TAKEN', 'This email address is already used by another account.');
}

function publicBase(req?: FastifyRequest): string {
  const configured = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  if (configured) return configured;
  return req ? `${req.protocol}://${req.host}` : 'http://localhost:3000';
}

/**
 * Save the address (unverified) and email a 6-digit code and a "Verify my email" link; either
 * works. A new code cancels older ones. Notifications only go to verified addresses (notify.ts).
 */
export async function startEmailVerification(c: pg.PoolClient, userId: string, email: string, req?: FastifyRequest) {
  await assertEmailFree(c, email, userId);
  try {
    await cooldown(c, 'email_verifications', 'user_id', userId);
  } catch (e) {
    // Keep the old error codes for this endpoint.
    if (e instanceof AppError && e.code === 'CODE_COOLDOWN') throw new AppError(429, 'EMAIL_COOLDOWN', e.message, e.details);
    if (e instanceof AppError && e.code === 'CODE_LIMIT') throw new AppError(429, 'EMAIL_LIMIT', e.message);
    throw e;
  }
  await q(c, `update users set email = $2, email_verified_at = null where id = $1 and email is distinct from $2`, [userId, email]);
  await q(c, `update email_verifications set consumed_at = app_now() where user_id = $1 and consumed_at is null`, [userId]);
  const code = otpCode();
  const token = newToken();
  const v = await one(
    c,
    `insert into email_verifications (user_id, email, code_hash, token_hash, expires_at) values ($1,$2,$3,$4, app_now() + make_interval(mins => $5)) returning expires_at`,
    [userId, email, codeHash(userId, email, code), hmac(`email-link:${token}`), config.emailCodeTtlMinutes],
  );
  await q(c, `insert into message_outbox (user_id, channel, recipient, body) values ($1,'email',$2,$3)`, [
    userId,
    email,
    `Your WalletPro email verification code is ${code}. Or open this link to verify: ${publicBase(req)}/verify-email?token=${token}\nBoth expire in ${config.emailCodeTtlMinutes} minutes. If you did not ask for this, ignore this email.`,
  ]);
  return { sent: true as const, expiresAt: v.expires_at as Date, resendInSeconds: RESEND_SECONDS };
}

/** Mark a verification row's address as verified (the code or link was right). */
async function completeEmailVerification(v: any) {
  return tx(v.user_id, async (c) => {
    // Consume first: a code works once even if two requests race.
    const taken = await q(c, `update email_verifications set consumed_at = app_now() where id = $1 and consumed_at is null returning id`, [v.id]);
    if (!taken.length) throw bad('EMAIL_CODE_INVALID', 'This code is no longer valid. Request a new one.');
    await assertEmailFree(c, v.email, v.user_id);
    await q(c, `update users set email_verified_at = app_now() where id = $1 and email = $2`, [v.user_id, v.email]);
    await q(c, `insert into audit_log (actor_id, action, entity_type, entity_id, details) values ($1,'email_verified','users',$2,'{}')`, [v.user_id, v.user_id]);
  });
}

/** Check a 6-digit code against a verification row. Wrong codes are counted outside any transaction. */
async function checkEmailCode(v: any, code: string) {
  if (v.expired) throw bad('EMAIL_CODE_EXPIRED', 'This code has expired. Request a new one.');
  if (v.attempts >= EMAIL_MAX_ATTEMPTS) throw bad('EMAIL_CODE_LOCKED', 'Too many wrong attempts. Request a new code.');
  if (!safeEqual(codeHash(v.user_id, v.email, code), v.code_hash)) {
    await q(pool, `update email_verifications set attempts = attempts + 1 where id = $1`, [v.id]);
    const left = EMAIL_MAX_ATTEMPTS - v.attempts - 1;
    throw bad('EMAIL_CODE_WRONG', left > 0 ? `That code is not right. ${left} attempt${left === 1 ? '' : 's'} left.` : 'Too many wrong attempts. Request a new code.', { attemptsLeft: Math.max(left, 0) });
  }
  await completeEmailVerification(v);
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

/**
 * The national register check at sign-up (signup.md step 4). Simulated until the KYC partner
 * adapter (Integrations, SCRUM-14) provides the real lookup; only this function changes then.
 * Demo rules: IDs ending in 999 don't match the names, IDs ending in 555 can't be checked now.
 */
export async function lookupNationalRegister(nationalId: string, _person: { firstName: string; surname: string; dateOfBirth: string }): Promise<'matched' | 'mismatch' | 'pending'> {
  if (nationalId.endsWith('999')) return 'mismatch';
  if (nationalId.endsWith('555')) return 'pending';
  return 'matched';
}

const credentialResponse = z.object({ id: z.string().min(1), rawId: z.string(), type: z.literal('public-key'), response: z.record(z.any()) }).passthrough();
const passcodeField = z.string().regex(/^\d{4}$/, 'Use 4 numbers.');

export default async function identityRoutes(app: FastifyInstance) {
  const registration = { policy: { auth: 'registration' } } as const;
  const publicRoute = { policy: { auth: 'public' } } as const;

  // ---------- Email: request a code (any signed-in session, including registration) ----------
  const requestEmail = async (req: FastifyRequest) => {
    const u = me(req);
    const { email } = parse(z.object({ email: emailSchema }), req.body);
    return tx(u.id, (c) => startEmailVerification(c, u.id, email, req));
  };
  app.post('/api/auth/email/request', { config: registration }, requestEmail);
  app.post('/api/me/email', { config: registration }, requestEmail);

  // ---------- Email: verify by code (signed in, or with the address) or by the emailed link ----------
  const verifyEmail = async (req: FastifyRequest) => {
    const body = parse(
      z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code').optional(), email: emailSchema.optional(), token: z.string().min(20).max(100).optional() }),
      req.body,
    );
    let userId: string;
    if (body.token) {
      const v = await maybe(pool, `select *, expires_at < app_now() as expired from email_verifications where token_hash = $1 and consumed_at is null`, [hmac(`email-link:${body.token}`)]);
      if (!v) throw bad('EMAIL_LINK_INVALID', 'This link has already been used or replaced by a newer one. Request a new code.');
      if (v.expired) throw bad('EMAIL_LINK_EXPIRED', 'This link has expired. Request a new code.');
      await completeEmailVerification(v);
      userId = v.user_id;
    } else if (body.code) {
      const v = req.user
        ? await maybe(pool, `select *, expires_at < app_now() as expired from email_verifications where user_id = $1 and consumed_at is null order by created_at desc limit 1`, [req.user.id])
        : body.email
          ? await maybe(pool, `select *, expires_at < app_now() as expired from email_verifications where lower(email) = $1 and consumed_at is null order by created_at desc limit 1`, [body.email])
          : null;
      if (!req.user && !body.email) throw bad('VALIDATION', 'Enter the email address the code was sent to.');
      const current = v && (await one(pool, `select email from users where id = $1`, [v.user_id]));
      if (!v || v.email !== current.email) throw bad('EMAIL_CODE_INVALID', 'This code is no longer valid. Request a new one.');
      await checkEmailCode(v, body.code);
      userId = v.user_id;
    } else {
      throw bad('VALIDATION', 'Enter the 6-digit code');
    }
    return { emailVerified: true, ...(req.user?.id === userId ? await steps(userId) : {}) };
  };
  app.post('/api/auth/email/verify', { config: publicRoute }, verifyEmail);
  app.post('/api/me/email/verify', { config: registration }, verifyEmail);

  // ---------- Sign-up step 3: name, date of birth and consents ----------
  app.post('/api/auth/name', { config: registration }, async (req) => {
    const u = me(req);
    const body = parse(
      z.object({
        firstName: nameSchema('First name'),
        surname: nameSchema('Surname'),
        otherNames: nameSchema('Other names').optional().or(z.literal('')),
        dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter your date of birth'),
        consents: consentsSchema,
      }),
      req.body,
    );
    const age = (Date.now() - new Date(body.dateOfBirth).getTime()) / (365.25 * 24 * 3600 * 1000);
    if (!(age >= 18)) throw bad('UNDERAGE', 'You must be 18 or older to open an account.');
    const row = await one(pool, `select id_check_status, email_verified_at from users where id = $1`, [u.id]);
    // signup.md S3: the email is verified, by code or link, before the name step.
    if (!row.email_verified_at) throw bad('EMAIL_REQUIRED', 'Verify your email first.');
    await tx(u.id, async (c) => {
      // Changing names after a matched ID check means checking the ID again.
      await q(
        c,
        `update users set first_name = $2::text, surname = $3::text, other_names = nullif($4::text,''), date_of_birth = $5::date,
                full_name = concat_ws(' ', $2::text, nullif($4::text,''), $3::text)
          where id = $1`,
        [u.id, body.firstName, body.surname, body.otherNames ?? '', body.dateOfBirth],
      );
      if (row.id_check_status && !(await maybe(c, `select 1 from users where id = $1 and pin_hash is not null`, [u.id]))) {
        await q(c, `update users set national_id_hash = null, national_id_enc = null, national_id_last4 = null, id_check_status = null, id_checked_at = null where id = $1`, [u.id]);
      }
      const consents: [string, boolean][] = [['terms', true], ['privacy', true], ['kyc_processing', true], ['marketing', body.consents.marketing]];
      for (const [purpose, granted] of consents) await q(c, `insert into consents (user_id, purpose, granted) values ($1,$2,$3)`, [u.id, purpose, granted]);
    });
    return steps(u.id);
  });

  // ---------- Sign-up step 4: national ID check ----------
  app.post('/api/kyc/id-check', { config: registration }, async (req) => {
    const u = me(req);
    const { nationalId } = parse(z.object({ nationalId: z.string().trim().regex(/^\d{7,8}$/, 'National ID should be 7 or 8 digits') }), req.body);
    const p = await one(pool, `select first_name, surname, date_of_birth, pin_hash from users where id = $1`, [u.id]);
    if (!p.first_name || !p.surname || !p.date_of_birth) throw bad('NAME_REQUIRED', 'Enter your name and date of birth first.');
    if (p.pin_hash) throw conflict('ID_DONE', 'Your ID is already on your account.');
    const recent = await one(pool, `select count(*)::int as n from audit_log where actor_id = $1 and action = 'id_check' and occurred_at > now() - interval '1 hour'`, [u.id]);
    if (recent.n >= 5) throw new AppError(429, 'ID_CHECK_LIMIT', 'Too many ID checks. Try again in an hour or contact support.');
    await q(pool, `insert into audit_log (actor_id, action, entity_type, entity_id, details) values ($1,'id_check','users',$2,'{}')`, [u.id, u.id]);

    const idHash = hashNationalId(nationalId);
    const dup = await maybe(pool, `select id from users where national_id_hash = $1 and id <> $2`, [idHash, u.id]);
    // Never reveal whose ID it is.
    if (dup) return { result: 'in_use' as const, ...(await steps(u.id)) };
    const dob = p.date_of_birth instanceof Date ? `${p.date_of_birth.getFullYear()}-${String(p.date_of_birth.getMonth() + 1).padStart(2, '0')}-${String(p.date_of_birth.getDate()).padStart(2, '0')}` : String(p.date_of_birth);
    const result = await lookupNationalRegister(nationalId, { firstName: p.first_name, surname: p.surname, dateOfBirth: dob });
    if (result === 'mismatch') return { result, ...(await steps(u.id)) };
    await tx(u.id, (c) =>
      q(c, `update users set national_id_hash = $2, national_id_enc = $3, national_id_last4 = $4, id_check_status = $5, id_checked_at = app_now() where id = $1`, [
        u.id,
        idHash,
        encryptPii(nationalId),
        nationalId.slice(-4),
        result,
      ]),
    );
    // "ID confirmed for WANJIKU KAMAU": the member's own names, never the register's.
    return { result, confirmedName: result === 'matched' ? `${p.first_name} ${p.surname}`.toUpperCase() : null, ...(await steps(u.id)) };
  });

  // ---------- Sign-up step 6: biometrics "Not now" ----------
  app.post('/api/auth/biometrics/skip', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    await q(pool, `update users set biometrics_prompted_at = coalesce(biometrics_prompted_at, app_now()) where id = $1`, [u.id]);
    return steps(u.id);
  });

  // ---------- Forgot passcode: code by SMS or email, then a new passcode ----------
  app.post('/api/auth/passcode/reset/request', { config: publicRoute }, async (req) => {
    const { identifier } = parse(z.object({ identifier: z.string().trim().min(3).max(254) }), req.body);
    const channel = identifier.includes('@') ? 'email' : 'sms';
    if (channel === 'sms' && !normalisePhone(identifier)) throw bad('VALIDATION', 'Enter a Kenyan mobile number or an email address');
    const idHash = identifierHash(identifier);
    // At most `passcode_reset_daily_cap` codes a day per phone/email (5 codes x 5 guesses = 25
    // guesses a day against a 6-digit code), counted whether or not the account exists.
    const cap = Number((await one(pool, `select value from platform_settings where key = 'passcode_reset_daily_cap'`)).value);
    const today = await one(pool, `select count(*)::int as n, min(created_at) + interval '24 hours' as free_at from passcode_resets where identifier_hash = $1 and created_at > app_now() - interval '24 hours'`, [idHash]);
    if (today.n >= cap) {
      throw new AppError(429, 'RESET_LIMIT', 'Too many reset codes today. Try again tomorrow or contact support.', { retryAt: today.free_at });
    }
    await cooldown(pool, 'passcode_resets', 'identifier_hash', idHash);
    const user = await findByIdentifier(pool, identifier);
    const target = user?.pin_hash && user.status === 'active' ? user : null;
    const code = otpCode();
    // Same response whether or not the account exists; only a real account gets a code.
    const r = await one(
      pool,
      `insert into passcode_resets (user_id, identifier_hash, channel, code_hash, expires_at) values ($1,$2,$3,$4, app_now() + make_interval(mins => $5)) returning id, expires_at`,
      [target?.id ?? null, idHash, channel, target ? hmac(`reset:${target.id}:${code}`) : hmac(`reset:none:${newToken()}`), RESET_TTL_MINUTES],
    );
    if (target) {
      const text = `Your WalletPro passcode reset code is ${code}. It expires in ${RESET_TTL_MINUTES} minutes. If you did not ask for it, ignore this and keep your passcode.`;
      if (channel === 'sms') await sms(pool, target.phone, text, target.id);
      else await q(pool, `insert into message_outbox (user_id, channel, recipient, body) values ($1,'email',$2,$3)`, [target.id, target.email, text]);
      if (today.n + 1 >= cap) {
        // The last code for today: warn the member on their phone, wherever the codes went.
        await sms(pool, target.phone, `WalletPro: ${cap} passcode reset codes were requested for your account today, so resets are paused for 24 hours. If this wasn't you, your passcode is still safe; contact support.`, target.id);
      }
    }
    return { challengeId: r.id, channel, expiresAt: r.expires_at, resendInSeconds: RESEND_SECONDS };
  });

  app.post('/api/auth/passcode/reset/verify', { config: publicRoute }, async (req) => {
    const body = parse(z.object({ challengeId: z.string().uuid(), code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') }), req.body);
    const r = await maybe(pool, `select *, expires_at < app_now() as expired from passcode_resets where id = $1`, [body.challengeId]);
    if (!r || r.verified_at || r.consumed_at) throw bad('RESET_CODE_INVALID', 'This code is no longer valid. Request a new one.');
    if (r.expired) throw bad('RESET_CODE_EXPIRED', 'This code has expired. Request a new one.');
    if (r.attempts >= RESET_MAX_ATTEMPTS) throw bad('RESET_CODE_LOCKED', 'Too many wrong attempts. Request a new code.');
    if (!r.user_id || !safeEqual(hmac(`reset:${r.user_id}:${body.code}`), r.code_hash)) {
      await q(pool, `update passcode_resets set attempts = attempts + 1 where id = $1`, [r.id]);
      const left = RESET_MAX_ATTEMPTS - r.attempts - 1;
      throw bad('RESET_CODE_WRONG', left > 0 ? `That code is not right. ${left} attempt${left === 1 ? '' : 's'} left.` : 'Too many wrong attempts. Request a new code.', { attemptsLeft: Math.max(left, 0) });
    }
    const token = newToken();
    const done = await q(
      pool,
      `update passcode_resets set verified_at = app_now(), token_hash = $2, expires_at = app_now() + make_interval(mins => $3)
        where id = $1 and verified_at is null returning id`,
      [r.id, hmac(`reset-token:${token}`), RESET_TTL_MINUTES],
    );
    if (!done.length) throw bad('RESET_CODE_INVALID', 'This code is no longer valid. Request a new one.');
    return { resetToken: token };
  });

  app.post('/api/auth/passcode/reset/complete', { config: publicRoute }, async (req) => {
    const body = parse(z.object({ resetToken: z.string().min(20).max(100), pin: passcodeField }), req.body);
    const r = await maybe(pool, `select *, expires_at < app_now() as expired from passcode_resets where token_hash = $1 and consumed_at is null`, [hmac(`reset-token:${body.resetToken}`)]);
    if (!r || r.expired) throw bad('RESET_EXPIRED', 'This reset has expired. Start again.');
    const user = await one(pool, `select date_of_birth, pin_hash from users where id = $1`, [r.user_id]);
    const weak = weakPasscode(body.pin, birthYearOf(user.date_of_birth));
    if (weak) throw bad('WEAK_PASSCODE', weak);
    await tx(r.user_id, async (c) => {
      const taken = await q(c, `update passcode_resets set consumed_at = app_now() where id = $1 and consumed_at is null returning id`, [r.id]);
      if (!taken.length) throw bad('RESET_EXPIRED', 'This reset has expired. Start again.');
      await q(c, `update users set pin_hash = $2, pin_failed_attempts = 0, pin_locked_until = null, passcode_reset_at = app_now() where id = $1`, [r.user_id, await hashPin(body.pin)]);
      // Anyone signed in with the old passcode is signed out. Passkeys stay registered.
      await q(c, `update sessions set revoked_at = app_now() where user_id = $1 and revoked_at is null`, [r.user_id]);
      await q(c, `insert into audit_log (actor_id, action, entity_type, entity_id, details) values ($1,'passcode_reset','users',$2,'{}')`, [r.user_id, r.user_id]);
      const holdHours = Number((await one(c, `select value from platform_settings where key = 'passcode_reset_withdrawal_hold_hours'`)).value);
      const phone = (await one(c, `select phone from users where id = $1`, [r.user_id])).phone;
      await sms(c, phone, `WalletPro: your passcode was reset. For your safety, withdrawals are paused for ${holdHours} hours. If this wasn't you, contact support now.`, r.user_id);
    });
    return { ok: true };
  });

  // ---------- Profile → Security: change passcode ----------
  app.post('/api/me/passcode', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const body = parse(z.object({ currentPin: passcodeField, pin: passcodeField }), req.body);
    const row = await one(pool, `select pin_hash, date_of_birth from users where id = $1`, [u.id]);
    if (!(await verifyPin(body.currentPin, row.pin_hash))) throw bad('PASSCODE_WRONG', 'Your current passcode is not right.');
    if (body.pin === body.currentPin) throw bad('SAME_PASSCODE', 'Choose a passcode different from your current one.');
    const weak = weakPasscode(body.pin, birthYearOf(row.date_of_birth));
    if (weak) throw bad('WEAK_PASSCODE', weak);
    await tx(u.id, async (c) => {
      await q(c, `update users set pin_hash = $2 where id = $1`, [u.id, await hashPin(body.pin)]);
      await q(c, `update sessions set revoked_at = app_now() where user_id = $1 and id <> $2 and revoked_at is null`, [u.id, u.session_id]);
      await q(c, `insert into audit_log (actor_id, action, entity_type, entity_id, details) values ($1,'passcode_changed','users',$2,'{}')`, [u.id, u.id]);
    });
    return { ok: true };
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
      await q(c, `update users set biometrics_prompted_at = coalesce(biometrics_prompted_at, app_now()) where id = $1`, [u.id]);
      return one(
        c,
        `insert into webauthn_credentials (user_id, credential_id, public_key, counter, transports, name)
         values ($1,$2,$3,$4,$5,$6) returning id, name, created_at`,
        [u.id, cred.id, Buffer.from(cred.publicKey), cred.counter, cred.transports ?? body.response.response?.transports ?? [], body.name ?? 'Passkey'],
      );
    });
    return { passkey: row, ...(await steps(u.id)) };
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
  app.post('/api/auth/passkeys/login/options', { config: publicRoute }, async (req) => {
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

  app.post('/api/auth/passkeys/login/verify', { config: publicRoute }, async (req, reply) => {
    const body = parse(z.object({ challengeId: z.string().uuid(), response: credentialResponse }), req.body);
    const { rpID, origins } = relyingParty(req);
    const ch = await takeChallenge(body.challengeId, 'login');
    const failed = new AppError(401, 'PASSKEY_FAILED', "We couldn't confirm it's you. Use your passcode.");
    const cred = await maybe(
      pool,
      `select c.*, u.status, u.pin_locked_until, u.pin_locked_until > app_now() as locked
         from webauthn_credentials c join users u on u.id = c.user_id where c.credential_id = $1 and c.revoked_at is null`,
      [body.response.id],
    );
    if (!cred || cred.status !== 'active' || (ch.user_id && ch.user_id !== cred.user_id)) throw failed;
    // A passkey is no way around the passcode lockout: while sign-in is locked it is refused too,
    // before the signature is even checked (signin.md; SCRUM-96 AT6).
    if (cred.locked) {
      throw new AppError(423, 'PIN_LOCKED', 'Too many tries. Sign-in is locked for a while, or reset your passcode.', { lockedUntil: cred.pin_locked_until });
    }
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
    return steps(cred.user_id);
  });
}
