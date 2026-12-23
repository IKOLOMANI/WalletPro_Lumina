import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useState } from 'react';

/** Run an async action with a busy flag and an inline error message. Returns undefined on failure. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e: any) {
      setError(e?.message ?? 'Something went wrong.');
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}
import { ApiError, get } from './api';

export type Me = {
  user: { id: string; phone: string; full_name: string | null; first_name?: string | null; surname?: string | null; email: string | null; email_verified?: boolean; passkeys?: number; national_id_last4: string | null; date_of_birth?: string | null; kyc_status: string; kyc_attempts: number; roles: string[] };
  stage: 'registration' | 'full';
  step: 'profile' | 'pin' | 'kyc' | 'done';
  unreadNotifications: number;
};

export function useMe() {
  return useQuery<Me | null>({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await get<Me>('/api/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 15_000,
    refetchInterval: 20_000,
  });
}

export function useHealth() {
  return useQuery<{ ok: boolean; demoMode: boolean }>({ queryKey: ['health'], queryFn: () => get('/api/health'), staleTime: Infinity });
}

/** Invalidate everything after a mutation; the app is small enough that this stays fast. */
export function useRefresh() {
  const qc = useQueryClient();
  return useCallback(() => qc.invalidateQueries(), [qc]);
}

type Toast = { id: number; text: string; tone: 'good' | 'bad' | 'brand' };
export const ToastContext = createContext<{ toasts: Toast[]; push: (text: string, tone?: Toast['tone']) => void }>({ toasts: [], push: () => {} });
export const useToast = () => useContext(ToastContext).push;

/** The app clock (fast-forwarded during demos) for "time left" displays. */
export function useClock() {
  const { data } = useQuery<{ now: string; offset_seconds: number } | null>({
    queryKey: ['clock'],
    queryFn: async () => {
      try {
        return await get('/api/demo/clock');
      } catch {
        return null;
      }
    },
    staleTime: 10_000,
  });
  const offset = (data?.offset_seconds ?? 0) * 1000;
  return { now: new Date(Date.now() + offset), offsetDays: Math.round((data?.offset_seconds ?? 0) / 86400) };
}
