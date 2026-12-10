import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { maybe, one, pool, q, tx } from '../db.js';
import { AppError, SESSION_COOKIE, bad, conflict, me, parse, readToken } from '../http.js';
import { notify, sms } from '../notify.js';
import { decryptPii, encryptPii, hashNationalId, hashPin, hmac, newToken, normalisePhone, otpCode, verifyPin } from '../security.js';
import { decodeImage, kycProvider, KycPartnerError, mapSmileResult, smileCallbackKey, smileConfig, smileJobStatus, verifySmileSignature, type KycOutcome } from '../kyc.js';
import { timingSafeEqual } from 'node:crypto';

const RESEND_COOLDOWN_SECONDS = 30;
const PIN_LOCK_MINUTES = 30;

const phoneSchema = z.string().transform((v, ctx) => {
  const p = normalisePhone(v);
  if (!p) {
    ctx.addIssue({ code: 'custom', message: 'Enter a Kenyan mobile number, e.g. 0712 345 678' });
    return z.NEVER;
  }
  return p;
});

export const pinSchema = z
  .string()
  .regex(/^\d{4}$/, 'PIN must be 4 digits')
  .refine((p) => !/^(\d)\1{3}$/.test(p), 'PIN cannot be the same digit four times')
  .refine((p) => !['0123', '1234', '2345', '3456', '4567', '5678', '6789', '9876', '8765', '7654', '6543', '5432', '4321', '3210'].includes(p), 'PIN cannot be a simple sequence');

