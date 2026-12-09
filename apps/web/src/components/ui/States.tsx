import { AlertTriangle, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './Button';
import { cx } from './cx';

/** Shown when a list or screen has nothing in it yet. Says why, and what to do next. */
export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      {icon && <div className="mb-1 rounded-2xl bg-muted p-3 text-sub">{icon}</div>}
      <p className="font-semibold">{title}</p>
      {children && <div className="text-sm text-sub">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/**
 * Shown when data could not be loaded. Never fall back to an empty state on error:
 * "Nothing waiting for you" is wrong when we simply could not check.
 */
export function ErrorState({ title = "We couldn't load this", error, onRetry, retrying }: { title?: string; error?: unknown; onRetry?: () => void; retrying?: boolean }) {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Check your connection and try again.';
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <div className="mb-1 rounded-2xl bg-bad-soft p-3 text-bad">
        <AlertTriangle className="h-6 w-6" aria-hidden />
      </div>
      <p className="font-semibold">{title}</p>
      <p className="text-sm text-sub">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" className="mt-2" onClick={onRetry} loading={retrying}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('h-5 w-5 animate-spin text-sub', className)} aria-label="Loading" />;
}

export function PageLoader() {
  return (
    <div className="flex justify-center py-16">
      <Spinner className="h-6 w-6" />
    </div>
  );
}

export function Alert({ tone = 'bad', children }: { tone?: 'bad' | 'warn' | 'good' | 'brand'; children: ReactNode }) {
  const t = { bad: 'bg-bad-soft text-bad', warn: 'bg-warn-soft text-warn', good: 'bg-good-soft text-good', brand: 'bg-brand-soft text-brand' }[tone];
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={cx('rounded-control px-3.5 py-3 text-sm font-medium', t)}>
      {children}
    </div>
  );
}
