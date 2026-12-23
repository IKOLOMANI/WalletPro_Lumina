import { useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { ApiError, get } from './api';

/** My wallets (SCRUM-104, SCRUM-102): a member's own money. Savings are group-only now. */
export type Wallet = {
  id?: string;
  name?: string;
  isMain?: boolean;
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

// ---------------------------------------------------------------- which wallet is showing

const KEY = 'walletpro.wallet.selected';
const listeners = new Set<() => void>();
let selected: string | null = null;
try {
  selected = localStorage.getItem(KEY);
} catch {
  /* private mode: the choice lasts until the page closes */
}

/** The wallet the card, history, Add money and Withdraw act on. null means Main. */
export function selectWallet(id: string | null) {
  selected = id;
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    /* per-device convenience only */
  }
  listeners.forEach((l) => l());
}

export function useSelectedWalletId(): string | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => selected,
    () => null,
  );
}

/** "?walletId=…" for the selected wallet, or "" for Main. */
export const walletQuery = (id: string | null | undefined) => (id ? `walletId=${encodeURIComponent(id)}` : '');
export const withWallet = (url: string, id: string | null | undefined) => {
  const q = walletQuery(id);
  return q ? `${url}${url.includes('?') ? '&' : '?'}${q}` : url;
};

// ---------------------------------------------------------------- one wallet

/** Contract: docs/api/my-wallet.md and docs/api/wallets.md (Integrations). */
async function fetchWallet(walletId: string | null): Promise<WalletData> {
  try {
    const r = await get<{ wallet: { id: string; name?: string; isMain?: boolean; number: string; maskedNumber: string; holderName: string; balance: number; held: number; available: number }; limits: WalletLimits; pending: Withdrawal[] }>(withWallet('/api/wallet', walletId));
    const w = r.wallet;
    return { id: w.id, name: w.name, isMain: w.isMain, balance: w.balance, held: w.held, available: w.available, number: w.number, masked: w.maskedNumber, holder: w.holderName, limits: r.limits ?? null, pending: r.pending ?? [] };
  } catch (e) {
    // The remembered wallet was closed (or isn't ours): fall back to Main rather than show an error.
    if (walletId && e instanceof ApiError && e.status === 404) {
      selectWallet(null);
      return fetchWallet(null);
    }
    throw e;
  }
}

/** The selected wallet (Main unless the member picked another). */
export function useWallet() {
  const id = useSelectedWalletId();
  return useQuery({ queryKey: ['wallet', id ?? 'main'], queryFn: () => fetchWallet(id) });
}

// ---------------------------------------------------------------- all wallets

export type WalletColour = 'green' | 'blue' | 'gold' | 'purple' | 'coral' | 'teal';
export const WALLET_COLOURS: { value: WalletColour; label: string; hex: string }[] = [
  { value: 'green', label: 'Green', hex: '#2E9E5B' },
  { value: 'blue', label: 'Blue', hex: '#3B5BDB' },
  { value: 'gold', label: 'Gold', hex: '#F2B134' },
  { value: 'purple', label: 'Purple', hex: '#8E5BD6' },
  { value: 'coral', label: 'Coral', hex: '#E8685A' },
  { value: 'teal', label: 'Teal', hex: '#1FA3A3' },
];
export const colourHex = (c: string | null | undefined) => WALLET_COLOURS.find((x) => x.value === c)?.hex ?? '#3B5BDB';

export type WalletItem = {
  id: string;
  name: string;
  colour: WalletColour | null;
  isMain: boolean;
  number: string;
  maskedNumber: string;
  balance: number;
  held: number;
  available: number;
  target: { amount: number; date: string | null } | null;
};
export type WalletsData = { total: number; wallets: WalletItem[]; limits: { maxExtraWallets: number } & Record<string, unknown> };

export function useWallets() {
  return useQuery({ queryKey: ['wallets'], queryFn: () => get<WalletsData>('/api/wallets') });
}

export type WalletTxn = { cursor?: string; id?: string; kind: string; description: string; external_ref?: string | null; created_at: string; amount: number; direction?: 'in' | 'out'; account_kind?: string; account_name?: string; reverses_id?: string | null; status?: 'posted' | 'pending' | 'failed_returned'; fee?: number };
