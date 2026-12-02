/**
 * KYC partner adapters (SCRUM-14 / BL-013).
 *
 * A provider takes the ID document, the selfie and the ID details, runs the check, and later
 * reports a result that we map to passed / failed / review / error with a reason a member can
 * read. The simulator (default, and DEMO_MODE) decides after a short delay; Smile ID runs a
 * Biometric KYC or Document Verification job and calls back with a signed result.
 *
 * Never logged: national ID numbers, images, API keys.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { hmac } from './security.js';

export type KycOutcome = 'passed' | 'failed' | 'review' | 'error';
export type KycDecision = { outcome: KycOutcome; reason: string | null; resultCode: string | null };

export type KycSubmission = {
  partnerRef: string; // our job id
  userId: string;
  idNumber: string;
  fullName: string;
  dateOfBirth: string | null; // YYYY-MM-DD
  idDocument: Buffer | null; // front of the ID (JPEG/PNG)
  selfie: Buffer;
};

export interface KycProvider {
  name: string;
  /** Hands the job to the partner. Throws if the partner did not accept it. */
  submit(s: KycSubmission): Promise<{ providerJobId: string | null }>;
}

// ---------------- Smile ID ----------------

export type SmileConfig = {
  env: 'sandbox' | 'production';
  baseUrl: string;
  partnerId: string;
  apiKey: string;
  jobType: 1 | 6; // 1 Biometric KYC (selfie vs ID authority photo), 6 Document Verification
  idType: string;
  country: string;
  callbackUrl: string;
  timeoutMs: number;
};

const set = (env: NodeJS.ProcessEnv, k: string) => (env[k] ?? '').trim() !== '';

/** SMILE_PARTNER_ID + SMILE_API_KEY + PUBLIC_BASE_URL switch KYC to Smile ID. Partial sets throw (names only). */
export function smileConfig(env: NodeJS.ProcessEnv = process.env, demoMode = false): SmileConfig | null {
  const core = ['SMILE_PARTNER_ID', 'SMILE_API_KEY'];
  if (!core.some((k) => set(env, k))) return null;
  const missing = [...core, 'PUBLIC_BASE_URL'].filter((k) => !set(env, k));
  if (missing.length) throw new Error(`Smile ID is partly configured; missing ${missing.join(', ')}`);
  const mode = (env.SMILE_ENV ?? 'sandbox').trim();
  if (mode !== 'sandbox' && mode !== 'production') throw new Error('SMILE_ENV must be sandbox or production');
  if (mode === 'production' && demoMode) throw new Error('DEMO_MODE must be off when SMILE_ENV=production');
  const jobType = Number(env.SMILE_JOB_TYPE ?? 1);
  if (jobType !== 1 && jobType !== 6) throw new Error('SMILE_JOB_TYPE must be 1 (Biometric KYC) or 6 (Document Verification)');
  const base = mode === 'production' ? 'https://api.smileidentity.com/v1' : 'https://testapi.smileidentity.com/v1';
  const publicBase = env.PUBLIC_BASE_URL!.trim().replace(/\/+$/, '');
  return {
    env: mode,
    baseUrl: (env.SMILE_BASE_URL ?? base).replace(/\/+$/, ''),
    partnerId: env.SMILE_PARTNER_ID!.trim(),
    apiKey: env.SMILE_API_KEY!.trim(),
    jobType,
    idType: (env.SMILE_ID_TYPE ?? 'NATIONAL_ID').trim(),
    country: 'KE',
    callbackUrl: `${publicBase}/api/kyc/smile-id/callback?key=${smileCallbackKey()}`,
    timeoutMs: Number(env.SMILE_HTTP_TIMEOUT_MS ?? 30_000),
  };
}

/** Secret in the callback URL: Smile ID's signature covers only the timestamp, not the body. */
export const smileCallbackKey = () => hmac('smile-id-callback').slice(0, 24);

/** Smile ID v2 signature: base64(HMAC-SHA256(api_key, timestamp + partner_id + "sid_request")). */
export function smileSignature(cfg: Pick<SmileConfig, 'apiKey' | 'partnerId'>, timestamp: string): string {
  return createHmac('sha256', cfg.apiKey).update(timestamp + cfg.partnerId + 'sid_request').digest('base64');
}

