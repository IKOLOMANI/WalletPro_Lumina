import { one, pool, q, tx } from './db.js';
import { closeIfDecided } from './proposals.js';
import { expireOutflows } from './modules/outflows.js';
import { accrueInterest, creditMonthlyInterest } from './modules/savings.js';
import { applyPenalties, overdueAndOffset, sendLoanReminders } from './modules/loans.js';
import { reconcile } from './modules/ops.js';
import { advanceElections } from './modules/elections.js';
import { expireNominations } from './modules/groups.js';
import { reencryptPii } from './keyRotation.js';
import { sendPaymentStatusNotifications } from './modules/paymentStatus.js';
import { expireP2pOffers, runP2pLoanJobs } from './modules/p2p.js';

/** Close votes whose 72 hours are up (BL-026, BL-062). */
async function closeDueProposals(): Promise<number> {
  const due = await q(pool, `select id from proposals where status = 'open' and kind <> 'elect_chair' and closes_at <= app_now()`);
  for (const { id } of due) await tx(null, (c) => closeIfDecided(c, id, true));
  return due.length;
}

/** BL-072: retention — drop short-lived security data once it has no further use. */
async function retention() {
  const otp = await q(pool, `delete from otp_challenges where created_at < app_now() - interval '30 days' returning id`);
  const sessions = await q(pool, `delete from sessions where (revoked_at is not null or last_seen_at < app_now() - interval '1 day') and created_at < app_now() - interval '30 days' returning id`);
  const outbox = await q(pool, `delete from message_outbox where created_at < app_now() - interval '180 days' returning id`);
  return { otp: otp.length, sessions: sessions.length, outbox: outbox.length };
}

let running = false;

/** Runs every scheduled job once. Guarded by an advisory lock so only one instance runs them. */
export async function runJobs(): Promise<Record<string, unknown>> {
  if (running) return { skipped: true };
  running = true;
  const c = await pool.connect();
  try {
    const lock = await c.query(`select pg_try_advisory_lock(424242) as ok`);
    if (!lock.rows[0].ok) return { skipped: true };
    const results: Record<string, unknown> = {};
    const step = async (name: string, fn: () => Promise<unknown>) => {
      try {
        results[name] = await fn();
      } catch (e) {
        results[name] = { error: (e as Error).message };
        console.error(`[jobs] ${name} failed`, e);
      }
    };
    await step('expireOutflows', expireOutflows);
    await step('closeDueProposals', closeDueProposals);
    await step('advanceElections', advanceElections);
    await step('expireNominations', expireNominations);
    await step('accrueInterest', accrueInterest);
    await step('creditMonthlyInterest', creditMonthlyInterest);
    await step('applyPenalties', applyPenalties);
    await step('loanReminders', sendLoanReminders);
    await step('paymentStatus', sendPaymentStatusNotifications);
    await step('p2pOffers', expireP2pOffers);
    await step('p2pLoans', runP2pLoanJobs);
    await step('overdueAndOffset', overdueAndOffset);
    await step('reconcile', reconcile);
    await step('reencryptPii', () => reencryptPii());
    const lastRetention = await one(pool, `select max(run_at) > app_now() - interval '1 day' as recent from job_runs where job = 'retention'`);
    if (!lastRetention.recent) {
      await step('retention', retention);
      await q(pool, `insert into job_runs (job, details) values ('retention', $1)`, [results.retention ?? {}]);
    }
    await c.query(`select pg_advisory_unlock(424242)`);
    return results;
  } finally {
    c.release();
    running = false;
  }
}

export function startScheduler(intervalMs = Number(process.env.JOBS_INTERVAL_MS ?? 60_000)) {
  const t = setInterval(() => runJobs().catch((e) => console.error('[jobs]', e)), intervalMs);
  t.unref();
  return t;
}
