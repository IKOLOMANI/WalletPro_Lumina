import { AlertTriangle, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { Button, ButtonLink } from './Button';
import { cx } from './cx';

/** Nothing here yet (a successful, empty response). Says why, and what to do next. */
export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      {icon && <div className="mb-1 grid h-14 w-14 place-items-center rounded-full bg-brand-50 text-brand-600 [&_svg]:h-6 [&_svg]:w-6">{icon}</div>}
      <p className="text-body font-bold text-ink">{title}</p>
      {children && <div className="max-w-sm text-small text-ink-2">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/**
 * Data could not be loaded. A failed request never shows the empty state: "Nothing waiting for
 * you" is wrong when we simply could not check. Shows Try again, Go home and a reference for support.
 */
export function ErrorState({
  title = "We couldn't load this page",
  error,
  onRetry,
  retrying,
  home = true,
}: {
  title?: string;
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  /** Show the "Go home" link (off where the error is inline in a section). */
  home?: boolean;
}) {
  const message = error instanceof Error && error.message ? error.message : typeof error === 'string' && error ? error : 'Check your connection and try again.';
  // [API] A request id from the server would make a better reference; the error code is what we have.
  const ref = error instanceof ApiError ? error.code : error instanceof TypeError ? 'NETWORK' : undefined;
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <div className="mb-1 grid h-14 w-14 place-items-center rounded-full bg-neg-50 text-neg-700">
        <AlertTriangle className="h-6 w-6" aria-hidden />
      </div>
      <p className="text-body font-bold text-ink">{title}</p>
      <p className="max-w-sm text-small text-ink-2">{message}</p>
      {(onRetry || home) && (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          {onRetry && (
            <Button onClick={onRetry} loading={retrying}>
              Try again
            </Button>
          )}
          {home && (
            <ButtonLink to="/" variant={onRetry ? 'ghost' : 'primary'}>
              Go home
            </ButtonLink>
          )}
        </div>
      )}
      {ref && <p className="text-caption text-ink-3">ref {ref}</p>}
    </div>
  );
}

/** Spinners belong inside buttons; screens use skeletons. Kept for the route-level Suspense fallback. */
export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('h-5 w-5 animate-spin text-ink-3', className)} aria-label="Loading" />;
}

export function PageLoader() {
  return (
    <div className="flex justify-center py-16">
      <Spinner className="h-6 w-6" />
    </div>
  );
}

export function Alert({ tone = 'bad', children }: { tone?: 'bad' | 'warn' | 'good' | 'brand'; children: ReactNode }) {
  const t = { bad: 'bg-neg-50 text-neg-700', warn: 'bg-gold-50 text-gold-800', good: 'bg-pos-50 text-pos-700', brand: 'bg-brand-50 text-brand-700' }[tone];
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={cx('rounded-md px-4 py-3 text-small font-medium', t)}>
      {children}
    </div>
  );
}