async function startSession(userId: string, stage: 'registration' | 'full', reply: FastifyReply) {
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

/** Where the user is in onboarding; the web app routes on this. */
export async function onboardingStep(userId: string): Promise<string> {
  const u = await one(pool, `select full_name, pin_hash, kyc_status from users where id = $1`, [userId]);
  if (!u.full_name) return 'profile';
  if (!u.pin_hash) return 'pin';
  if (u.kyc_status !== 'verified') return 'kyc';
  return 'done';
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
    await sms(pool, phone, `Your WalletPro verification code is ${code}. It expires in ${config.otpTtlMinutes} minutes. Never share it.`, null, { ttlMinutes: config.otpTtlMinutes });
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
    if (hmac(`${ch.phone}:${body.code}`) !== ch.code_hash) {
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
    return { step: await onboardingStep(user.id) };
  });

  // BL-011: profile with duplicate national ID check; BL-072: consent per purpose.
  app.post('/api/auth/profile', { config: { policy: { auth: 'registration' } } }, async (req) => {
    const u = me(req);
    const body = parse(
      z.object({
        fullName: z.string().trim().min(3, 'Enter your full name').max(80),
        nationalId: z.string().trim().regex(/^[0-9]{6,9}$/, 'National ID should be 6 to 9 digits'),
        dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        email: z.string().trim().email().optional().or(z.literal('')),
        consents: z.object({ terms: z.literal(true, { errorMap: () => ({ message: 'You must accept the terms' }) }), privacy: z.literal(true, { errorMap: () => ({ message: 'You must accept the privacy notice' }) }), kycProcessing: z.literal(true, { errorMap: () => ({ message: 'Consent to identity checks is required' }) }), marketing: z.boolean().default(false) }),
      }),
      req.body,
    );
    const dob = new Date(body.dateOfBirth);
    const age = (Date.now() - dob.getTime()) / (365.25 * 24 * 3600 * 1000);
    if (!(age >= 18)) throw bad('UNDERAGE', 'You must be 18 or older to open an account.');
    const idHash = hashNationalId(body.nationalId);
    const dup = await maybe(pool, `select id from users where national_id_hash = $1 and id <> $2`, [idHash, u.id]);
    if (dup) throw conflict('DUPLICATE_NATIONAL_ID', 'This national ID is already registered to another account. Contact support if you think this is a mistake.');
    await tx(u.id, async (c) => {
      await q(
        c,
        `update users set full_name = $2, national_id_hash = $3, national_id_enc = $4, national_id_last4 = $5, date_of_birth = $6, email = nullif($7,'')
          where id = $1`,
        [u.id, body.fullName, idHash, encryptPii(body.nationalId), body.nationalId.slice(-4), body.dateOfBirth, body.email ?? ''],
      );
      const consents: [string, boolean][] = [['terms', true], ['privacy', true], ['kyc_processing', true], ['marketing', body.consents.marketing]];
      for (const [purpose, granted] of consents) {
        await q(c, `insert into consents (user_id, purpose, granted) values ($1,$2,$3)`, [u.id, purpose, granted]);
      }
      await q(c, `insert into audit_log (actor_id, action, entity_type, entity_id, details) values ($1,'profile_completed','users',$2, '{}')`, [u.id, u.id]);
    });
    return { step: await onboardingStep(u.id) };
  });

  // BL-012: create PIN (stored only as a salted hash); upgrades the session.
  app.post('/api/auth/pin', { config: { policy: { auth: 'registration' } } }, async (req) => {
    const u = me(req);
    const { pin } = parse(z.object({ pin: pinSchema }), req.body);
    const row = await one(pool, `select full_name, pin_hash from users where id = $1`, [u.id]);
    if (!row.full_name) throw bad('PROFILE_REQUIRED', 'Complete your profile first.');
    if (row.pin_hash) throw conflict('PIN_EXISTS', 'You already have a PIN.');
    await q(pool, `update users set pin_hash = $2 where id = $1`, [u.id, await hashPin(pin)]);
    await q(pool, `update sessions set stage = 'full' where id = $1`, [u.session_id]);
    return { step: await onboardingStep(u.id) };
  });

  // BL-012: PIN sign-in with lockout after repeated failures.
  app.post('/api/auth/login', { config: { policy: { auth: 'public' } } }, async (req, reply) => {
    const body = parse(z.object({ phone: phoneSchema, pin: z.string().regex(/^\d{4}$/, 'PIN must be 4 digits') }), req.body);
    const u = await maybe(pool, `select id, pin_hash, pin_failed_attempts, pin_locked_until > app_now() as locked, status from users where phone = $1`, [body.phone]);
    const generic = new AppError(401, 'BAD_CREDENTIALS', 'Phone number or PIN is not correct.');
    if (!u || !u.pin_hash || u.status !== 'active') throw generic;
    if (u.locked) throw new AppError(423, 'PIN_LOCKED', `Too many wrong PINs. Try again in ${PIN_LOCK_MINUTES} minutes.`);
    if (!(await verifyPin(body.pin, u.pin_hash))) {
      const attempts = u.pin_failed_attempts + 1;
      if (attempts >= config.pinMaxAttempts) {
        await q(pool, `update users set pin_failed_attempts = 0, pin_locked_until = app_now() + make_interval(mins => $2) where id = $1`, [u.id, PIN_LOCK_MINUTES]);
        throw new AppError(423, 'PIN_LOCKED', `Too many wrong PINs. Try again in ${PIN_LOCK_MINUTES} minutes.`);
      }
      await q(pool, `update users set pin_failed_attempts = $2 where id = $1`, [u.id, attempts]);
      throw generic;
    }
    await q(pool, `update users set pin_failed_attempts = 0, pin_locked_until = null where id = $1`, [u.id]);
    await startSession(u.id, 'full', reply);
    return { step: await onboardingStep(u.id) };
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
      `select id, phone, full_name, email, national_id_last4, date_of_birth, kyc_status, kyc_attempts, roles, created_at from users where id = $1`,
      [u.id],
    );
    const unread = await one(pool, `select count(*)::int as n from notifications where user_id = $1 and read_at is null`, [u.id]);
    return { user: row, stage: u.stage, step: await onboardingStep(u.id), unreadNotifications: unread.n, sessionIdleMinutes: config.sessionIdleMinutes };
  });

  // ---------------- KYC (BL-013, BL-014) ----------------
  app.post('/api/kyc/submit', { config: { policy: { auth: 'user' } } }, async (req) => {
    const u = me(req);
    const body = parse(z.object({ idDocument: z.string().min(10, 'Capture the front of your ID'), selfie: z.string().min(10, 'Take a selfie') }), req.body);
    // Images go to the KYC partner only; WalletPro does not store them.
    const provider = kycProvider(config.demoMode);
    const images = provider ? { idDocument: decodeImage(body.idDocument), selfie: decodeImage(body.selfie) } : null;
    if (images && (!images.idDocument || !images.selfie)) throw bad('VALIDATION', 'Photos must be JPEG or PNG images. Please retake them.');
    const partnerRef = `KYC-${newToken().slice(0, 12)}`;
    // The user row is locked while the status is checked and set to pending, so a double tap
    // cannot start two (paid) partner jobs or skip an attempt number.
    const { row, attempt } = await tx(u.id, async (c) => {
      const row = await one(c, `select kyc_status, kyc_attempts, national_id_last4, national_id_enc, full_name, date_of_birth from users where id = $1 for update`, [u.id]);
      if (row.kyc_status === 'verified') throw conflict('KYC_DONE', 'You are already verified.');
      if (row.kyc_status === 'pending') throw conflict('KYC_PENDING', 'Your check is already in progress.');
      if (row.kyc_status === 'in_review') throw conflict('KYC_IN_REVIEW', 'Your documents are with our review team. We will notify you within 1 business day.');
      if (row.kyc_status === 'rejected') throw conflict('KYC_REJECTED', 'Your verification was declined. Contact support for help.');
      const attempt = row.kyc_attempts + 1;
      await q(c, `insert into kyc_checks (user_id, attempt, partner_ref, provider) values ($1,$2,$3,$4)`, [u.id, attempt, partnerRef, provider?.name ?? 'simulator']);
      await q(c, `update users set kyc_status = 'pending', kyc_attempts = $2 where id = $1`, [u.id, attempt]);
      return { row, attempt };
    });
    if (provider && images) {
      // The check is committed first so a fast partner callback always finds it.
      try {
        const r = await provider.submit({
          partnerRef, userId: u.id, idNumber: decryptPii(row.national_id_enc), fullName: row.full_name ?? '',
          dateOfBirth: row.date_of_birth ? String(row.date_of_birth).slice(0, 10) : null, idDocument: images.idDocument, selfie: images.selfie!,
        });
        await q(pool, `update kyc_checks set provider_job_id = $2 where partner_ref = $1`, [partnerRef, r.providerJobId]);
      } catch (e) {
        app.log.warn(`[kyc] ${provider.name} did not accept ${partnerRef}: ${e instanceof KycPartnerError ? e.code : (e as Error).name}`);
        await handleKycResult(partnerRef, 'error', 'Our verification partner could not take your photos. Please try again', null, { notify: false });
        throw new AppError(502, 'KYC_UNAVAILABLE', 'Identity checks are unavailable right now. Your attempt was not counted. Please try again in a few minutes.');
      }
      return { status: 'pending', attempt, attemptsLeft: config.kycMaxAttempts - attempt };
    }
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
    if (body.signature !== hmac(`${body.partnerRef}:${body.result}`)) throw new AppError(401, 'BAD_SIGNATURE', 'Invalid signature');
    await handleKycResult(body.partnerRef, body.result, body.reason ?? null);
    return { ok: true };
  });

  // Smile ID result callback. Its signature covers only the timestamp, so the URL also carries a
  // secret key, and the decision is re-read from Smile ID's signed job_status before it is applied.
  app.post('/api/kyc/smile-id/callback', { config: { policy: { auth: 'public' } } }, async (req, reply) => {
    const cfg = smileConfig(process.env, config.demoMode);
    if (!cfg) throw new AppError(404, 'NOT_FOUND', 'Not found');
    const key = Buffer.from(String((req.query as any)?.key ?? ''));
    const want = Buffer.from(smileCallbackKey());
    const body: any = req.body ?? {};
    if (key.length !== want.length || !timingSafeEqual(key, want) || !verifySmileSignature(cfg, body.timestamp, body.signature)) {
      req.log.warn(`[kyc] rejected Smile ID callback from ${req.ip}`);
      throw new AppError(401, 'BAD_SIGNATURE', 'Invalid signature');
    }
    const jobId = body.PartnerParams?.job_id;
    const userId = body.PartnerParams?.user_id;
    if (typeof jobId !== 'string' || typeof userId !== 'string') throw bad('BAD_CALLBACK', 'Missing PartnerParams');
    const check = await maybe(pool, `select user_id, status from kyc_checks where partner_ref = $1 and provider = 'smile_id'`, [jobId]);
    if (!check || check.user_id !== userId) throw new AppError(404, 'NOT_FOUND', 'Unknown job');
    if (check.status !== 'pending') return { ok: true, duplicate: true };
    const confirmed = await smileJobStatus(cfg, userId, jobId);
    if (!confirmed.complete || !confirmed.result) return reply.status(202).send({ ok: true, pending: true }); // the poll job picks it up
    const d = mapSmileResult(confirmed.result);
    await handleKycResult(jobId, d.outcome, d.reason, d.resultCode);
    return { ok: true, outcome: d.outcome };
  });
}

