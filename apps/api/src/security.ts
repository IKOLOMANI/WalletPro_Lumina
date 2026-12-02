import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomInt, scrypt as _scrypt, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';

function scrypt(pw: string, salt: Buffer, len: number): Promise<Buffer> {
  return new Promise((resolve, reject) => _scrypt(pw, salt, len, (err, key) => (err ? reject(err) : resolve(key))));
}

/** BL-012: PINs are stored only as salted scrypt hashes. */
export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pin, salt, 32);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const [alg, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const key = await scrypt(pin, Buffer.from(saltB64, 'base64'), 32);
  const expected = Buffer.from(keyB64, 'base64');
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Keyed hash for lookups (OTP codes, session tokens). */
export function hmac(value: string, key: Buffer = config.keys.token): string {
  return createHmac('sha256', key).update(value).digest('hex');
}

/** BL-070: national ID is stored as a keyed hash for duplicate checks... */
export function hashNationalId(id: string): string {
  return hmac(id.trim().toUpperCase(), config.keys.piiHash);
}

/** ...and the raw value is AES-256-GCM encrypted, with a version byte so keys can rotate. */
export function encryptPii(plain: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', config.keys.piiEncryption, iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), body]);
}

export function decryptPii(blob: Buffer): string {
  const iv = blob.subarray(1, 13);
  const tag = blob.subarray(13, 29);
  const d = createDecipheriv('aes-256-gcm', config.keys.piiEncryption, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(blob.subarray(29)), d.final()]).toString('utf8');
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function otpCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** Normalise Kenyan mobile numbers to +2547XXXXXXXX / +2541XXXXXXXX. */
export function normalisePhone(input: string): string | null {
  const digits = input.replace(/[\s\-()]/g, '');
  const m = digits.match(/^(?:\+?254|0)?([71]\d{8})$/);
  return m ? `+254${m[1]}` : null;
}

export function maskPhone(p: string): string {
  return p.slice(0, 7) + '***' + p.slice(-3);
}
