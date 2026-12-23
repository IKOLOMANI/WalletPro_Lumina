import { kes } from '@/lib/format';
import { cx } from './cx';

type MoneyProps = {
  /** Integer cents, exactly as the API returns them. Never computed in the browser. */
  cents: number | null | undefined;
  /** Show "+" for money in as well as "−" for money out. */
  sign?: boolean;
  /** Force two decimals. By default decimals show only when there are cents. */
  decimals?: boolean;
  /** "auto": money in pos-700, money out ink. "pending": ink-3. */
  tone?: 'auto' | 'inherit' | 'pending' | 'good' | 'bad';
  /** xl 40 px (one hero per screen), lg 28 px (cards), md 16 px bold (lists). */
  size?: 'md' | 'lg' | 'xl';
  className?: string;
};

const sizes = { md: 'text-body font-bold', lg: 'text-money-lg', xl: 'text-money-xl' };

/** A KES amount (system.md §4 Money amount). Never truncated: truncate the title next to it. */
export function Money({ cents, sign, decimals, tone = 'inherit', size, className }: MoneyProps) {
  const v = cents ?? 0;
  const color =
    tone === 'auto' ? (v > 0 && sign ? 'text-pos-700' : undefined) : tone === 'pending' ? 'text-ink-3' : tone === 'good' ? 'text-pos-700' : tone === 'bad' ? 'text-neg-700' : undefined;
  return <span className={cx('whitespace-nowrap font-semibold tabular', size && sizes[size], color, className)}>{kes(v, { sign, decimals: decimals || v % 100 !== 0 })}</span>;
}