/** Job: ask Smile ID about checks whose callback never came (every 10 minutes per check). */
export async function resolvePendingKyc(): Promise<{ checked: number; decided: number } | { skipped: string }> {
  const cfg = smileConfig(process.env, config.demoMode);
  if (!cfg) return { skipped: 'simulator' };
  const rows = await q(
    pool,
    `update kyc_checks set last_polled_at = app_now()
      where id in (select id from kyc_checks where status = 'pending' and provider = 'smile_id'
                     and created_at < app_now() - interval '10 minutes'
                     and (last_polled_at is null or last_polled_at < app_now() - interval '10 minutes')
                   order by created_at limit 25 for update skip locked)
      returning partner_ref, user_id`,
  );
  let decided = 0;
  for (const r of rows) {
    try {
      const s = await smileJobStatus(cfg, r.user_id, r.partner_ref);
      if (!s.complete || !s.result) continue;
      const d = mapSmileResult(s.result);
      await handleKycResult(r.partner_ref, d.outcome, d.reason, d.resultCode);
      decided++;
    } catch (e) {
      console.warn(`[kyc] job_status for ${r.partner_ref} failed: ${e instanceof KycPartnerError ? e.code : (e as Error).name}`);
    }
  }
  return { checked: rows.length, decided };
}

/**
 * Apply a partner decision once (idempotent). passed -> verified; failed -> retry or, on the last
 * attempt, manual review (BL-014); review -> manual review now; error -> the attempt is not counted.
 */
