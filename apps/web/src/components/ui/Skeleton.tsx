import { cx } from './cx';

/** A grey placeholder block in the shape of content that is still loading. */
export function Skeleton({ className, circle }: { className?: string; circle?: boolean }) {
  return <span className={cx('block bg-muted motion-safe:animate-pulse', circle ? 'rounded-full' : 'rounded-md', className)} aria-hidden />;
}

/**
 * Placeholder rows matching ListItem's height, so content arrives without the page jumping.
 * Announced once to screen readers as "Loading".
 */
export function SkeletonList({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={cx('divide-y divide-line', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex min-h-14 items-center gap-3 px-4 py-3">
          <Skeleton circle className="h-9 w-9" />
          <span className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </span>
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}
