import { Bell, CheckSquare, HandCoins, Home, PiggyBank, Shield, UserRound, Users, Wallet } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { get } from '@/lib/api';
import { useHealth, useMe } from '@/lib/hooks';
import { cx } from './ui';
import DemoPanel from './DemoPanel';

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <span className="flex h-8 w-8 items-center justify-center rounded-sm bg-brand-700 text-white">
        <Wallet className="h-[18px] w-[18px]" aria-hidden />
      </span>
      {!compact && (
        <span className="whitespace-nowrap text-base font-bold tracking-tight text-brand-600 sm:text-lg">
          WalletPro <span className="font-normal max-[380px]:hidden">Lumina</span>
        </span>
      )}
    </span>
  );
}

function useApprovalCount() {
  const { data } = useQuery<{ items: unknown[] }>({ queryKey: ['approvals'], queryFn: () => get('/api/approvals'), refetchInterval: 20_000 });
  return data?.items.length ?? 0;
}

export default function AppShell({ children }: { children: ReactNode }) {
  const { data: me } = useMe();
  const { data: health } = useHealth();
  const approvals = useApprovalCount();
  const loc = useLocation();
  const isOps = me?.user.roles.some((r) => r === 'ops' || r === 'admin');
  const nav = [
    { to: '/', label: 'Home', icon: Home, end: true },
    { to: '/groups', label: 'Groups', icon: Users },
    { to: '/approvals', label: 'Approvals', icon: CheckSquare, badge: approvals },
    { to: '/savings', label: 'Savings', icon: PiggyBank },
    { to: '/loans', label: 'Loans', icon: HandCoins },
  ];
  const wide = loc.pathname.startsWith('/ops');

  return (
    <div className="min-h-screen lg:flex">
      {/* Desktop side navigation (BL-081) */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-line bg-surface px-4 py-5 lg:flex">
        <NavLink to="/" className="px-2">
          <Logo />
        </NavLink>
        <nav className="mt-8 flex flex-1 flex-col gap-1" aria-label="Main">
          {nav.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) => cx('flex items-center gap-3 rounded-md px-3 py-2.5 text-body font-medium', isActive ? 'bg-brand-50 text-brand-600' : 'text-ink-2 hover:bg-sunken hover:text-ink')}
            >
              <n.icon className="h-5 w-5" aria-hidden />
              {n.label}
              {!!n.badge && <span className="ml-auto rounded-full bg-neg-700 px-2 text-caption font-bold text-white">{n.badge}</span>}
            </NavLink>
          ))}
          {isOps && (
            <NavLink to="/ops" className={({ isActive }) => cx('mt-4 flex items-center gap-3 rounded-md px-3 py-2.5 text-body font-medium', isActive ? 'bg-brand-50 text-brand-600' : 'text-ink-2 hover:bg-sunken hover:text-ink')}>
              <Shield className="h-5 w-5" aria-hidden />
              Operations
            </NavLink>
          )}
        </nav>
        <NavLink to="/profile" className="flex items-center gap-3 rounded-md px-3 py-2.5 hover:bg-sunken">
          <UserRound className="h-5 w-5 text-ink-2" aria-hidden />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold">{me?.user.full_name}</span>
            <span className="block text-caption text-ink-2">{me?.user.phone}</span>
          </span>
        </NavLink>
      </aside>

      <div className="min-w-0 flex-1">
        {/* Mobile header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-surface/90 px-4 backdrop-blur lg:hidden">
          <NavLink to="/" aria-label="WalletPro Lumina home">
            <Logo />
          </NavLink>
          <div className="flex items-center gap-1">
            {health?.demoMode && <DemoPanel inline />}
            {isOps && (
              <NavLink to="/ops" className="rounded-sm p-2 text-ink-2 hover:bg-sunken" aria-label="Operations console">
                <Shield className="h-5 w-5" />
              </NavLink>
            )}
            <NavLink to="/notifications" className="relative rounded-sm p-2 text-ink-2 hover:bg-sunken" aria-label={`Notifications${me?.unreadNotifications ? `, ${me.unreadNotifications} unread` : ''}`}>
              <Bell className="h-5 w-5" />
              {!!me?.unreadNotifications && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-neg-700" />}
            </NavLink>
            <NavLink to="/profile" className="rounded-sm p-2 text-ink-2 hover:bg-sunken" aria-label="Profile">
              <UserRound className="h-5 w-5" />
            </NavLink>
          </div>
        </header>

        {/* Desktop top bar */}
        <div className="hidden h-14 items-center justify-end gap-2 border-b border-line bg-surface/80 px-8 lg:flex">
          <NavLink to="/notifications" className="relative flex items-center gap-2 rounded-sm px-3 py-2 text-sm font-medium text-ink-2 hover:bg-sunken">
            <Bell className="h-4 w-4" aria-hidden /> Notifications
            {!!me?.unreadNotifications && <span className="rounded-full bg-neg-700 px-1.5 text-caption font-bold text-white">{me.unreadNotifications}</span>}
          </NavLink>
        </div>

        <main className={cx('mx-auto w-full px-4 pb-28 pt-4 lg:px-8 lg:pb-12 lg:pt-6', wide ? 'max-w-6xl' : 'max-w-3xl')}>{children}</main>

        {/* Mobile bottom navigation */}
        <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur safe-bottom lg:hidden" aria-label="Main">
          <div className="mx-auto grid max-w-md grid-cols-5">
            {nav.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) => cx('relative flex flex-col items-center gap-0.5 py-2 text-caption font-medium', isActive ? 'text-brand-600' : 'text-ink-2')}
              >
                <n.icon className="h-[22px] w-[22px]" aria-hidden />
                {n.label}
                {!!n.badge && <span className="absolute right-[22%] top-1 min-w-[18px] rounded-full bg-neg-700 px-1 text-center text-xs font-bold leading-[18px] text-white">{n.badge}</span>}
              </NavLink>
            ))}
          </div>
        </nav>
      </div>
      {health?.demoMode && (
        <div className="hidden lg:block">
          <DemoPanel />
        </div>
      )}
    </div>
  );
}
