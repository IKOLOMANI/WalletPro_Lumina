import type { ReactNode } from 'react';
import { initials } from '@/lib/format';
import { cx } from './cx';

export function Avatar({ name, size = 36 }: { name?: string | null; size?: number }) {
  return (
    <div className="flex shrink-0 items-center justify-center rounded-full bg-brand-soft font-semibold text-brand" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>
      {initials(name)}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'good' | 'warn' | 'bad' }) {
  return (
    <div>
      <p className="truncate text-[11px] font-medium uppercase tracking-wide text-sub sm:text-xs">{label}</p>
      <p className={cx('mt-0.5 whitespace-nowrap text-base font-semibold tabular sm:text-lg', tone === 'good' && 'text-good', tone === 'warn' && 'text-warn', tone === 'bad' && 'text-bad')}>{value}</p>
      {sub && <p className="text-xs text-sub">{sub}</p>}
    </div>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 mt-6 flex items-center justify-between">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-sub">{children}</h2>
      {action}
    </div>
  );
}

export function Progress({ value, max, tone = 'brand', label = 'Progress' }: { value: number; max: number; tone?: 'brand' | 'good'; label?: string }) {
  const pct = Math.max(0, Math.min(100, (value / Math.max(1, max)) * 100));
  return (
    <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx('h-full rounded-full transition-all', tone === 'good' ? 'bg-good' : 'bg-brand')} style={{ width: `${pct}%` }} />
    </div>
  );
}
