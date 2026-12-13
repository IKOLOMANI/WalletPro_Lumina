import { cx } from './cx';

/** Placeholder block in the shape of content still loading. Shimmers unless reduced motion is on. */
export function Skeleton({ className, circle }: { className?: string; circle?: boolean }) {
  return (
    <span
      className={cx(
        'block bg-sunken bg-[linear-gradient(90deg,transparent_0%,rgb(var(--n-0)/0.6)_50%,transparent_100%)] bg-[length:200%_100%] motion-safe:animate-shimmer',
        circle ? 'rounded-full' : 'rounded-sm',
        className,
      )}
      aria-hidden
    />
  );
}

/**
 * Placeholder rows with the same height as list rows (40 px icon, title, caption), so content
 * arrives without the page jumping. Announced once to screen readers as "Loading".
 */
export function SkeletonList({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={cx('divide-y divide-line', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex min-h-[72px] items-center gap-3 px-4 py-3.5">
          <Skeleton circle className="h-10 w-10 shrink-0" />
          <span className="flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </span>
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}