export async function handleKycResult(partnerRef: string, result: KycOutcome, reason: string | null, resultCode: string | null = null, opts: { notify?: boolean } = {}) {
  await tx(null, async (c) => {
    const check = await maybe(c, `select * from kyc_checks where partner_ref = $1 for update`, [partnerRef]);
    if (!check || check.status !== 'pending') return; // idempotent
    await q(c, `update kyc_checks set status = $2, failure_reason = $3, result_code = $4, decided_at = app_now() where id = $1`, [check.id, result, reason, resultCode]);
    if (result === 'error') {
      await q(
        c,
        `update users set kyc_attempts = greatest(kyc_attempts - 1, 0),
                          kyc_status = case when kyc_attempts - 1 > 0 then 'failed' else 'not_started' end
          where id = $1 and kyc_status = 'pending'`,
        [check.user_id],
      );
      if (opts.notify !== false) {
        await notify(c, [check.user_id], { kind: 'kyc', title: 'Verification not completed', body: `${reason ?? 'The check could not be completed'}. This attempt was not counted.`, link: '/verify' });
      }
    } else if (result === 'review') {
      await q(c, `update users set kyc_status = 'in_review' where id = $1`, [check.user_id]);
      await q(c, `insert into audit_log (action, entity_type, entity_id, details) values ('kyc_to_review','users',$1,$2)`, [check.user_id, { partnerRef, reason, resultCode }]);
      await notify(c, [check.user_id], { kind: 'kyc', title: 'Verification under review', body: 'Our team will review your documents and notify you within 1 business day.', link: '/verify' });
    } else if (result === 'passed') {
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
