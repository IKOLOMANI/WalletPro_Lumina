import { createHash } from 'node:crypto';

const env = process.env;

function required(name: string, fallback?: string): string {
  const v = env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing environment variable ${name}`);
  return v;
}

const isProd = env.NODE_ENV === 'production';

// APP_SECRET drives every derived key. In production it must be set explicitly (BL-006).
const appSecret = required('APP_SECRET', isProd ? undefined : 'dev-only-secret-change-me');

export const config = {
  port: Number(env.PORT ?? 3000),
  databaseUrl: required('DATABASE_URL', 'postgres://postgres@127.0.0.1:5432/walletpro'),
  isProd,
  // Demo mode exposes the simulated SMS inbox, M-Pesa phone, persona switcher and clock controls.
  demoMode: (env.DEMO_MODE ?? (isProd ? 'false' : 'true')) === 'true',
  sessionIdleMinutes: 15,
  otpTtlMinutes: 5,
  otpMaxAttempts: 5,
  pinMaxAttempts: 5,
  kycMaxAttempts: 3,
  keys: {
    // Separate keys per purpose, derived from the one secret.
    piiEncryption: createHash('sha256').update(`pii-enc:${appSecret}`).digest(),
    piiHash: createHash('sha256').update(`pii-hash:${appSecret}`).digest(),
    token: createHash('sha256').update(`token:${appSecret}`).digest(),
  },
  webDist: env.WEB_DIST,
};
