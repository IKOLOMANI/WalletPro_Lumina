import { useQuery } from '@tanstack/react-query';
import { ApiError, get } from './api';

/**
 * My wallet (SCRUM-104): a member's own money. Savings are group-only now.
 * [API] Integrations' GET /api/wallet replaces the fallback below; until it lands the balance
 * comes from the personal wallet that /api/savings already reports.
 */
export type Wallet = {
  balance: number; // cents
  available: number; // cents, balance minus money held for withdrawals in progress
  held: number;
  number: string | null; // the wallet number (also the bank pay-in reference)
  holder: string | null;
  limits?: { min?: number; maxPerTxn?: number; maxPerDay?: number };
};

async function fetchWallet(): Promise<Wallet> {
  try {
    const w = await get<Partial<Wallet> & { wallet_number?: string; holder_name?: string }>('/api/wallet');
    const balance = w.balance ?? 0;
    const available = w.available ?? balance;
    return { balance, available, held: w.held ?? balance - available, number: w.number ?? w.wallet_number ?? null, holder: w.holder ?? w.holder_name ?? null, limits: w.limits };
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 404) throw e;
    const s = await get<{ wallet: { balance: number } }>('/api/savings');
    return { balance: s.wallet.balance, available: s.wallet.balance, held: 0, number: null, holder: null };
  }
}

export function useWallet() {
  return useQuery({ queryKey: ['wallet'], queryFn: fetchWallet });
}

/** "4821…" → "•••• 4821". */
export function maskedWalletNumber(n: string | null | undefined) {
  if (!n) return null;
  const digits = n.replace(/\D/g, '');
  return `•••• ${digits.slice(-4)}`;
}

export type WalletTxn = { id?: string; description: string; amount: number; kind: string; account_kind?: string; account_name: string; created_at: string; external_ref?: string | null };
