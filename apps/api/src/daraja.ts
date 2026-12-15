/**
 * Safaricom Daraja HTTP client (SCRUM-24 / BL-030, SCRUM-33 / BL-043).
 *
 * Only the "send" half of M-Pesa lives here: OAuth, STK Push, STK status query and B2C.
 * Callbacks, idempotency and ledger postings stay in mpesa.ts and are shared with the
 * simulator. Selected by MPESA_* environment variables; with none set, the simulator runs.
 *
 * Nothing in this file logs request bodies: they carry the Lipa Na M-Pesa password and the
 * B2C security credential.
 */
import { constants, publicEncrypt } from 'node:crypto';

export type DarajaConfig = {
  env: 'sandbox' | 'production';
  baseUrl: string;
  consumerKey: string;
  consumerSecret: string;
  shortcode: string;
  passkey: string;
  transactionType: 'CustomerPayBillOnline' | 'CustomerBuyGoodsOnline';
  partyB: string;
  accountReference: string;
  publicBaseUrl: string;
  callbackIps: string[] | null;
  timeoutMs: number;
  b2c: null | { shortcode: string; initiatorName: string; securityCredential: string; commandId: string };
};

const BASE_URLS = { sandbox: 'https://sandbox.safaricom.co.ke', production: 'https://api.safaricom.co.ke' } as const;

/**
 * Safaricom's published callback source addresses (Daraja docs, "Going live"). Verify against the
 * current list from Safaricom before go-live; MPESA_CALLBACK_IPS can also take an explicit list.
 */
export const SAFARICOM_CALLBACK_IPS = [
  '196.201.214.200', '196.201.214.206', '196.201.213.114', '196.201.214.207', '196.201.214.208', '196.201.213.44',
  '196.201.212.127', '196.201.212.138', '196.201.212.129', '196.201.212.136', '196.201.212.74', '196.201.212.69',
];

const CORE_VARS = ['MPESA_CONSUMER_KEY', 'MPESA_CONSUMER_SECRET', 'MPESA_SHORTCODE', 'MPESA_PASSKEY', 'PUBLIC_BASE_URL'] as const;
const B2C_VARS = ['MPESA_B2C_SHORTCODE', 'MPESA_B2C_INITIATOR_NAME'] as const;

const set = (env: NodeJS.ProcessEnv, k: string) => (env[k] ?? '').trim() !== '';

/**
 * Reads MPESA_* settings. Returns null (simulator) when none of the core variables is set.
 * Throws, naming the missing variables (never their values), when the config is partial or unsafe.
 */
export function darajaConfig(env: NodeJS.ProcessEnv = process.env, demoMode = false): DarajaConfig | null {
  const present = CORE_VARS.filter((k) => set(env, k));
  if (present.length === 0) return null;
  const missing = CORE_VARS.filter((k) => !set(env, k));
  if (missing.length) throw new Error(`Daraja is partly configured; missing ${missing.join(', ')}`);

  const mode = (env.MPESA_ENV ?? 'sandbox').trim();
  if (mode !== 'sandbox' && mode !== 'production') throw new Error('MPESA_ENV must be sandbox or production');
  if (mode === 'production' && demoMode) throw new Error('DEMO_MODE must be off when MPESA_ENV=production (real money moves)');

  const b2cPresent = B2C_VARS.filter((k) => set(env, k));
  const hasCredential = set(env, 'MPESA_B2C_SECURITY_CREDENTIAL') || (set(env, 'MPESA_B2C_INITIATOR_PASSWORD') && set(env, 'MPESA_B2C_CERT'));
  let b2c: DarajaConfig['b2c'] = null;
  if (b2cPresent.length || hasCredential) {
    const b2cMissing: string[] = B2C_VARS.filter((k) => !set(env, k));
    if (!hasCredential) b2cMissing.push('MPESA_B2C_SECURITY_CREDENTIAL (or MPESA_B2C_INITIATOR_PASSWORD + MPESA_B2C_CERT)');
    if (b2cMissing.length) throw new Error(`Daraja B2C is partly configured; missing ${b2cMissing.join(', ')}`);
    b2c = {
      shortcode: env.MPESA_B2C_SHORTCODE!.trim(),
      initiatorName: env.MPESA_B2C_INITIATOR_NAME!.trim(),
      securityCredential: set(env, 'MPESA_B2C_SECURITY_CREDENTIAL')
        ? env.MPESA_B2C_SECURITY_CREDENTIAL!.trim()
        : securityCredential(env.MPESA_B2C_INITIATOR_PASSWORD!, env.MPESA_B2C_CERT!),
      commandId: (env.MPESA_B2C_COMMAND_ID ?? 'BusinessPayment').trim(),
    };
  } else if (mode === 'production') {
    // A simulated payout in production would mark money as sent that never left. Refuse to start.
    throw new Error(`MPESA_ENV=production needs B2C configured: ${B2C_VARS.join(', ')}, MPESA_B2C_SECURITY_CREDENTIAL`);
  }

  const txType = (env.MPESA_TRANSACTION_TYPE ?? 'CustomerPayBillOnline').trim();
  if (txType !== 'CustomerPayBillOnline' && txType !== 'CustomerBuyGoodsOnline') {
    throw new Error('MPESA_TRANSACTION_TYPE must be CustomerPayBillOnline or CustomerBuyGoodsOnline');
  }
  const publicBaseUrl = env.PUBLIC_BASE_URL!.trim().replace(/\/+$/, '');
  if (mode === 'production' && !publicBaseUrl.startsWith('https://')) throw new Error('PUBLIC_BASE_URL must be https in production');
  const ips = (env.MPESA_CALLBACK_IPS ?? '').trim();

  return {
    env: mode,
    baseUrl: (env.MPESA_BASE_URL ?? BASE_URLS[mode]).replace(/\/+$/, ''),
    consumerKey: env.MPESA_CONSUMER_KEY!.trim(),
    consumerSecret: env.MPESA_CONSUMER_SECRET!.trim(),
    shortcode: env.MPESA_SHORTCODE!.trim(),
    passkey: env.MPESA_PASSKEY!.trim(),
    transactionType: txType,
    partyB: (env.MPESA_PARTY_B ?? env.MPESA_SHORTCODE!).trim(),
    accountReference: (env.MPESA_ACCOUNT_REFERENCE ?? 'WalletPro').trim().slice(0, 12),
    publicBaseUrl,
    callbackIps: ips === '' ? null : ips === 'safaricom' ? SAFARICOM_CALLBACK_IPS : ips.split(',').map((s) => s.trim()).filter(Boolean),
    timeoutMs: Number(env.MPESA_HTTP_TIMEOUT_MS ?? 20_000),
    b2c,
  };
}

