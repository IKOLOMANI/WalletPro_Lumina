import { Bell, CheckCircle2, Home, Shield, Sun, Users, Wallet as WalletIcon } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { get } from '@/lib/api';
import { phone } from '@/lib/format';
import { useHealth, useMe } from '@/lib/hooks';
import { Avatar, cx } from './ui';
import DemoPanel from './DemoPanel';

/** Gold logo tile with the sun mark (placeholder until a real logo is drawn, system.md §4 Icons). */
export function Logo({ onDark, compact, narrow }: { onDark?: boolean; compact?: boolean; narrow?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="grid h-10 w-10 place-items-center rounded-md bg-gold-400 text-brand-950">
        <Sun className="h-5 w-5" strokeWidth={2} aria-hidden />
      </span>
      {!compact && (
        <span className={cx('whitespace-nowrap text-heading font-extrabold tracking-tight', onDark ? 'text-white' : 'text-ink', narrow && 'max-[400px]:sr-only')}>
          WalletPro <span className={cx('font-medium', onDark ? 'text-brand-200' : 'text-ink-2', narrow && 'max-sm:hidden')}>Lumina</span>
        </span>
      )}
    </span>
  );
}

function useApprovalCount() {
  const { data } = useQuery<{ items: unknown[] }>({ queryKey: ['approvals'], queryFn: () => get('/api/approvals'), refetchInterval: 20_000 });
  return data?.items.length ?? 0;
}

/** Gold count pill (system.md §4 Navigation). */
function CountBadge({ n, className }: { n: number; className?: string }) {
  return <span className={cx('min-w-[20px] rounded-full bg-gold-400 px-1.5 text-center text-xs font-bold leading-5 text-brand-950', className)}>{n}</span>;
}

const NAV = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/groups', label: 'Groups', icon: Users },
  { to: '/approvals', label: 'Approvals', icon: CheckCircle2, badge: true },
  { to: '/wallet', label: 'Wallet', icon: WalletIcon },
] as const;

/** Wallet covers My wallet and Loans, and their detail pages. */
function isActive(to: string, pathname: string) {
  if (to === '/wallet') return /^\/(wallets?|money|savings|loans)(\/|$)/.test(pathname);
  if (to === '/') return pathname === '/';
  return pathname === to || pathname.startsWith(`${to}/`);
}

const iconButton = 'relative grid h-12 w-12 place-items-center rounded-full text-ink-2 hover:bg-sunken';

