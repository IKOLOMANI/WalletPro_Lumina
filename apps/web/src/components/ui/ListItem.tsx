import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cx } from './cx';

type ListItemProps = {
  title: ReactNode;
  /** Secondary line: kind, date, reference. */
  meta?: ReactNode;
  /** Icon or avatar on the left. */
  leading?: ReactNode;
  /** Amount, badge or action on the right. */
  trailing?: ReactNode;
  /** Makes the whole row a link, with a chevron. */
  to?: string;
  onClick?: () => void;
  className?: string;
};

/** One row in a list card: activity, members, requests, loans. At least 56 px tall. */
export function ListItem({ title, meta, leading, trailing, to, onClick, className }: ListItemProps) {
  const body = (
    <>
      {leading && <span className="shrink-0">{leading}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium text-ink">{title}</span>
        {meta && <span className="mt-0.5 block truncate text-xs text-sub">{meta}</span>}
      </span>
      {trailing && <span className="shrink-0 text-right">{trailing}</span>}
      {(to || onClick) && <ChevronRight className="h-4 w-4 shrink-0 text-sub" aria-hidden />}
    </>
  );
  const cls = cx('flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left', (to || onClick) && 'hover:bg-muted/60', className);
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
