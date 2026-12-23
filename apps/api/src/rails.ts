/**
 * Payout rails fail closed (SCRUM-104 follow-up).
 *
 * Today every payout (M-Pesa B2C, bank transfer) is a simulator that always "succeeds". That is right
 * for the demo and wrong anywhere else: the wallet would be debited and the member told their money was
 * sent when nothing was. So outside demo mode a payout is allowed only when a REAL adapter has declared
 * itself configured with `registerRealRail()` (the Daraja and bank adapters do this at startup once their
 * credentials are set). There is deliberately no environment switch that turns the simulator on: demo
 * mode is the only way, and demo mode must never be on where real money moves.
 */
import { config } from './config.js';
import { AppError } from './http.js';

export type PayoutChannel = 'mpesa_b2c' | 'bank';
const real = new Set<PayoutChannel>();

/** A real partner adapter calls this once it is configured and able to send money. */
export function registerRealRail(channel: PayoutChannel) {
  real.add(channel);
}

export const payoutRailAvailable = (channel: PayoutChannel) => config.demoMode || real.has(channel);

/** Throws before anything is held, posted or debited. */
export function assertPayoutRail(channel: PayoutChannel) {
  if (payoutRailAvailable(channel)) return;
  throw new AppError(
    503,
    'payouts_unavailable',
    channel === 'bank' ? "Withdrawals to a bank account aren't available yet. No money was taken." : "Withdrawals to M-Pesa aren't available yet. No money was taken.",
  );
}

/** For startup: one plain line per rail that cannot pay out. */
export function payoutRailWarnings(): string[] {
  return (['mpesa_b2c', 'bank'] as const)
    .filter((c) => !payoutRailAvailable(c))
    .map((c) => `Payouts to ${c === 'bank' ? 'bank accounts' : 'M-Pesa'} are OFF: no real partner adapter is configured, and the simulator only runs in demo mode.`);
}
