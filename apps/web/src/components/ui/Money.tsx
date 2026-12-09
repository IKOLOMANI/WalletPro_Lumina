import { kes } from '@/lib/format';
import { cx } from './cx';

type MoneyProps = {
  /** Integer cents, exactly as the API returns them. Never computed in the browser. */
  cents: number | null | undefined;
  /** Show "+" for credits as well as "−" for debits. */
  sign?: boolean;
  decimals?: boolean;
  /** "auto" colours credits green and debits as normal text. */
  tone?: 'auto' | 'inherit' | 'good' | 'bad' | 'sub';
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'display';
  className?: string;
};

const sizes = { sm: 'text-sm', md: 'text-base', lg: 'text-lg', xl: 'text-2xl', display: 'text-3xl' };

/** A KES amount, formatted with kes(), in tabular figures so columns line up. */
export function Money({ cents, sign, decimals, tone = 'inherit', size, className }: MoneyProps) {
  const v = cents ?? 0;
  const color =
    tone === 'auto' ? (v > 0 && sign ? 'text-good' : undefined) : tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : tone === 'sub' ? 'text-sub' : undefined;
  return <span className={cx('whitespace-nowrap font-semibold tabular', size && sizes[size], color, className)}>{kes(v, { sign, decimals })}</span>;
}
