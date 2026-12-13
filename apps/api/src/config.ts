import { createHash } from 'node:crypto';

const env = process.env;

function required(name: string, fallback?: string): string {
  const v = env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing environment variable ${name}`);
  return v;
}

const isProd = env.NODE_ENV === 'production';

/**
 * BL-006: versioned PII encryption keys. Each ciphertext starts with the version byte of the
 * key that sealed it, so old and new keys can coexist while data is re-encrypted.
 *
 * - Version 1 is the legacy key derived from APP_SECRET. It stays readable while APP_SECRET is
 *   unchanged, so data written before rotation existed needs no migration to keep working.
 * - PII_ENC_KEYS adds keys: "2:<base64 of 32 random bytes>,3:<...>" (from the secret store).
 * - PII_ENC_ACTIVE picks the version that encrypts new data; it defaults to the highest.
 *   Deploy a new key to every instance first, then make it active (see docs/SECRETS.md).
 */
export type PiiKeyring = { active: number; keys: Map<number, Buffer> };

export function loadPiiKeyring(rootSecret: string, raw = '', activeRaw = ''): PiiKeyring {
  const keys = new Map<number, Buffer>([[1, createHash('sha256').update(`pii-enc:${rootSecret}`).digest()]]);
  for (const part of raw.split(',').map((p) => p.trim()).filter(Boolean)) {
    const m = part.match(/^(\d{1,3}):([A-Za-z0-9+/=_-]+)$/);
    if (!m) throw new Error('PII_ENC_KEYS entries must look like "<version>:<base64 key>"');
    const version = Number(m[1]);
    if (version < 2 || version > 255) throw new Error('PII_ENC_KEYS versions must be 2..255 (1 is the APP_SECRET-derived key)');
    if (keys.has(version)) throw new Error(`PII_ENC_KEYS lists version ${version} twice`);
    const key = Buffer.from(m[2], 'base64');
    if (key.length !== 32) throw new Error(`PII_ENC_KEYS version ${version} must be 32 bytes (base64), got ${key.length}`);
    keys.set(version, key);
  }
  const active = activeRaw ? Number(activeRaw) : Math.max(...keys.keys());
  if (!keys.has(active)) throw new Error(`PII_ENC_ACTIVE=${activeRaw} is not a configured key version`);
  return { active, keys };
}

function optionalKey(name: string): Buffer | undefined {
  const v = env[name];
  if (!v) return undefined;
  const key = Buffer.from(v, 'base64');
  if (key.length !== 32) throw new Error(`${name} must be 32 bytes, base64-encoded`);
  return key;
}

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
    // National ID lookup hash. PII_HASH_KEY pins it so APP_SECRET can rotate (docs/SECRETS.md).
    piiHash: optionalKey('PII_HASH_KEY') ?? createHash('sha256').update(`pii-hash:${appSecret}`).digest(),
    token: createHash('sha256').update(`token:${appSecret}`).digest(),
  },
  pii: loadPiiKeyring(appSecret, env.PII_ENC_KEYS, env.PII_ENC_ACTIVE),
  piiReencryptBatch: Number(env.PII_REENCRYPT_BATCH ?? 500),
  webDist: env.WEB_DIST,
  emailCodeTtlMinutes: 15,
  // Passkeys (WebAuthn). The relying-party ID is the site's domain, e.g. walletpro.co.ke, and the
  // origins are the exact URLs the app is served from. In demo mode, when unset, they are taken
  // from the request so the Render demo works under whatever URL it gets. Outside demo mode,
  // passkeys stay off until both are set.
  webauthn: {
    rpName: env.WEBAUTHN_RP_NAME ?? 'WalletPro Lumina',
    rpId: env.WEBAUTHN_RP_ID?.trim() || null,
    origins: (env.WEBAUTHN_ORIGINS ?? '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean),
  },
};
