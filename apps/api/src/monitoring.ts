import type pg from 'pg';
import { maybe, one, q } from './db.js';
import { kes } from './ledger.js';

/**
 * BL-073: transaction monitoring rules. Each rule raises at most one alert per transaction;
 * the ops console reviews alerts and files suspicious transaction reports.
 */
const LARGE = 10_000_000; // KES 100,000
const NEW_ACCOUNT_LARGE = 5_000_000; // KES 50,000 within 7 days of sign-up
const RAPID_COUNT = 5;

export async function evaluateMonitoring(c: pg.PoolClient, txnId: string): Promise<void> {
  const t = await maybe(
    c,
    `select t.*, (select max(abs(amount)) from ledger_entries where transaction_id = t.id) as size,
            u.created_at as user_created
       from ledger_transactions t left join users u on u.id = t.user_id where t.id = $1`,
    [txnId],
  );
  if (!t || t.kind === 'reversal') return;
  const raise = async (rule: string, details: string) => {
    await q(
      c,
      `insert into monitoring_alerts (rule, user_id, group_id, ledger_txn_id, details) values ($1,$2,$3,$4,$5) on conflict do nothing`,
      [rule, t.user_id, t.group_id, t.id, details],
    );
  };
  if (t.size >= LARGE) await raise('LARGE_TRANSACTION', `${t.kind} of ${kes(t.size)} is at or above the ${kes(LARGE)} threshold.`);
  if (t.user_id && t.size >= NEW_ACCOUNT_LARGE) {
    const age = await one(c, `select app_now() - $1::timestamptz < interval '7 days' as fresh`, [t.user_created]);
    if (age.fresh) await raise('NEW_ACCOUNT_LARGE', `${kes(t.size)} moved by an account opened less than 7 days ago.`);
  }
  if (t.kind === 'contribution' && t.user_id) {
    const n = await one(
      c,
      `select count(*)::int as n from ledger_transactions where user_id = $1 and kind = 'contribution' and created_at > app_now() - interval '1 hour'`,
      [t.user_id],
    );
    if (n.n >= RAPID_COUNT) await raise('RAPID_CONTRIBUTIONS', `${n.n} contributions by the same member within one hour.`);
  }
}
