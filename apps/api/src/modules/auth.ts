import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { maybe, one, pool, q, tx } from '../db.js';
import { AppError, SESSION_COOKIE, bad, conflict, me, parse, readToken } from '../http.js';
import { notify, sms } from '../notify.js';
import { encryptPii, hashNationalId, hashPin, hmac, newToken, normalisePhone, otpCode, safeEqual, verifyPin } from '../security.js';
import { consentsSchema, emailSchema, findByIdentifier, identifierHash, nameSchema, startEmailVerification } from './identity.js';
import { birthYearOf, weakPasscode } from '../passcode.js';

const RESEND_COOLDOWN_SECONDS = 30;
const PIN_LOCK_MINUTES = 15; // signin.md: 5 tries, then 15 minutes

const phoneSchema = z.string().transform((v, ctx) => {
  const p = normalisePhone(v);
  if (!p) {
    ctx.addIssue({ code: 'custom', message: 'Enter a Kenyan mobile number, e.g. 0712 345 678' });
    return z.NEVER;
  }
  return p;
});

export const pinSchema = z.string().regex(/^\d{4}$/, 'Use 4 numbers.');

export async function startSession(userId: string, stage: 'registration' | 'full', reply: FastifyReply) {
  const token = newToken();
  await q(pool, `insert into sessions (token_hash, user_id, stage) values ($1,$2,$3)`, [hmac(token), userId, stage]);
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: 60 * 60 * 24,
  });
  return token;
}

/** Where the user is in onboarding (original screens: profile → pin → kyc → done). */
export async function onboardingStep(userId: string): Promise<string> {
  const u = await one(pool, `select full_name, pin_hash, kyc_status from users where id = $1`, [userId]);
  if (!u.full_name) return 'profile';
  if (!u.pin_hash) return 'pin';
  if (u.kyc_status !== 'verified') return 'kyc';
  return 'done';
}

/**
 * The first unfinished step of the redesigned sign-up (docs/design/screens/signup.md):
 * email → name → id_check → passcode → biometrics → kyc → done. Accounts that already have a
 * passcode never go back to the earlier steps.
 */
export async function signupStep(userId: string): Promise<string> {
  const u = await one(
    pool,
    `select email_verified_at, first_name, surname, date_of_birth, national_id_hash, pin_hash, biometrics_prompted_at, kyc_status,
            exists (select 1 from consents where user_id = users.id and purpose = 'terms' and granted) as terms
       from users where id = $1`,
    [userId],
  );
  if (!u.pin_hash) {
    if (!u.email_verified_at) return 'email';
    if (!u.first_name || !u.surname || !u.date_of_birth || !u.terms) return 'name';
    if (!u.national_id_hash) return 'id_check';
    return 'passcode';
  }
  if (!u.biometrics_prompted_at) return 'biometrics';
  if (u.kyc_status !== 'verified') return 'kyc';
  return 'done';
}

/** Both step values, for every response that moves onboarding forward. */
export async function steps(userId: string) {
  return { step: await onboardingStep(userId), signupStep: await signupStep(userId) };
}