export default function AppShell({ children }: { children: ReactNode }) {
  const { data: me } = useMe();
  const { data: health } = useHealth();
  const approvals = useApprovalCount();
  const { pathname } = useLocation();
  const isOps = me?.user.roles.some((r) => r === 'ops' || r === 'admin');
  // Screens rebuilt to their spec bring their own header and use the two-column 1152 px layout.
  const ownHeader = pathname === '/' || (/^\/groups\/[^/]+$/.test(pathname) && pathname !== '/groups/new');
  const wide = ownHeader || pathname.startsWith('/ops') || pathname === '/approvals' || pathname === '/wallet' || pathname.startsWith('/requests/');
  const unread = me?.unreadNotifications ?? 0;

  return (
    <div className="min-h-screen lg:flex">
      {/* Desktop: indigo sidebar, 288 px */}
      <aside className="sticky top-0 hidden h-screen w-72 shrink-0 flex-col bg-brand-900 px-4 py-6 lg:flex">
        <NavLink to="/" className="rounded-md px-2" aria-label="WalletPro Lumina home">
          <Logo onDark />
        </NavLink>
        <nav className="mt-8 flex flex-1 flex-col gap-1" aria-label="Main">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              className={() =>
                cx('flex h-12 items-center gap-3 rounded-md px-3 text-body font-semibold transition', isActive(n.to, pathname) ? 'bg-white/10 text-white' : 'text-brand-200 hover:bg-white/5 hover:text-white')
              }
              aria-current={isActive(n.to, pathname) ? 'page' : undefined}
            >
              <n.icon className="h-5 w-5" strokeWidth={1.75} aria-hidden />
              {n.label}
              {'badge' in n && approvals > 0 && <CountBadge n={approvals} className="ml-auto" />}
            </NavLink>
          ))}
          {isOps && (
            <>
              <div className="my-3 border-t border-white/10" role="separator" />
              <NavLink
                to="/ops"
                className={({ isActive: a }) => cx('flex h-12 items-center gap-3 rounded-md px-3 text-body font-semibold transition', a ? 'bg-white/10 text-white' : 'text-brand-200 hover:bg-white/5 hover:text-white')}
              >
                <Shield className="h-5 w-5" strokeWidth={1.75} aria-hidden />
                Operations
              </NavLink>
            </>
          )}
        </nav>
        {health?.demoMode && <DemoPanel trigger="sidebar" />}
        <NavLink to="/profile" className="mt-2 flex items-center gap-3 rounded-lg bg-white/5 p-3 hover:bg-white/10">
          <Avatar name={me?.user.full_name} size={44} />
          <span className="min-w-0">
            <span className="block truncate text-body font-semibold text-white">{me?.user.full_name}</span>
            <span className="block text-caption text-brand-200">{phone(me?.user.phone)}</span>
          </span>
        </NavLink>
      </aside>

      <div className="min-w-0 flex-1">
        {/* Mobile top bar. Screens rebuilt to their spec bring their own header (greeting, or back + title). */}
        <header className={cx('sticky top-0 z-30 h-16 items-center justify-between bg-canvas/90 px-4 backdrop-blur lg:hidden', ownHeader ? 'hidden' : 'flex')}>
          <NavLink to="/" aria-label="WalletPro Lumina home" className="rounded-md">
            {/* Wordmark hidden on narrow phones so the header actions keep their 48 px targets. */}
            <Logo narrow />
          </NavLink>
          <div className="flex items-center gap-1">
            {health?.demoMode && <DemoPanel trigger="header" />}
            {isOps && (
              <NavLink to="/ops" className={iconButton} aria-label="Operations console">
                <Shield className="h-6 w-6" strokeWidth={1.75} />
              </NavLink>
            )}
            <NavLink to="/notifications" className={iconButton} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
              <Bell className="h-6 w-6" strokeWidth={1.75} />
              {!!unread && <span className="absolute right-3 top-3 h-2.5 w-2.5 rounded-full bg-neg-500 ring-2 ring-canvas" />}
            </NavLink>
            <NavLink to="/profile" className="grid h-12 w-12 place-items-center rounded-full">
              <Avatar name={me?.user.full_name} size={40} />
              <span className="sr-only">Profile</span>
            </NavLink>
          </div>
        </header>

        {/* Desktop: bell top-right of the content */}
        <div className={cx('hidden h-20 items-center justify-end px-10', !ownHeader && 'lg:flex')}>
          <NavLink to="/notifications" className="relative grid h-12 w-12 place-items-center rounded-full bg-surface text-ink-2 shadow-e1 hover:text-ink" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
            <Bell className="h-6 w-6" strokeWidth={1.75} />
            {!!unread && <span className="absolute right-3 top-3 h-2.5 w-2.5 rounded-full bg-neg-500 ring-2 ring-surface" />}
          </NavLink>
        </div>

        <main className={cx('mx-auto w-full px-4 pb-28 pt-2 lg:px-10 lg:pb-12 lg:pt-0', wide ? 'max-w-[1152px]' : 'max-w-3xl')}>{children}</main>

        {/* Mobile bottom navigation: 4 items, 64 px + safe area */}
        <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur safe-bottom lg:hidden" aria-label="Main">
          <div className="mx-auto grid h-16 max-w-md grid-cols-4">
            {NAV.map((n) => {
              const active = isActive(n.to, pathname);
              return (
                <NavLink key={n.to} to={n.to} aria-current={active ? 'page' : undefined} className="flex flex-col items-center justify-center gap-0.5">
                  <span className={cx('relative grid h-8 w-14 place-items-center rounded-full transition', active ? 'bg-brand-100 text-brand-700' : 'text-ink-3')}>
                    <n.icon className="h-6 w-6" strokeWidth={1.75} aria-hidden />
                    {'badge' in n && approvals > 0 && <CountBadge n={approvals} className="absolute -right-1 -top-1.5" />}
                  </span>
                  <span className={cx('text-caption', active ? 'font-bold text-brand-700' : 'text-ink-3')}>{n.label}</span>
                </NavLink>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
