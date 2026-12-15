import type pg from 'pg';
import { maybe } from './db.js';
import { AppError } from './http.js';

/**
 * No money leaves a member's own wallets for 24 hours after a passcode reset
 * (`passcode_reset_withdrawal_hold_hours`): if someone took over the account through a reset,
 * the real member has a day to see the SMS and call support. Every endpoint that pays out a
 * member's own money calls this (savings and wallet withdrawals; Integrations' withdraw too).
 */
export async function assertNoWithdrawalHold(c: pg.PoolClient | pg.Pool, userId: string): Promise<void> {
  const r = await maybe(
    c,
    `select u.passcode_reset_at + make_interval(hours => (s.value)::int) as hold_until
       from users u, platform_settings s
      where u.id = $1 and s.key = 'passcode_reset_withdrawal_hold_hours'
        and u.passcode_reset_at + make_interval(hours => (s.value)::int) > app_now()`,
    [userId],
  );
  if (r) {
    throw new AppError(403, 'WITHDRAWAL_HOLD', 'Withdrawals are paused for 24 hours after a passcode reset, to keep your money safe.', { holdUntil: r.hold_until });
  }
}
