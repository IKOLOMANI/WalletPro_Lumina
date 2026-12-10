import type { FastifyInstance } from 'fastify';
import { config } from './config.js';
import { one, pool } from './db.js';

/**
 * BL-005: Prometheus metrics. Alert rules in infra/alerts.yml page on payment callback
 * failures and on any ledger imbalance. Protect with METRICS_TOKEN in production.
 */
export async function metricsRoutes(app: FastifyInstance) {
  app.get('/metrics', async (req, reply) => {
    const token = process.env.METRICS_TOKEN;
    if (token && req.headers.authorization !== `Bearer ${token}`) return reply.status(401).send('unauthorized');
    const m = await one(
      pool,
      // SCRUM-55: one pass over ledger_entries for both ledger checks. The per-account
      // subquery it replaces took 10 s at 3.2M entries (over the scrape timeout); this takes 0.25 s.
      `with sums as (select account_id, sum(amount) as s from ledger_entries group by account_id),
            ledger as (select coalesce(sum(sums.s), 0) as ledger_sum,
                              count(*) filter (where a.balance <> coalesce(sums.s, 0)) as balance_mismatch
                         from accounts a full join sums on sums.account_id = a.id)
       select (select ledger_sum from ledger) as ledger_sum,
              (select balance_mismatch from ledger) as balance_mismatch,
              (select count(*) from mpesa_stk_requests where status = 'failed') as stk_failed,
              (select count(*) from mpesa_stk_requests where status = 'succeeded') as stk_succeeded,
              (select count(*) from mpesa_stk_requests where status = 'pending' and created_at < app_now() - interval '10 minutes') as stk_stuck,
              (select coalesce(sum(callback_count - 1),0) from mpesa_stk_requests where callback_count > 1) as stk_duplicate_callbacks,
              (select count(*) from payouts where status = 'failed') as payouts_failed,
              (select count(*) from payouts where status = 'processing' and created_at < app_now() - interval '30 minutes') as payouts_stuck,
              (select count(*) from payouts where send_state = 'sending' and created_at < app_now() - interval '5 minutes') as payouts_send_unknown,
              (select count(*) from recon_exceptions where status = 'open') as recon_open,
              (select count(*) from monitoring_alerts where status = 'open') as alerts_open,
              (select count(*) from users where kyc_status = 'in_review') as kyc_queue,
              (select count(*) from message_outbox where status = 'failed' and created_at > app_now() - interval '1 day') as outbox_failed,
              (select count(*) from message_outbox where status in ('queued','sending') and created_at < app_now() - interval '5 minutes') as outbox_backlog,
              (select count(*) from outflow_requests where status = 'pending') as requests_pending,
              (select count(*) from users where national_id_enc is not null and get_byte(national_id_enc, 0) <> $1) as pii_old_key`,
      [config.pii.active],
    );
    const lines = [
      ['walletpro_ledger_sum_cents', 'Sum of all ledger entries; must be 0', m.ledger_sum],
      ['walletpro_ledger_balance_mismatch_accounts', 'Accounts whose cached balance differs from their entries', m.balance_mismatch],
      ['walletpro_stk_callbacks_failed_total', 'STK push requests that failed', m.stk_failed],
      ['walletpro_stk_callbacks_succeeded_total', 'STK push requests that succeeded', m.stk_succeeded],
      ['walletpro_stk_pending_stuck', 'STK requests with no callback after 10 minutes', m.stk_stuck],
      ['walletpro_stk_duplicate_callbacks_total', 'Duplicate callbacks received (credited once)', m.stk_duplicate_callbacks],
      ['walletpro_payouts_failed_total', 'Payouts that failed and were returned', m.payouts_failed],
      ['walletpro_payouts_stuck', 'Payouts processing for over 30 minutes', m.payouts_stuck],
      ['walletpro_payouts_send_unconfirmed', 'Payouts sent to Daraja with no answer (not resent; check with Safaricom)', m.payouts_send_unknown],
      ['walletpro_recon_exceptions_open', 'Open reconciliation exceptions', m.recon_open],
      ['walletpro_monitoring_alerts_open', 'Open transaction monitoring alerts', m.alerts_open],
      ['walletpro_kyc_review_queue', 'Users waiting for manual KYC review', m.kyc_queue],
      ['walletpro_outbox_failed_24h', 'SMS/email messages that failed in the last day', m.outbox_failed],
      ['walletpro_outbox_backlog', 'SMS/email messages waiting over 5 minutes to send', m.outbox_backlog],
      ['walletpro_outflow_requests_pending', 'Outflow requests awaiting approval', m.requests_pending],
      ['walletpro_pii_rows_on_old_key', 'Rows with PII still encrypted under a key older than the active one', m.pii_old_key],
      ['walletpro_pii_active_key_version', 'Version of the key that encrypts new PII', config.pii.active],
    ];
    reply.header('content-type', 'text/plain; version=0.0.4');
    return lines.map(([name, help, v]) => `# HELP ${name} ${help}\n# TYPE ${name} gauge\n${name} ${Number(v)}`).join('\n') + '\n';
  });
}
