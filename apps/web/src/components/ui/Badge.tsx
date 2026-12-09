import type { ReactNode } from 'react';
import { cx } from './cx';

export type Tone = 'neutral' | 'brand' | 'good' | 'warn' | 'bad';

export const toneClass: Record<Tone, string> = {
  neutral: 'bg-muted text-sub',
  brand: 'bg-brand-soft text-brand',
  good: 'bg-good-soft text-good',
  warn: 'bg-warn-soft text-warn',
  bad: 'bg-bad-soft text-bad',
};

export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold', toneClass[tone], className)}>{children}</span>;
}
