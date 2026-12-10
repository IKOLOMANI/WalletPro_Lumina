import type { ReactNode } from 'react';
import { cx } from './cx';

/** good = Active/Paid/Approved, warn = Awaiting/Expires soon, bad = Rejected/Failed/Overdue. */
export type Tone = 'neutral' | 'brand' | 'good' | 'warn' | 'bad';

export const toneClass: Record<Tone, string> = {
  neutral: 'bg-sunken text-ink-2',
  brand: 'bg-brand-50 text-brand-700',
  good: 'bg-pos-50 text-pos-700',
  warn: 'bg-gold-50 text-gold-800',
  bad: 'bg-neg-50 text-neg-700',
};

/** Status pill: always text, never colour alone. */
export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-caption font-semibold', toneClass[tone], className)}>{children}</span>;
}