export default async function authRoutes(app: FastifyInstance) {
  // BL-010: request an OTP. Codes expire after 5 minutes; each resend issues a fresh code and expiry.
  app.post('/api/auth/otp/request', { config: { policy: { auth: 'public' } } }, async (req) => {
    const { phone } = parse(z.object({ phone: phoneSchema }), req.body);
    const recent = await maybe(
      pool,
      `select extract(epoch from (app_now() - created_at))::int as age from otp_challenges where phone = $1 order by created_at desc limit 1`,
      [phone],
    );
    if (recent && recent.age < RESEND_COOLDOWN_SECONDS) {
      throw new AppError(429, 'OTP_COOLDOWN', `Please wait ${RESEND_COOLDOWN_SECONDS - recent.age} seconds before requesting another code.`);
    }
    const hourly = await one(pool, `select count(*)::int as n from otp_challenges where phone = $1 and created_at > app_now() - interval '1 hour'`, [phone]);
    if (hourly.n >= 5) throw new AppError(429, 'OTP_LIMIT', 'Too many codes requested. Try again in an hour.');

    const existing = await maybe(pool, `select id, pin_hash from users where phone = $1`, [phone]);
    if (existing?.pin_hash) {
      // Don't issue sign-up codes for finished accounts; tell the owner by SMS instead.
      await sms(pool, phone, 'WalletPro: this number already has an account. Sign in with your PIN.', existing.id);
      throw conflict('ALREADY_REGISTERED', 'This phone number is already registered. Sign in with your PIN instead.');
    }
    const code = otpCode();
    // A new code invalidates any older unused codes for this number.
    await q(pool, `update otp_challenges set consumed_at = app_now() where phone = $1 and consumed_at is null`, [phone]);
    const ch = await one(
      pool,
      `insert into otp_challenges (phone, code_hash, expires_at) values ($1,$2, app_now() + make_interval(mins => $3)) returning id, expires_at`,
      [phone, hmac(`${phone}:${code}`), config.otpTtlMinutes],
    );
    await sms(pool, phone, `Your WalletPro verification code is ${code}. It expires in ${config.otpTtlMinutes} minutes. Never share it.`);
    return { challengeId: ch.id, expiresAt: ch.expires_at, resendInSeconds: RESEND_COOLDOWN_SECONDS };
  });

  // BL-010: verify the OTP. Wrong codes count; 5 wrong attempts kill the code.
  app.post('/api/auth/otp/verify', { config: { policy: { auth: 'public' } } }, async (req, reply) => {
    const body = parse(z.object({ challengeId: z.string().uuid(), code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') }), req.body);
    const ch = await maybe(
      pool,
      `select *, expires_at < app_now() as expired from otp_challenges where id = $1`,
      [body.challengeId],
    );
    if (!ch || ch.consumed_at) throw bad('OTP_INVALID', 'This code is no longer valid. Request a new one.');
    if (ch.expired) throw bad('OTP_EXPIRED', 'This code has expired. Request a new one.');
    if (ch.attempts >= config.otpMaxAttempts) throw bad('OTP_LOCKED', 'Too many wrong attempts. Request a new code.');
    if (!safeEqual(hmac(`${ch.phone}:${body.code}`), ch.code_hash)) {
      await q(pool, `update otp_challenges set attempts = attempts + 1 where id = $1`, [ch.id]);
      const left = config.otpMaxAttempts - ch.attempts - 1;
      throw bad('OTP_WRONG', left > 0 ? `That code is not right. ${left} attempt${left === 1 ? '' : 's'} left.` : 'Too many wrong attempts. Request a new code.');
    }
    await q(pool, `update otp_challenges set consumed_at = app_now() where id = $1`, [ch.id]);
    const user =
      (await maybe(pool, `select id, pin_hash from users where phone = $1`, [ch.phone])) ??
      (await one(pool, `insert into users (phone) values ($1) returning id, pin_hash`, [ch.phone]));
    if (user.pin_hash) throw conflict('ALREADY_REGISTERED', 'This phone number is already registered. Sign in with your PIN instead.');
    await startSession(user.id, 'registration', reply);
    return steps(user.id);
  });

  // BL-011: profile with duplicate national ID check; BL-072: consent per purpose.
  app.post('/api/auth/profile', { config: { policy: { auth: 'registration' } } }, async (req) => {
    const u = me(req);
    const body = parse(
      z.object({
        // New clients send firstName + surname; fullName is kept for older clients.
        firstName: nameSchema('First name').optional(),
        surname: nameSchema('Surname').optional(),
        otherNames: nameSchema('Other names').optional().or(z.literal('')),
        fullName: z.string().trim().min(3, 'Enter your full name').max(80).optional(),
        nationalId: z.string().trim().regex(/^[0-9]{6,9}$/, 'National ID should be 6 to 9 digits'),
        dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        email: emailSchema.optional().or(z.literal('')),
        consents: consentsSchema,
      }),
      req.body,
    );
    let firstName = body.firstName;
    let surname = body.surname;
    if (!firstName || !surname) {
      if (!body.fullName) throw bad('VALIDATION', 'Enter your first name and surname');
      const parts = body.fullName.split(/\s+/);
      surname = parts.length > 1 ? parts.pop()! : undefined;
      firstName = parts.join(' ');
      if (!surname) throw bad('VALIDATION', 'Enter your first name and surname');
    }
    const otherNames = body.firstName && body.surname ? body.otherNames || null : null;
    const fullName = [firstName, otherNames, surname].filter(Boolean).join(' ');
    const dob = new Date(body.dateOfBirth);
    const age = (Date.now() - dob.getTime()) / (365.25 * 24 * 3600 * 1000);
    if (!(age >= 18)) throw bad('UNDERAGE', 'You must be 18 or older to open an account.');
    const idHash = hashNationalId(body.nationalId);
    const dup = await maybe(pool, `select id from users where national_id_hash = $1 and id <> $2`, [idHash, u.id]);
    if (dup) throw conflict('DUPLICATE_NATIONAL_ID', 'This national ID is already registered to another account. Contact support if you think this is a mistake.');
    const emailVerification = await tx(u.id, async (c) => {
      await q(
        c,
        `update users set full_name = $2, first_name = $3, surname = $4, other_names = $9, national_id_hash = $5, national_id_enc = $6, national_id_last4 = $7, date_of_birth = $8,
                id_check_status = coalesce(id_check_status, 'matched'), id_checked_at = coalesce(id_checked_at, app_now())
          where id = $1`,
        [u.id, fullName, firstName, surname, idHash, encryptPii(body.nationalId), body.nationalId.slice(-4), body.dateOfBirth, otherNames],
      );
      const consents: [string, boolean][] = [['terms', true], ['privacy', true], ['kyc_processing', true], ['marketing', body.consents.marketing]];
      for (const [purpose, granted] of consents) {
        await q(c, `insert into consents (user_id, purpose, granted) values ($1,$2,$3)`, [u.id, purpose, granted]);
      }
      await q(c, `insert into audit_log (actor_id, action, entity_type, entity_id, details) values ($1,'profile_completed','users',$2, '{}')`, [u.id, u.id]);
      // Email is optional at sign-up. When given it is saved unverified and a code is emailed.
      if (!body.email) return null;
      const r = await startEmailVerification(c, u.id, body.email, req);
      return { sent: r.sent, expiresAt: r.expiresAt };
    });
    return { ...(await steps(u.id)), emailVerification };
  });

  // BL-012: create PIN (stored only as a salted hash); upgrades the session.
  app.post('/api/auth/pin', { config: { policy: { auth: 'registration' } } }, async (req) => {
    const u = me(req);
    const { pin } = parse(z.object({ pin: pinSchema }), req.body);
    const row = await one(pool, `select full_name, pin_hash, national_id_hash, date_of_birth from users where id = $1`, [u.id]);
    if (!row.full_name) throw bad('PROFILE_REQUIRED', 'Complete your profile first.');
    if (!row.national_id_hash) throw bad('ID_CHECK_REQUIRED', 'Check your national ID first.');
    if (row.pin_hash) throw conflict('PIN_EXISTS', 'You already have a passcode.');
    const weak = weakPasscode(pin, birthYearOf(row.date_of_birth));
    if (weak) throw bad('WEAK_PASSCODE', weak);
    await q(pool, `update users set pin_hash = $2 where id = $1`, [u.id, await hashPin(pin)]);
    await q(pool, `update sessions set stage = 'full' where id = $1`, [u.session_id]);
    return steps(u.id);
  });

  // Sign in with a phone number or verified email and the 4-digit passcode (signin.md).
  // 5 wrong passcodes lock sign-in for 15 minutes. Every failure carries { attemptsLeft } or
  // { lockedUntil }, and an unknown phone or email gets exactly the same answers as a real one.
  app.post('/api/auth/login', { config: { policy: { auth: 'public' } } }, async (req, reply) => {
    const body = parse(
      z.object({
        identifier: z.string().trim().min(3).max(254).optional(),
        phone: z.string().optional(), // older clients
        passcode: z.string().optional(),
        pin: z.string().optional(), // older clients
      }),
      req.body,
    );
    const identifier = body.identifier ?? body.phone;
    if (!identifier) throw bad('VALIDATION', 'Enter your phone number or email');
    const code = body.passcode ?? body.pin ?? '';
    if (!/^\d{4}$/.test(code)) throw bad('VALIDATION', 'Use 4 numbers.');

    const wrong = (attemptsLeft: number) =>
      new AppError(401, 'BAD_CREDENTIALS', `That passcode isn't right. ${attemptsLeft} ${attemptsLeft === 1 ? 'try' : 'tries'} left.`, { attemptsLeft });
    const locked = (until: Date) =>
      new AppError(423, 'PIN_LOCKED', `Too many tries. Sign-in is locked for ${PIN_LOCK_MINUTES} minutes, or reset your passcode.`, { lockedUntil: until });

    const found = await findByIdentifier(pool, identifier);
    const u = found && found.pin_hash && found.status === 'active'
      ? await one(pool, `select id, pin_hash, pin_failed_attempts, pin_locked_until, pin_locked_until > app_now() as locked from users where id = $1`, [found.id])
      : null;

    if (!u) {
      // An email that isn't verified yet, with the right passcode: send a fresh code (signin.md).
      if (identifier.includes('@')) {
        const pending = await q(pool, `select id, pin_hash from users where lower(email) = lower($1) and email_verified_at is null and pin_hash is not null and status = 'active'`, [identifier.trim()]);
        for (const p of pending) {
          if (await verifyPin(code, p.pin_hash)) {
            const sent = await tx(p.id, (c) => startEmailVerification(c, p.id, identifier.trim().toLowerCase(), req)).catch(() => null);
            throw new AppError(403, 'EMAIL_NOT_VERIFIED', "Verify your email first. We've sent a new code.", { email: identifier.trim().toLowerCase(), codeSent: !!sent });
          }
        }
      }
      // No account: count failures against the identifier itself, exactly as for an account.
      const key = identifierHash(identifier);
      const f = await one(
        pool,
        `insert into login_failures (identifier_hash) values ($1)
           on conflict (identifier_hash) do update set updated_at = app_now()
         returning failures, locked_until, locked_until > app_now() as locked`,
        [key],
      );
      if (f.locked) throw locked(f.locked_until);
      const failures = (f.locked_until ? 0 : f.failures) + 1;
      if (failures >= config.pinMaxAttempts) {
        const r = await one(pool, `update login_failures set failures = 0, locked_until = app_now() + make_interval(mins => $2) where identifier_hash = $1 returning locked_until`, [key, PIN_LOCK_MINUTES]);
        throw locked(r.locked_until);
      }
      await q(pool, `update login_failures set failures = $2, locked_until = null where identifier_hash = $1`, [key, failures]);
      throw wrong(config.pinMaxAttempts - failures);
    }

    if (u.locked) throw locked(u.pin_locked_until);
    if (!(await verifyPin(code, u.pin_hash))) {
      const attempts = (u.pin_locked_until ? 0 : u.pin_failed_attempts) + 1;
      if (attempts >= config.pinMaxAttempts) {
        const r = await one(pool, `update users set pin_failed_attempts = 0, pin_locked_until = app_now() + make_interval(mins => $2) where id = $1 returning pin_locked_until`, [u.id, PIN_LOCK_MINUTES]);
        throw locked(r.pin_locked_until);
      }
      await q(pool, `update users set pin_failed_attempts = $2, pin_locked_until = null where id = $1`, [u.id, attempts]);
      throw wrong(config.pinMaxAttempts - attempts);
    }
    await q(pool, `update users set pin_failed_attempts = 0, pin_locked_until = null where id = $1`, [u.id]);
    await startSession(u.id, 'full', reply);
    return steps(u.id);
  });

  app.post('/api/auth/logout', { config: { policy: { auth: 'public' } } }, async (req, reply) => {
    const token = readToken(req);
    if (token) await q(pool, `update sessions set revoked_at = app_now() where token_hash = $1`, [hmac(token)]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', { config: { policy: { auth: 'registration' } } }, async (req) => {
    const u = me(req);
    const row = await one(
      pool,
      `select id, phone, full_name, first_name, surname, other_names, email, email_verified_at is not null as email_verified,
              national_id_last4, id_check_status, date_of_birth, kyc_status, kyc_attempts, roles, created_at,
              biometrics_prompted_at is not null as biometrics_prompted,
              (select count(*)::int from webauthn_credentials w where w.user_id = users.id and w.revoked_at is null) as passkeys
         from users where id = $1`,
      [u.id],
    );
    const unread = await one(pool, `select count(*)::int as n from notifications where user_id = $1 and read_at is null`, [u.id]);
    return { user: row, stage: u.stage, ...(await steps(u.id)), unreadNotifications: unread.n, sessionIdleMinutes: config.sessionIdleMinutes };
  });

  // ---------------- KYC (BL-013, BL-014) ----------------
  app.post('/api/kyc/submit', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const body = parse(z.object({ idDocument: z.string().min(10, 'Capture the front of your ID'), selfie: z.string().min(10, 'Take a selfie') }), req.body);
    void body; // Images go to the KYC partner; this MVP's simulated partner doesn't store them.
    const row = await one(pool, `select kyc_status, kyc_attempts, national_id_last4 from users where id = $1`, [u.id]);
    if (row.kyc_status === 'verified') throw conflict('KYC_DONE', 'You are already verified.');
    if (row.kyc_status === 'pending') throw conflict('KYC_PENDING', 'Your check is already in progress.');
    if (row.kyc_status === 'in_review') throw conflict('KYC_IN_REVIEW', 'Your documents are with our review team. We will notify you within 1 business day.');
    if (row.kyc_status === 'rejected') throw conflict('KYC_REJECTED', 'Your verification was declined. Contact support for help.');
    const attempt = row.kyc_attempts + 1;
    const partnerRef = `KYC-${newToken().slice(0, 12)}`;
    await tx(u.id, async (c) => {
      await q(c, `insert into kyc_checks (user_id, attempt, partner_ref) values ($1,$2,$3)`, [u.id, attempt, partnerRef]);
      await q(c, `update users set kyc_status = 'pending', kyc_attempts = $2 where id = $1`, [u.id, attempt]);
    });
    // Simulated partner: decides after a short delay and calls our webhook handler.
    // Demo rule: national IDs ending in 000 fail the liveness check, to show retries and review.
    const outcome = row.national_id_last4?.endsWith('000') ? 'failed' : 'passed';
    setTimeout(() => {
      handleKycResult(partnerRef, outcome, outcome === 'failed' ? 'Selfie did not match the ID photo' : null).catch((e) => app.log.error(e));
    }, Number(process.env.KYC_SIM_DELAY_MS ?? 2500)).unref();
    return { status: 'pending', attempt, attemptsLeft: config.kycMaxAttempts - attempt };
  });

  // Partner webhook. Real partners sign the body; the shared secret comes from the secret store (BL-006).
  app.post('/api/kyc/webhook', { config: { policy: { auth: 'public' } } }, async (req) => {
    const body = parse(z.object({ partnerRef: z.string(), result: z.enum(['passed', 'failed']), reason: z.string().nullish(), signature: z.string() }), req.body);
    if (!safeEqual(body.signature, hmac(`${body.partnerRef}:${body.result}`))) throw new AppError(401, 'BAD_SIGNATURE', 'Invalid signature');
    await handleKycResult(body.partnerRef, body.result, body.reason ?? null);
    return { ok: true };
  });
}

export async function handleKycResult(partnerRef: string, result: 'passed' | 'failed', reason: string | null) {
  await tx(null, async (c) => {
    const check = await maybe(c, `select * from kyc_checks where partner_ref = $1 for update`, [partnerRef]);
    if (!check || check.status !== 'pending') return; // idempotent
    await q(c, `update kyc_checks set status = $2, failure_reason = $3, decided_at = app_now() where id = $1`, [check.id, result, reason]);
    if (result === 'passed') {
      await q(c, `update users set kyc_status = 'verified' where id = $1`, [check.user_id]);
      await q(c, `insert into audit_log (action, entity_type, entity_id, details) values ('kyc_verified','users',$1,$2)`, [check.user_id, { partnerRef }]);
      await notify(c, [check.user_id], { kind: 'kyc', title: 'Identity verified', body: 'You can now create or join groups and move money.', link: '/' });
    } else if (check.attempt >= config.kycMaxAttempts) {
      // BL-014: after three failed attempts the case goes to manual review.
      await q(c, `update users set kyc_status = 'in_review' where id = $1`, [check.user_id]);
      await q(c, `insert into audit_log (action, entity_type, entity_id, details) values ('kyc_to_review','users',$1,$2)`, [check.user_id, { partnerRef, reason }]);
      await notify(c, [check.user_id], { kind: 'kyc', title: 'Verification under review', body: 'Our team will review your documents and notify you within 1 business day.', link: '/verify' });
    } else {
      await q(c, `update users set kyc_status = 'failed' where id = $1`, [check.user_id]);
      await notify(c, [check.user_id], { kind: 'kyc', title: 'Verification failed', body: `${reason ?? 'We could not verify you'}. You have ${config.kycMaxAttempts - check.attempt} attempt(s) left.`, link: '/verify' });
    }
  });
}
