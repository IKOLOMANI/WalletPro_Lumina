import type { ReactNode } from 'react';
import { initials } from '@/lib/format';
import { cx } from './cx';

const avatarTones = ['bg-brand-100 text-brand-800', 'bg-gold-100 text-gold-800', 'bg-pos-50 text-pos-700', 'bg-neg-50 text-neg-700'];

/** Same name, same colour, on every screen. */
function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Initials avatar; colour picked from the name (system.md §4 Avatars). */
export function Avatar({ name, size = 40 }: { name?: string | null; size?: number }) {
  return (
    <div
      className={cx('flex shrink-0 items-center justify-center rounded-full font-bold', avatarTones[hash(name ?? '') % avatarTones.length])}
      style={{ width: size, height: size, fontSize: Math.max(13, size * 0.36) }}
      aria-hidden
    >
      {initials(name)}
    </div>
  );
}

/** Group avatar: rounded square, brand-600, white initials. */
export function GroupAvatar({ name, size = 48 }: { name?: string | null; size?: number }) {
  return (
    <div className="flex shrink-0 items-center justify-center rounded-md bg-brand-600 font-extrabold text-white" style={{ width: size, height: size, fontSize: size * 0.36 }} aria-hidden>
      {initials(name)}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'good' | 'warn' | 'bad' }) {
  return (
    <div>
      <p className="truncate text-caption text-ink-3">{label}</p>
      <p className={cx('mt-0.5 whitespace-nowrap text-body font-bold tabular sm:text-heading', tone === 'good' && 'text-pos-700', tone === 'warn' && 'text-gold-800', tone === 'bad' && 'text-neg-700')}>{value}</p>
      {sub && <p className="text-caption text-ink-3">{sub}</p>}
    </div>
  );
}

/** Section heading, sentence case, with an optional ghost action ("See all"). */
export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 mt-6 flex min-h-12 items-center justify-between gap-3">
      <h2 className="text-heading text-ink">{children}</h2>
      {action}
    </div>
  );
}

export function Progress({ value, max, tone = 'brand', label = 'Progress' }: { value: number; max: number; tone?: 'brand' | 'good'; label?: string }) {
  const pct = Math.max(0, Math.min(100, (value / Math.max(1, max)) * 100));
  return (
    <div className="h-2 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx('h-full rounded-full transition-all', tone === 'good' ? 'bg-pos-500' : 'bg-brand-600')} style={{ width: `${pct}%` }} />
    </div>
  );
}
