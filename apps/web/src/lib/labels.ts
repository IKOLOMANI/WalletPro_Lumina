import type { Tone } from '@/components/ui/Badge';

/** Loan status as members read it (never the API enum). */
export const LOAN_STATUS: Record<string, { label: string; tone: Tone; help: string }> = {
  voting: { label: 'Members voting', tone: 'warn', help: 'Members have 72 hours to vote. It needs at least half of them to vote, and more votes for than against.' },
  vote_failed: { label: 'Vote did not pass', tone: 'bad', help: 'The members did not approve this loan.' },
  awaiting_release: { label: 'Awaiting release', tone: 'warn', help: 'Members approved. All three officials must now release the money.' },
  release_rejected: { label: 'Not released', tone: 'bad', help: 'An official rejected the release, or the money was no longer available.' },
  release_expired: { label: 'Release expired', tone: 'bad', help: 'The officials did not all approve within 72 hours.' },
  active: { label: 'Active', tone: 'brand', help: '' },
  repaid: { label: 'Repaid', tone: 'good', help: 'Fully repaid. Well done!' },
};
