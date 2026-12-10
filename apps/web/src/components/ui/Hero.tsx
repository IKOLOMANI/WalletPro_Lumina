import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cx } from './cx';

/**
 * Indigo hero card (system.md §4 Hero card): label, one money-xl amount, one supporting line,
 * up to two buttons (accent + on-dark). One per screen.
 */
export function HeroCard({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('relative overflow-hidden rounded-xl bg-brand-800 p-5 text-white shadow-e3 lg:p-7', className)}>
      <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-brand-500/50 blur-3xl" aria-hidden />
      <div className="pointer-events-none absolute -bottom-24 -left-10 h-48 w-48 rounded-full bg-brand-400/30 blur-2xl" aria-hidden />
      <div className="relative">
        <p className="text-small text-brand-200">{label}</p>
        {children}
      </div>
    </section>
  );
}

/** Skeleton in the hero's shape, so the page doesn't move when data arrives. */
export function HeroSkeleton() {
  return (
    <div role="status" aria-label="Loading" className="rounded-xl bg-brand-800 p-5 shadow-e3 lg:p-7">
      <span className="block h-4 w-24 rounded-sm bg-white/15" />
      <span className="mt-3 block h-10 w-48 rounded-sm bg-white/20" />
      <span className="mt-3 block h-6 w-56 rounded-full bg-white/10" />
      <span className="mt-6 grid grid-cols-2 gap-3">
        <span className="h-12 rounded-md bg-white/15" />
        <span className="h-12 rounded-md bg-white/10" />
      </span>
    </div>
  );
}

/**
 * Gold "needs you" card (system.md §4): at most one per screen, above lists, links straight
 * to the item.
 */
export function NeedsYouCard({ to, icon, title, caption }: { to: string; icon: ReactNode; title: ReactNode; caption?: ReactNode }) {
  return (
    <Link to={to} className="flex min-h-[72px] items-center gap-4 rounded-lg border border-gold-300 bg-gold-50 p-4 transition hover:bg-gold-100/60">
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-gold-400 text-brand-950 [&_svg]:h-6 [&_svg]:w-6">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-body font-bold text-ink">{title}</span>
        {caption && <span className="block truncate text-small text-ink-2">{caption}</span>}
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-ink-3" aria-hidden />
    </Link>
  );
}
