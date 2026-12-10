import { lazy, type ComponentType } from 'react';

type Loader<M> = () => Promise<M>;

/** React.lazy for a named (or default) export of a page module. */
export function lazyPage<M extends Record<string, unknown>, K extends keyof M & string>(load: Loader<M>, name: K) {
  return lazy(async () => ({ default: (await load())[name] as ComponentType<any> }));
}

/** Chunks for the screens reachable from the main navigation, in demo-path order. */
const mainPages: Loader<unknown>[] = [
  () => import('../pages/Home'),
  () => import('../pages/Group'),
  () => import('../pages/Groups'),
  () => import('../pages/Approvals'),
  () => import('../pages/Money'),
  () => import('../pages/Loans'),
  () => import('../pages/Savings'),
  () => import('../pages/Account'),
];

/**
 * Warm the main screens' chunks one at a time while the browser is idle. Skipped when the user
 * has asked the browser to save data. Returns a cleanup that stops any remaining prefetches.
 */
export function prefetchMainPages(): () => void {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return () => {};
  let cancelled = false;
  const idle = (cb: () => void) =>
    typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(cb, { timeout: 3000 }) : setTimeout(cb, 1500);
  const next = (i: number) => {
    if (cancelled || i >= mainPages.length) return;
    idle(() => {
      if (cancelled) return;
      mainPages[i]!().catch(() => {}).finally(() => next(i + 1));
    });
  };
  next(0);
  return () => {
    cancelled = true;
  };
}
