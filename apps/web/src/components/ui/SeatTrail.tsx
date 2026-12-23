import { Check, X } from 'lucide-react';
import { dateTime, initials, SEAT_LABEL } from '@/lib/format';
import { cx } from './cx';

export type SeatApproval = { seat: string; official: string | null; official_id: string | null; decision: 'approve' | 'reject' | null; reason: string | null; at: string | null };

/**
 * Vertical approval trail (system.md §4 Approval seat trail): one row per official with a
 * 40 px status circle, full name (never truncated) and "Role · status".
 */
export function SeatTrail({ approvals, meId, waitingOn = true }: { approvals: SeatApproval[]; meId?: string; waitingOn?: boolean }) {
  return (
    <ol className="space-y-0">
      {approvals.map((a, i) => {
        const me = !!meId && a.official_id === meId;
        const yourTurn = me && !a.decision && waitingOn;
        const state = a.decision === 'approve' ? 'approved' : a.decision === 'reject' ? 'rejected' : 'waiting';
        return (
          <li key={a.seat} className="relative flex gap-3 pb-4 last:pb-0">
            {i < approvals.length - 1 && <span className="absolute left-5 top-10 h-[calc(100%-2.5rem)] w-0.5 bg-line" aria-hidden />}
            <span
              className={cx(
                'relative grid h-10 w-10 shrink-0 place-items-center rounded-full text-small font-bold',
                state === 'approved' && 'bg-pos-500 text-white',
                state === 'rejected' && 'bg-neg-50 text-neg-700',
                state === 'waiting' && (yourTurn ? 'bg-gold-50 text-gold-800 ring-2 ring-gold-400' : 'bg-sunken text-ink-2'),
              )}
              role="img"
              aria-label={state === 'approved' ? 'Approved' : state === 'rejected' ? 'Rejected' : 'Waiting'}
            >
              {state === 'approved' ? <Check className="h-5 w-5" strokeWidth={2.5} aria-hidden /> : state === 'rejected' ? <X className="h-5 w-5" strokeWidth={2.5} aria-hidden /> : initials(a.official ?? '?')}
            </span>
            <div className="min-w-0 pt-0.5">
              <p className="text-body font-semibold text-ink">
                {a.official ?? 'Vacant seat'}
                {me && <span className="font-normal text-ink-3"> (you)</span>}
              </p>
              <p className={cx('text-caption', yourTurn ? 'font-semibold text-gold-800' : state === 'rejected' ? 'text-neg-700' : 'text-ink-3')}>
                {SEAT_LABEL[a.seat]} ·{' '}
                {state === 'approved' ? `approved ${a.at ? dateTime(a.at) : ''}` : state === 'rejected' ? `rejected${a.reason ? `: “${a.reason}”` : ''}` : yourTurn ? 'your turn' : 'not yet'}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Compact trail for list cards: three dots and "1 of 3 approved". */
export function SeatDots({ approvals }: { approvals: SeatApproval[] }) {
  const n = approvals.filter((a) => a.decision === 'approve').length;
  return (
    <span className="flex items-center gap-2 text-caption text-ink-3">
      <span className="flex gap-1">
        {approvals.map((a) => (
          <span
            key={a.seat}
            className={cx('h-2.5 w-2.5 rounded-full', a.decision === 'approve' ? 'bg-pos-500' : a.decision === 'reject' ? 'bg-neg-500' : 'bg-line')}
            role="img"
            aria-label={a.decision === 'approve' ? 'Approved' : a.decision === 'reject' ? 'Rejected' : 'Waiting'}
          />
        ))}
      </span>
      {n} of 3 approved
    </span>
  );
}