export function verifySmileSignature(cfg: Pick<SmileConfig, 'apiKey' | 'partnerId'>, timestamp: unknown, signature: unknown): boolean {
  if (typeof timestamp !== 'string' || typeof signature !== 'string' || !timestamp || !signature) return false;
  const want = Buffer.from(smileSignature(cfg, timestamp));
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

type Fetch = typeof fetch;
let fetchImpl: Fetch = (input, init) => fetch(input, init);
export function setKycFetch(f: Fetch | null) {
  fetchImpl = f ?? ((input, init) => fetch(input, init));
}

export class KycPartnerError extends Error {
  constructor(message: string, public code: string) {
    super(message);
  }
}

async function smileJson(cfg: SmileConfig, path: string, body: unknown): Promise<any> {
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(cfg.timeoutMs) });
  } catch (e) {
    throw new KycPartnerError(`${path} got no answer: ${(e as Error).name}`, 'NO_ANSWER');
  }
  const json: any = await res.json().catch(() => null);
  if (!res.ok || !json) throw new KycPartnerError(`${path} refused: HTTP ${res.status} ${json?.code ?? ''} ${String(json?.error ?? '').slice(0, 120)}`.trim(), String(json?.code ?? `HTTP_${res.status}`));
  return json;
}

/** Minimal store-only ZIP (Smile ID's upload format is a zip with info.json and images). */
export function zipStore(files: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const crc = crc32(f.data) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(f.data.length, 18); lh.writeUInt32LE(f.data.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(f.data.length, 20); ch.writeUInt32LE(f.data.length, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, f.data);
    centrals.push(ch, name);
    offset += lh.length + name.length + f.data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function splitName(full: string): { first: string; last: string } {
  const parts = full.trim().split(/\s+/);
  return { first: parts[0] ?? '', last: parts.length > 1 ? parts.slice(1).join(' ') : '' };
}

/**
 * Smile ID server-to-server upload: (1) ask /upload for a signed URL, (2) PUT a zip holding
 * info.json (ID details, partner params) and the images. The result arrives on the callback.
 */
export function smileId(cfg: SmileConfig): KycProvider {
  return {
    name: 'smile_id',
    async submit(s) {
      const timestamp = new Date().toISOString();
      const signature = smileSignature(cfg, timestamp);
      const partner_params = { user_id: s.userId, job_id: s.partnerRef, job_type: cfg.jobType };
      const prep = await smileJson(cfg, '/upload', {
        source_sdk: 'rest_api', source_sdk_version: '1.0.0', file_name: 'kyc.zip', smile_client_id: cfg.partnerId,
        signature, timestamp, partner_params, model_parameters: {}, callback_url: cfg.callbackUrl,
      });
      if (!prep.upload_url) throw new KycPartnerError(`/upload gave no upload_url (code ${prep.code ?? '?'})`, String(prep.code ?? 'NO_UPLOAD_URL'));
      const { first, last } = splitName(s.fullName);
      const images = [{ image_type_id: 2, image: s.selfie.toString('base64'), file_name: '' }];
      if (s.idDocument) images.push({ image_type_id: 3, image: s.idDocument.toString('base64'), file_name: '' });
      const info = {
        package_information: { apiVersion: { buildNumber: 0, majorVersion: 2, minorVersion: 0 }, language: 'typescript' },
        misc_information: { sessionId: randomUUID(), retry: 'false', partner_params, timestamp, file_name: 'kyc.zip', signature, smile_client_id: cfg.partnerId, userData: {} },
        id_info: { first_name: first, last_name: last, country: cfg.country, id_type: cfg.idType, id_number: s.idNumber, dob: s.dateOfBirth ?? '', entered: 'true' },
        images,
        server_information: prep,
      };
      const zip = zipStore([{ name: 'info.json', data: Buffer.from(JSON.stringify(info)) }]);
      let put: Response;
      try {
        put = await fetchImpl(String(prep.upload_url), { method: 'PUT', headers: { 'Content-Type': 'application/zip' }, body: new Uint8Array(zip), signal: AbortSignal.timeout(cfg.timeoutMs) });
      } catch (e) {
        throw new KycPartnerError(`upload got no answer: ${(e as Error).name}`, 'NO_ANSWER');
      }
      if (!put.ok) throw new KycPartnerError(`upload refused: HTTP ${put.status}`, `HTTP_${put.status}`);
      return { providerJobId: prep.smile_job_id ? String(prep.smile_job_id) : null };
    },
  };
}

/** Ask Smile ID for a job's result (confirms callbacks, and finds results whose callback was lost). */
export async function smileJobStatus(cfg: SmileConfig, userId: string, jobId: string): Promise<{ complete: boolean; result: any | null }> {
  const timestamp = new Date().toISOString();
  const json = await smileJson(cfg, '/job_status', {
    signature: smileSignature(cfg, timestamp), timestamp, partner_id: cfg.partnerId, user_id: userId, job_id: jobId, image_links: false, history: false,
  });
  // This answer decides whether someone is verified: require Smile ID's signature on it.
  if (!verifySmileSignature(cfg, json.timestamp, json.signature)) throw new KycPartnerError('job_status answer is unsigned or badly signed', 'BAD_SIGNATURE');
  return { complete: json.job_complete === true, result: json.result ?? null };
}

/**
 * Smile ID result codes -> our outcome. Unknown codes go to manual review: we never auto-pass a
 * code we do not recognise. Codes from Smile ID's "Result codes" reference; confirm on go-live.
 */
const SMILE_CODES: Record<string, KycOutcome> = {
  // Biometric KYC
  '1020': 'passed', // Exact match: selfie matches the ID authority photo
  '1021': 'review', // Partial match: provisional, needs a human
  '1022': 'failed', // No match
  '1013': 'failed', // ID number not found at the ID authority
  '1014': 'failed', // Unsupported ID number format
  '1015': 'error', //  ID authority unavailable
  '1016': 'error', //  Product not enabled for this partner
  // Document Verification
  '0810': 'passed', // Document verified and selfie matches
  '0811': 'review', // Provisional: under human review
  '0812': 'failed', // Document or selfie rejected (machine)
  '0813': 'failed', // Document or selfie rejected (human review)
  // System / upload problems
  '2204': 'error',
  '2205': 'error',
  '2213': 'error',
  '2214': 'error',
};

/** Member-readable reasons from Smile ID's per-check "Actions". */
function reasonFrom(result: any): string | null {
  const a = result?.Actions ?? {};
  const failed = (k: string) => typeof a[k] === 'string' && /fail|not|reject/i.test(a[k]) && !/not applicable/i.test(a[k]);
  if (failed('Liveness_Check')) return 'Selfie liveness check failed. Take a clear selfie in good light, without a hat or glasses';
  if (failed('Selfie_To_ID_Authority_Compare') || failed('Selfie_To_ID_Card_Compare')) return 'Selfie did not match the ID photo';
  if (failed('Verify_ID_Number')) return 'ID number could not be verified with the registry';
  if (failed('Verify_Document') || failed('Document_Check')) return 'ID document could not be verified. Capture the whole front of the ID, sharp and without glare';
  if (failed('Human_Review_Compare') || failed('Human_Review_Liveness_Check')) return 'Our verification partner could not confirm your identity';
  return null;
}

export function mapSmileResult(result: any): KycDecision {
  const code = String(result?.ResultCode ?? '');
  const outcome = SMILE_CODES[code] ?? 'review';
  const text = typeof result?.ResultText === 'string' ? result.ResultText.slice(0, 200) : '';
  if (outcome === 'passed') return { outcome, reason: null, resultCode: code };
  if (outcome === 'error') return { outcome, reason: 'Our verification partner could not complete the check. Please try again', resultCode: code };
  if (outcome === 'review') return { outcome, reason: text || 'Needs a manual check', resultCode: code || null };
  return { outcome, reason: reasonFrom(result) ?? (text || 'We could not verify you'), resultCode: code };
}

// ---------------- Selection ----------------

let testProvider: KycProvider | null | undefined;
export function setKycProvider(p: KycProvider | null | undefined) {
  testProvider = p;
}

/** The configured partner, or null for the built-in simulator. */
export function kycProvider(demoMode: boolean): KycProvider | null {
  if (testProvider !== undefined) return testProvider;
  const cfg = smileConfig(process.env, demoMode);
  return cfg ? smileId(cfg) : null;
}

/** Image from the web app: a data URL or bare base64. Returns null if it is not a JPEG or PNG. */
export function decodeImage(value: string): Buffer | null {
  const m = value.match(/^data:image\/(jpeg|jpg|png);base64,(.+)$/s);
  const b64 = m ? m[2] : value;
  if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) return null;
  const buf = Buffer.from(b64, 'base64');
  const jpeg = buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png = buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return jpeg || png ? buf : null;
}
