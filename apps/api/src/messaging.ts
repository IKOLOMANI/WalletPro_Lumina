/**
 * Outbox sender (SCRUM-11 / BL-010, SCRUM-29 / BL-035).
 *
 * message_outbox stays the source of truth: notify() and sms() only insert rows. This worker
 * sends queued rows through a provider adapter, retries transient failures with backoff, and
 * records delivery status from the provider's delivery reports.
 *
 * With no provider configured for a channel, rows are written as 'sent' by the simulator,
 * exactly as before (the demo SMS inbox reads them). Message bodies (OTP codes) are never logged.
 */
import { timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { pool, q } from './db.js';

export type Channel = 'sms' | 'email';
export type SendResult =
  | { ok: true; providerMessageId: string | null }
  | { ok: false; retryable: boolean; error: string };

export interface MessageProvider {
  name: string;
  send(to: string, body: string): Promise<SendResult>;
}

// ---------------- Africa's Talking SMS ----------------

export type AtConfig = { username: string; apiKey: string; senderId: string | null; baseUrl: string; dlrKey: string | null; timeoutMs: number };

const set = (env: NodeJS.ProcessEnv, k: string) => (env[k] ?? '').trim() !== '';

/**
 * AT_USERNAME + AT_API_KEY switch SMS to Africa's Talking. A partial set throws (names only, never values).
 * In DEMO_MODE only the AT sandbox is allowed: demo data uses real-format numbers, and a live account
 * would text strangers.
 */
export function atConfig(env: NodeJS.ProcessEnv = process.env, demoMode = config.demoMode): AtConfig | null {
  const core = ['AT_USERNAME', 'AT_API_KEY'];
  const present = core.filter((k) => set(env, k));
  if (present.length === 0) return null;
  const missing = core.filter((k) => !set(env, k));
  if (missing.length) throw new Error(`Africa's Talking is partly configured; missing ${missing.join(', ')}`);
  const username = env.AT_USERNAME!.trim();
  if (demoMode && username !== 'sandbox') {
    throw new Error("DEMO_MODE=true only allows the Africa's Talking sandbox (AT_USERNAME=sandbox); a live account would text real numbers");
  }
  // The sandbox app is always called "sandbox" and uses its own host.
  const host = username === 'sandbox' ? 'https://api.sandbox.africastalking.com' : 'https://api.africastalking.com';
  return {
    username,
    apiKey: env.AT_API_KEY!.trim(),
    senderId: set(env, 'AT_SENDER_ID') ? env.AT_SENDER_ID!.trim() : null,
    baseUrl: (env.AT_BASE_URL ?? host).replace(/\/+$/, ''),
    dlrKey: set(env, 'AT_DLR_KEY') ? env.AT_DLR_KEY!.trim() : null,
    timeoutMs: Number(env.AT_HTTP_TIMEOUT_MS ?? 15_000),
  };
}

type Fetch = typeof fetch;
let fetchImpl: Fetch = (input, init) => fetch(input, init);
/** Tests swap the HTTP layer for recorded responses. */
export function setMessagingFetch(f: Fetch | null) {
  fetchImpl = f ?? ((input, init) => fetch(input, init));
}

// Per-recipient status codes from the AT SMS API. 100-102 are accepted; these are worth retrying.
const AT_ACCEPTED = new Set([100, 101, 102]);
const AT_RETRYABLE = new Set([405 /* InsufficientBalance */, 407 /* CouldNotRoute */, 500 /* InternalServerError */, 501 /* GatewayError */]);

export function africasTalking(cfg: AtConfig): MessageProvider {
  return {
    name: 'africastalking',
    async send(to, body) {
      const form = new URLSearchParams({ username: cfg.username, to, message: body });
      if (cfg.senderId) form.set('from', cfg.senderId);
      let res: Response;
      try {
        res = await fetchImpl(`${cfg.baseUrl}/version1/messaging`, {
          method: 'POST',
          headers: { apiKey: cfg.apiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
          signal: AbortSignal.timeout(cfg.timeoutMs),
        });
      } catch (e) {
        return { ok: false, retryable: true, error: `network: ${(e as Error).name}` };
      }
      const text = await res.text().catch(() => '');
      if (!res.ok) {
        // 401 (bad key) is retryable too, so messages survive a credential fix; attempts cap it.
        return { ok: false, retryable: res.status >= 500 || res.status === 401 || res.status === 429, error: `HTTP ${res.status}: ${text.slice(0, 120)}` };
      }
      let json: any;
      try {
        json = JSON.parse(text);
      } catch {
        return { ok: false, retryable: true, error: `HTTP ${res.status}: not JSON` };
      }
      const r = json?.SMSMessageData?.Recipients?.[0];
      if (!r) return { ok: false, retryable: false, error: `Rejected: ${String(json?.SMSMessageData?.Message ?? 'no recipients').slice(0, 120)}` };
      const code = Number(r.statusCode);
      if (AT_ACCEPTED.has(code)) return { ok: true, providerMessageId: r.messageId ? String(r.messageId) : null };
      return { ok: false, retryable: AT_RETRYABLE.has(code), error: `${code} ${String(r.status ?? '')}`.trim() };
    },
  };
}

// ---------------- Provider selection ----------------

const testProviders: Partial<Record<Channel, MessageProvider | null>> = {};
/** Tests can plug in a provider for a channel (null restores config-based selection). */
export function setProvider(channel: Channel, p: MessageProvider | null | undefined) {
  if (p === undefined) delete testProviders[channel];
  else testProviders[channel] = p;
}

export function providerFor(channel: Channel): MessageProvider | null {
  if (channel in testProviders) return testProviders[channel] ?? null;
  if (channel === 'sms') {
    const at = atConfig();
    return at ? africasTalking(at) : null;
  }
  // No email provider is contracted yet: email stays simulated.
  return null;
}

/** How a new outbox row for this channel starts: queued for a real provider, 'sent' when simulated. */
export function outboxRoute(channel: Channel): { status: 'queued' | 'sent'; provider: string } {
  const p = providerFor(channel);
  return p ? { status: 'queued', provider: p.name } : { status: 'sent', provider: 'simulator' };
}

export function messagingMode(): string {
  return `sms=${providerFor('sms')?.name ?? 'simulator'}, email=${providerFor('email')?.name ?? 'simulator'}`;
}

// ---------------- Worker ----------------

const maxAttempts = () => Number(process.env.OUTBOX_MAX_ATTEMPTS ?? 6);
/** 1, 2, 4, 8, 16 ... minutes, capped at an hour. */
export const backoffSeconds = (attempts: number) => Math.min(60 * 2 ** Math.max(attempts - 1, 0), 3600);

let running = false;

/** Send what is due. Safe to run from several instances (rows are claimed with SKIP LOCKED). */
export async function sendOutbox(limit = 50): Promise<{ sent: number; retrying: number; failed: number; expired: number } | { skipped: string }> {
  if (running) return { skipped: 'already running' };
  running = true;
  try {
    // Short-lived messages (OTP codes) are useless once expired: never send them late.
    const expired = await q(pool, `update message_outbox set status = 'expired', updated_at = app_now() where status = 'queued' and expires_at is not null and expires_at <= app_now() returning id`);
    // A worker that died mid-send leaves rows in 'sending'; put them back after ten minutes.
    await q(pool, `update message_outbox set status = 'queued', updated_at = app_now() where status = 'sending' and updated_at < app_now() - interval '10 minutes'`);
    const rows = await q(
      pool,
      `update message_outbox set status = 'sending', attempts = attempts + 1, updated_at = app_now()
        where id in (select id from message_outbox
                      where status = 'queued' and (next_attempt_at is null or next_attempt_at <= app_now())
                      order by created_at limit $1 for update skip locked)
        returning id, channel, recipient, body, provider, attempts`,
      [limit],
    );
    const out = { sent: 0, retrying: 0, failed: 0, expired: expired.length };
    for (const m of rows) {
      const p = providerFor(m.channel);
      let r: SendResult;
      if (!p || p.name !== m.provider) r = { ok: false, retryable: false, error: `Provider ${m.provider} is not configured` };
      else {
        try {
          r = await p.send(m.recipient, m.body);
        } catch (e) {
          r = { ok: false, retryable: true, error: `error: ${(e as Error).name}` };
        }
      }
      if (r.ok) {
        await q(pool, `update message_outbox set status = 'sent', provider_message_id = $2, sent_at = app_now(), last_error = null, updated_at = app_now() where id = $1`, [m.id, r.providerMessageId]);
        out.sent++;
      } else if (r.retryable && m.attempts < maxAttempts()) {
        await q(pool, `update message_outbox set status = 'queued', last_error = $2, next_attempt_at = app_now() + make_interval(secs => $3), updated_at = app_now() where id = $1`, [m.id, r.error, backoffSeconds(m.attempts)]);
        out.retrying++;
      } else {
        await q(pool, `update message_outbox set status = 'failed', last_error = $2, updated_at = app_now() where id = $1`, [m.id, r.error]);
        console.warn(`[outbox] ${m.channel} ${m.id} failed after ${m.attempts} attempt(s): ${r.error}`);
        out.failed++;
      }
    }
    return out;
  } finally {
    running = false;
  }
}

/** Poll often when a real provider is on, so OTP codes arrive within seconds. */
export function startOutboxWorker(intervalMs = Number(process.env.OUTBOX_POLL_MS ?? 3000)) {
  if (!providerFor('sms') && !providerFor('email')) return null;
  const t = setInterval(() => sendOutbox().catch((e) => console.error('[outbox]', (e as Error).message)), intervalMs);
  t.unref();
  return t;
}

// ---------------- Delivery reports ----------------

/** Africa's Talking delivery report statuses. Final ones end the row's lifecycle. */
const AT_DELIVERED = new Set(['Success']);
const AT_FAILED = new Set(['Failed', 'Rejected', 'Expired', 'AbsentSubscriber']);

export function checkDlrKey(key: unknown): boolean {
  const want = atConfig()?.dlrKey;
  if (!want) return false;
  const a = Buffer.from(want);
  const b = Buffer.from(typeof key === 'string' ? key : '');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Idempotent; never moves a row backwards from delivered/failed. */
export async function handleAtDeliveryReport(f: Record<string, unknown>): Promise<{ matched: boolean; status?: string }> {
  const id = typeof f.id === 'string' ? f.id : null;
  const status = typeof f.status === 'string' ? f.status : '';
  if (!id) return { matched: false };
  if (AT_DELIVERED.has(status)) {
    const r = await q(pool, `update message_outbox set status = 'delivered', delivered_at = app_now(), updated_at = app_now() where provider_message_id = $1 and status in ('sent','sending') returning id`, [id]);
    return { matched: r.length > 0, status: 'delivered' };
  }
  if (AT_FAILED.has(status)) {
    const reason = `${status}${typeof f.failureReason === 'string' && f.failureReason ? `: ${f.failureReason}` : ''}`.slice(0, 200);
    const r = await q(pool, `update message_outbox set status = 'failed', last_error = $2, updated_at = app_now() where provider_message_id = $1 and status in ('sent','sending') returning id`, [id, reason]);
    return { matched: r.length > 0, status: 'failed' };
  }
  // Sent / Submitted / Buffered: still on its way.
  const r = await q(pool, `select 1 from message_outbox where provider_message_id = $1`, [id]);
  return { matched: r.length > 0, status: 'sent' };
}
