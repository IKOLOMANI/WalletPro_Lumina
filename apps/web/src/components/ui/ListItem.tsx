import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cx } from './cx';

type ListItemProps = {
  title: ReactNode;
  /** Caption line: kind, date, reference. */
  meta?: ReactNode;
  /** 40 px tinted icon circle or avatar (see ListIcon). */
  leading?: ReactNode;
  /** Amount, badge or action on the right. Amounts are never truncated; the title is. */
  trailing?: ReactNode;
  /** Makes the whole row a link, with a chevron. */
  to?: string;
  onClick?: () => void;
  /** Show the chevron on tappable rows (default). Turn off where an amount needs the room. */
  chevron?: boolean;
  className?: string;
};

/** One row in a list card (system.md §4 Card / list). The whole row is the target. */
export function ListItem({ title, meta, leading, trailing, to, onClick, chevron = true, className }: ListItemProps) {
  const body = (
    <>
      {leading && <span className="shrink-0">{leading}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-semibold text-ink">{title}</span>
        {meta && <span className="mt-0.5 block truncate text-caption text-ink-3">{meta}</span>}
      </span>
      {trailing && <span className="shrink-0 text-right">{trailing}</span>}
      {(to || onClick) && chevron && <ChevronRight className="h-5 w-5 shrink-0 text-ink-3" aria-hidden />}
    </>
  );
  const cls = cx('flex min-h-[72px] w-full items-center gap-3 px-4 py-3.5 text-left', (to || onClick) && 'transition hover:bg-sunken/60', className);
  if (to)
    return (
      <Link to={to} className={cls}>
        {body}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" onClick={onClick} className={cls}>
        {body}
      </button>
    );
  return <div className={cls}>{body}</div>;
}

const iconTones = { in: 'bg-pos-50 text-pos-700', neutral: 'bg-sunken text-ink-2', pending: 'bg-gold-50 text-gold-800', group: 'bg-brand-50 text-brand-600', out: 'bg-neg-50 text-neg-700' };

/** 40 px icon circle tinted by meaning: money in, neutral, pending, group, money out. */
export function ListIcon({ tone = 'neutral', children }: { tone?: keyof typeof iconTones; children: ReactNode }) {
  return <span className={cx('grid h-10 w-10 place-items-center rounded-full [&_svg]:h-5 [&_svg]:w-5', iconTones[tone])}>{children}</span>;
}
