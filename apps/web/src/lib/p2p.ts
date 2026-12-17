import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';

// Peer lending (docs/api/p2p-lending.md). Every limit comes from GET /api/p2p/config, never from here.

export type P2pPerson = { id: string; name: string; shortName?: string; initials?: string; maskedPhone?: string };
export type P2pConfig = {
  enabled: boolean;
  lateFeesAllowed: boolean;
  final: boolean;
  limits: { minAmount: number; maxAmount: number; maxRatePct: number; maxTermMonths: number; maxTermWeeks: number; maxLateFeePct: number; offerExpiryHours: number; repayments: ('single' | 'instalments')[] };
};
export type ScheduleRow = { n: number; dueDate: string; amount: number };
export type P2pOffer = {
  id: string;
  ref: string;
  status: 'offered' | 'accepted' | 'declined' | 'expired' | 'withdrawn';
  role: 'lender' | 'borrower';
  lender: P2pPerson;
  borrower: P2pPerson;
  amount: number;
  terms: { ratePct: number; termCount: number; termUnit: 'weeks' | 'months'; repayment: 'single' | 'instalments'; lateFeePct: number; inWords: string };
  disclosure: { totalInterest: number; totalToRepay: number; effectiveAnnualPct: number | null; schedule: ScheduleRow[]; scheduleIfAcceptedOn: string; lateFee: string | null };
  note: string | null;
  expiresAt: string;
  declineReason: string | null;
  createdAt: string;
  loanId: string | null;
};
export type P2pLoan = {
  id: string;
  role: 'lender' | 'borrower';
  status: string;
  displayStatus: 'Active' | 'Due soon' | 'Overdue' | 'Repaid';
  counterparty: P2pPerson;
  principal: number;
  totalInterest: number;
  totalToRepay: number;
  remaining: number;
  owedNow: number;
  overdueSince: string | null;
  nextPayment: { n: number; dueDate: string; amount: number } | null;
  schedule: { n: number; dueDate: string; amount: number; lateFee: number; paid: number; owed: number; status: 'paid' | 'due_soon' | 'overdue' | 'upcoming' }[];
  payments: { id: string; amount: number; at: string }[];
  disbursedAt: string | null;
  repaidAt: string | null;
};

export const useP2pConfig = () => useQuery<P2pConfig>({ queryKey: ['p2p-config'], queryFn: () => get('/api/p2p/config'), staleTime: 60_000, retry: false });
export const useP2pEnabled = () => !!useP2pConfig().data?.enabled;
export const useP2pOffers = (role: 'lender' | 'borrower', status?: P2pOffer['status'], enabled = true) =>
  useQuery<{ offers: P2pOffer[] }>({ queryKey: ['p2p-offers', role, status ?? 'all'], queryFn: () => get(`/api/p2p/offers?role=${role}${status ? `&status=${status}` : ''}`), enabled });
export const useP2pLoans = (role: 'given' | 'taken', enabled = true) => useQuery<{ loans: P2pLoan[] }>({ queryKey: ['p2p-loans', role], queryFn: () => get(`/api/p2p/loans?role=${role}`), enabled });