/** Initiator password encrypted with Safaricom's public certificate (RSA PKCS#1 v1.5, base64). */
export function securityCredential(initiatorPassword: string, certPem: string): string {
  const pem = certPem.includes('-----BEGIN') ? certPem : Buffer.from(certPem, 'base64').toString('utf8');
  return publicEncrypt({ key: pem, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(initiatorPassword)).toString('base64');
}

/**
 * A Daraja failure. `definite` means Safaricom answered and refused the request, so it was not
 * carried out. `sent` false means the request never left this server (safe to retry later).
 */
export class DarajaError extends Error {
  constructor(message: string, public code: string, public definite: boolean, public sent: boolean, public httpStatus?: number) {
    super(message);
  }
}

type Fetch = typeof fetch;
let fetchImpl: Fetch = (input, init) => fetch(input, init);
/** Tests swap the HTTP layer for recorded responses. */
export function setDarajaFetch(f: Fetch | null) {
  fetchImpl = f ?? ((input, init) => fetch(input, init));
  token = null;
  inflight = null;
}

let token: { value: string; expiresAt: number; key: string } | null = null;
let inflight: Promise<string> | null = null;

/** OAuth client-credentials token, cached until a minute before it expires; one fetch at a time. */
export async function accessToken(cfg: DarajaConfig, force = false): Promise<string> {
  const key = `${cfg.baseUrl}|${cfg.consumerKey}`;
  if (!force && token && token.key === key && Date.now() < token.expiresAt) return token.value;
  if (inflight) return inflight;
  inflight = (async () => {
    let res: Response;
    try {
      res = await fetchImpl(`${cfg.baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
        method: 'GET',
        headers: { Authorization: `Basic ${Buffer.from(`${cfg.consumerKey}:${cfg.consumerSecret}`).toString('base64')}` },
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (e) {
      throw new DarajaError(`OAuth request failed: ${(e as Error).name}`, 'OAUTH_NETWORK', false, false);
    }
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) {
      throw new DarajaError(`OAuth rejected (HTTP ${res.status}${body.errorCode ? ` ${body.errorCode}` : ''})`, 'OAUTH_REJECTED', false, false, res.status);
    }
    const ttl = Number(body.expires_in ?? 3599);
    token = { value: String(body.access_token), expiresAt: Date.now() + Math.max(ttl - 60, 30) * 1000, key };
    return token.value;
  })();
  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

/** POST to Daraja with the cached token; a 401 refreshes the token and retries once. */
async function call(cfg: DarajaConfig, path: string, body: unknown): Promise<{ status: number; json: any }> {
  for (let attempt = 0; ; attempt++) {
    const t = await accessToken(cfg, attempt > 0);
    let res: Response;
    try {
      res = await fetchImpl(`${cfg.baseUrl}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (e) {
      // Timed out or the connection dropped: Safaricom may or may not have acted on it.
      throw new DarajaError(`${path} got no answer: ${(e as Error).name}`, 'NO_ANSWER', false, true);
    }
    if (res.status === 401 && attempt === 0) continue;
    const json: any = await res.json().catch(() => null);
    if (json === null) {
      throw new DarajaError(`${path} answered HTTP ${res.status} without JSON`, 'BAD_ANSWER', false, true, res.status);
    }
    return { status: res.status, json };
  }
}

function refused(path: string, status: number, json: any): DarajaError {
  const code = String(json.errorCode ?? json.ResponseCode ?? `HTTP_${status}`);
  const msg = String(json.errorMessage ?? json.ResponseDescription ?? 'Request refused');
  // 2xx/4xx answers are refusals. A 5xx may have been half-processed, so it is not definite.
  return new DarajaError(`${path} refused: ${code} ${msg}`, code, status < 500, true, status);
}

/** Daraja wants Nairobi local time as YYYYMMDDHHmmss. */
export function darajaTimestamp(d = new Date()): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}${p.month}${p.day}${p.hour === '24' ? '00' : p.hour}${p.minute}${p.second}`;
}

export function stkPassword(cfg: DarajaConfig, timestamp: string): string {
  return Buffer.from(`${cfg.shortcode}${cfg.passkey}${timestamp}`).toString('base64');
}

/** +254712345678 -> 254712345678 */
export const msisdn = (phone: string) => phone.replace(/^\+/, '');

/** Whole shillings only: M-Pesa does not move cents. */
export function shillings(cents: number): number {
  if (!Number.isInteger(cents) || cents % 100 !== 0) throw new DarajaError('M-Pesa amounts must be whole shillings', 'WHOLE_SHILLINGS', true, false);
  return cents / 100;
}

export async function stkPush(
  cfg: DarajaConfig,
  input: { phone: string; amountCents: number; reference?: string; description: string; callbackUrl: string },
): Promise<{ checkoutRequestId: string; merchantRequestId: string; customerMessage: string }> {
  const timestamp = darajaTimestamp();
  const path = '/mpesa/stkpush/v1/processrequest';
  const { status, json } = await call(cfg, path, {
    BusinessShortCode: cfg.shortcode,
    Password: stkPassword(cfg, timestamp),
    Timestamp: timestamp,
    TransactionType: cfg.transactionType,
    Amount: shillings(input.amountCents),
    PartyA: msisdn(input.phone),
    PartyB: cfg.partyB,
    PhoneNumber: msisdn(input.phone),
    CallBackURL: input.callbackUrl,
    AccountReference: (input.reference ?? cfg.accountReference).slice(0, 12),
    TransactionDesc: input.description.slice(0, 13),
  });
  if (status !== 200 || String(json.ResponseCode) !== '0' || !json.CheckoutRequestID) throw refused(path, status, json);
  return { checkoutRequestId: String(json.CheckoutRequestID), merchantRequestId: String(json.MerchantRequestID ?? ''), customerMessage: String(json.CustomerMessage ?? '') };
}

/** STK Push query. "processing" while the customer still has the prompt open. */
export async function stkQuery(cfg: DarajaConfig, checkoutRequestId: string): Promise<{ state: 'processing' } | { state: 'done'; resultCode: number; resultDesc: string }> {
  const timestamp = darajaTimestamp();
  const path = '/mpesa/stkpushquery/v1/query';
  const { status, json } = await call(cfg, path, {
    BusinessShortCode: cfg.shortcode,
    Password: stkPassword(cfg, timestamp),
    Timestamp: timestamp,
    CheckoutRequestID: checkoutRequestId,
  });
  // Daraja answers 500 with errorCode 500.001.1001 while the transaction is still being processed.
  if (String(json.errorCode ?? '') === '500.001.1001') return { state: 'processing' };
  if (status !== 200 || json.ResultCode === undefined) throw refused(path, status, json);
  return { state: 'done', resultCode: Number(json.ResultCode), resultDesc: String(json.ResultDesc ?? '') };
}

export async function b2cPayment(
  cfg: DarajaConfig,
  input: { originatorConversationId: string; phone: string; amountCents: number; remarks: string; resultUrl: string; timeoutUrl: string; occasion?: string },
): Promise<{ conversationId: string; originatorConversationId: string }> {
  if (!cfg.b2c) throw new DarajaError('B2C is not configured', 'B2C_NOT_CONFIGURED', true, false);
  const path = '/mpesa/b2c/v3/paymentrequest';
  const { status, json } = await call(cfg, path, {
    OriginatorConversationID: input.originatorConversationId,
    InitiatorName: cfg.b2c.initiatorName,
    SecurityCredential: cfg.b2c.securityCredential,
    CommandID: cfg.b2c.commandId,
    Amount: shillings(input.amountCents),
    PartyA: cfg.b2c.shortcode,
    PartyB: msisdn(input.phone),
    Remarks: input.remarks.slice(0, 100) || 'WalletPro payout',
    QueueTimeOutURL: input.timeoutUrl,
    ResultURL: input.resultUrl,
    Occasion: (input.occasion ?? '').slice(0, 100),
  });
  if (status !== 200 || String(json.ResponseCode) !== '0') {
    throw refused(path, status, json);
  }
  return { conversationId: String(json.ConversationID ?? ''), originatorConversationId: String(json.OriginatorConversationID ?? input.originatorConversationId) };
}
