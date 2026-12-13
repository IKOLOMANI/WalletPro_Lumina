import { useQuery } from '@tanstack/react-query';
import { ApiError, get } from './api';

/**
 * My wallet (SCRUM-104): a member's own money. Savings are group-only now.
 * [API] Integrations' GET /api/wallet replaces the fallback below; until it lands the balance
 * comes from the personal wallet that /api/savings already reports.
 */
export type Wallet = {
  id?: string;
  balance: number; // cents
  held: number; // cents held for withdrawals in progress
  available: number; // cents
  number: string | null; // 10-digit wallet number, also the bank pay-in reference
  masked: string | null; // "•••• 8216"
  holder: string | null;
};
export type WalletLimits = { minWithdrawal: number; maxWithdrawal: number; maxWithdrawalPerDay: number; withdrawnToday: number };
export type Withdrawal = { id: string; ref: string; method: 'mpesa' | 'bank'; destination: string; amount: number; status: 'processing' | 'succeeded' | 'failed'; receipt: string | null; failureReason: string | null; createdAt: string; completedAt: string | null };
export type WalletData = Wallet & { limits: WalletLimits | null; pending: Withdrawal[] };

/** Contract: docs/api/my-wallet.md (Integrations, SCRUM-104). */
async function fetchWallet(): Promise<WalletData> {
  try {
    const r = await get<{ wallet: { id: string; number: string; maskedNumber: string; holderName: string; balance: number; held: number; available: number }; limits: WalletLimits; pending: Withdrawal[] }>('/api/wallet');
    const w = r.wallet;
    return { id: w.id, balance: w.balance, held: w.held, available: w.available, number: w.number, masked: w.maskedNumber, holder: w.holderName, limits: r.limits ?? null, pending: r.pending ?? [] };
  } catch (e) {
    // [API] Until GET /api/wallet is deployed, read the personal wallet balance from /api/savings.
    if (!(e instanceof ApiError) || e.status !== 404) throw e;
    const s = await get<{ wallet: { balance: number } }>('/api/savings');
    return { balance: s.wallet.balance, held: 0, available: s.wallet.balance, number: null, masked: null, holder: null, limits: null, pending: [] };
  }
}

export function useWallet() {
  return useQuery({ queryKey: ['wallet'], queryFn: fetchWallet });
}

export type WalletTxn = { cursor?: string; id?: string; kind: string; description: string; external_ref?: string | null; created_at: string; amount: number; direction?: 'in' | 'out'; account_kind?: string; account_name?: string; reverses_id?: string | null; status?: 'posted' | 'pending' | 'failed_returned'; fee?: number };
