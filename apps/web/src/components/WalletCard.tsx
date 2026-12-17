import { ArrowUpRight, ChevronDown, Eye, EyeOff, Plus, Send, Sun } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import { kes } from '@/lib/format';
import { useMe } from '@/lib/hooks';
import { useWallet, useWallets, type Wallet } from '@/lib/wallet';
import { Button, cx } from '@/components/ui';
import { Dot, NewWalletSheet, SwitcherSheet } from '@/components/WalletManage';
import { SendSheet } from '@/components/SendSheet';

// Wallet card (SCRUM-104): design system.md → "Wallet card", mock-up mockups/wallet-home.html.
// A wallet card, not a payment card: no network or bank marks, no 16-digit number, expiry or CVV.

const HIDE = 'walletpro.wallet.hidden';
function readHidden() {
  try {
    return localStorage.getItem(HIDE) === '1';
  } catch {
    return false;
  }
}

/** Card surface: ID-1 ratio, indigo gradient, white glow top-left, gold Lumina rings bottom-right. */
function Surface({ children, label, className, busy }: { children: React.ReactNode; label: string; className?: string; busy?: boolean }) {
  return (
    <section
      aria-label={label}
      aria-busy={busy || undefined}
      className={cx('relative isolate aspect-[1.586/1] w-full overflow-hidden rounded-[20px] bg-gradient-to-br from-brand-700 via-brand-800 to-brand-950 text-white shadow-e3 lg:max-w-[440px]', className)}
    >
      <svg className="pointer-events-none absolute -bottom-24 -right-20 h-72 w-72 text-gold-400/20" viewBox="0 0 200 200" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden>
        <circle cx="100" cy="100" r="30" />
        <circle cx="100" cy="100" r="50" />
        <circle cx="100" cy="100" r="70" />
        <circle cx="100" cy="100" r="90" />
      </svg>
      <div className="pointer-events-none absolute -left-16 -top-20 h-56 w-56 rounded-full bg-white/10 blur-2xl" aria-hidden />
      <div className="relative flex h-full flex-col justify-between p-5">{children}</div>
    </section>
  );
}

function Mark({ label, colour, onSwitch }: { label: string; colour?: string | null; onSwitch?: () => void }) {
  return (
    <div className="flex items-center justify-between">
      <span className="flex shrink-0 items-center gap-2 whitespace-nowrap">
        <span className="grid h-7 w-7 place-items-center rounded-[8px] bg-gold-400 text-brand-950"><Sun className="h-4 w-4" strokeWidth={2} aria-hidden /></span>
        <span className="text-[15px] font-extrabold tracking-tight">WalletPro <span className="font-medium">Lumina</span></span>
      </span>
      {onSwitch ? (
        // The wallet switcher: "My wallet ▾", a 44 px target (SCRUM-102).
        <button type="button" onClick={onSwitch} aria-haspopup="dialog" aria-label={`${label}, switch wallet`} className="-my-2 -mr-2 flex min-h-11 min-w-0 items-center gap-1.5 rounded-full px-2 text-caption font-semibold text-brand-100 hover:bg-white/10">
          <span className="flex min-w-0 items-center gap-1.5 rounded-full bg-white/10 px-3 py-1">{colour && <Dot colour={colour} size={8} />}<span className="truncate">{label}</span><ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden /></span>
        </button>
      ) : (
        <span className="rounded-full bg-white/10 px-3 py-1 text-caption font-semibold text-brand-100">{label}</span>
      )}
    </div>
  );
}

/** A generic chip mark (decorative), not any network's. */
function Chip() {
  return (
    <span className="block h-[30px] w-10 rounded-[7px] bg-gradient-to-br from-gold-300 to-gold-500 shadow-inner" aria-hidden>
      <svg viewBox="0 0 40 30" className="h-full w-full text-brand-950/30" fill="none" stroke="currentColor" strokeWidth="1.2">
        <path d="M0 10h13M0 20h13M27 10h13M27 20h13M13 0v30M27 0v30M13 15h14" />
      </svg>
    </span>
  );
}

export function WalletCard({ wallet, holder, label = 'My wallet', colour, onSwitch, className }: { wallet: Wallet; holder: string | null | undefined; label?: string; colour?: string | null; onSwitch?: () => void; className?: string }) {
  const [hidden, setHidden] = useState(readHidden);
  const toggle = () =>
    setHidden((h) => {
      try {
        localStorage.setItem(HIDE, h ? '0' : '1');
      } catch {
        /* per-device convenience only */
      }
      return !h;
    });
  // While a withdrawal is held the big number is what you can use now (SCRUM-104 AT5); the hold is named below it.
  const shown = wallet.held > 0 ? wallet.available : wallet.balance;
  const name = (wallet.holder ?? holder ?? '').toUpperCase();
  return (
    <Surface label={label} className={className}>
      <Mark label={label} colour={colour} onSwitch={onSwitch} />
      <Chip />
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-caption text-brand-200">{wallet.held > 0 ? 'Available' : 'Balance'}</p>
          {hidden ? (
            <p className="text-[30px] font-extrabold leading-tight tracking-tight" aria-label="Balance hidden">KES ••••••</p>
          ) : (
            <p className="truncate text-[30px] font-extrabold leading-tight tracking-tight tabular">{kes(shown, { decimals: shown % 100 !== 0 })}</p>
          )}
          {!hidden && wallet.held > 0 && <p className="text-caption text-gold-300">{kes(wallet.held, { decimals: wallet.held % 100 !== 0 })} on hold</p>}
        </div>
        <button type="button" onClick={toggle} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10 hover:bg-white/20" aria-label={hidden ? 'Show balance' : 'Hide balance'} aria-pressed={hidden}>
          {hidden ? <Eye className="h-5 w-5" aria-hidden /> : <EyeOff className="h-5 w-5" aria-hidden />}
        </button>
      </div>
      <div className="flex items-center justify-between gap-3 text-[13px] font-semibold tracking-[0.12em] text-brand-100">
        <span className="min-w-0 truncate">{name}</span>
        {wallet.masked && <span className="shrink-0 tabular" aria-label={`Wallet number ending ${wallet.masked.slice(-4)}`}>{wallet.masked}</span>}
      </div>
    </Surface>
  );
}

/** Loading: the same shape, two shimmer bars where the balance and name sit. */
export function WalletCardSkeleton({ label = 'My wallet' }: { label?: string }) {
  return (
    <Surface label={label} busy>
      <Mark label={label} />
      <span className="sr-only">Loading your wallet</span>
      <span className="block h-[30px] w-10 rounded-[7px] bg-white/10" aria-hidden />
      <span className="block h-9 w-44 rounded-sm bg-white/10 motion-safe:animate-pulse" aria-hidden />
      <span className="block h-4 w-40 rounded-sm bg-white/10 motion-safe:animate-pulse" aria-hidden />
    </Surface>
  );
}

/** Error: same shape, never KES 0. */
function WalletCardError({ error, onRetry, retrying }: { error: unknown; onRetry: () => void; retrying: boolean }) {
  const reason = error instanceof ApiError || error instanceof Error ? error.message : 'Check your connection and try again.';
  return (
    <Surface label="My wallet">
      <Mark label="My wallet" />
      <div role="alert">
        <p className="text-body font-bold">We couldn't load your wallet</p>
        <p className="mt-0.5 line-clamp-2 text-small text-brand-200">{reason}</p>
      </div>
      <div>
        <button type="button" onClick={onRetry} disabled={retrying} className="h-11 rounded-md bg-white px-5 text-small font-bold text-brand-800 hover:bg-brand-50 disabled:opacity-70">
          {retrying ? 'Trying…' : 'Try again'}
        </button>
      </div>
    </Surface>
  );
}

/** The card with Add money and Withdraw under it (not on it). Shared by Home and the Wallet tab. */
export function WalletHero({ onAdd, onWithdraw, showSend = true }: { onAdd: () => void; onWithdraw: () => void; showSend?: boolean }) {
  const { data: me } = useMe();
  const wallet = useWallet();
  const all = useWallets();
  const [sheet, setSheet] = useState<'switch' | 'new' | 'send' | null>(null);
  const verified = me?.user.kyc_status === 'verified';
  const ready = wallet.isSuccess && verified;
  const item = all.data?.wallets.find((w) => w.id === wallet.data?.id);
  const label = wallet.data ? (wallet.data.isMain === false ? wallet.data.name ?? 'My wallet' : 'My wallet') : 'My wallet';
  return (
    <div className="w-full lg:max-w-[440px]">
      {wallet.isPending ? (
        <WalletCardSkeleton />
      ) : wallet.isError ? (
        <WalletCardError error={wallet.error} onRetry={() => wallet.refetch()} retrying={wallet.isFetching} />
      ) : (
        <WalletCard wallet={wallet.data} holder={me?.user.full_name} label={label} colour={item?.colour ?? null} onSwitch={() => setSheet('switch')} />
      )}
      <div className={cx('mt-3 grid gap-2', showSend ? 'grid-cols-3' : 'grid-cols-2')}>
        <Button size="md" onClick={onAdd} disabled={!ready} className="!px-2"><Plus className="h-5 w-5 shrink-0" aria-hidden /> Add money</Button>
        {showSend && <Button size="md" variant="secondary" onClick={() => setSheet('send')} disabled={!ready || (wallet.data?.available ?? 0) <= 0} className="!px-2"><Send className="h-5 w-5 shrink-0" aria-hidden /> Send</Button>}
        <Button size="md" variant="secondary" onClick={onWithdraw} disabled={!ready || (wallet.data?.available ?? 0) <= 0} className="!px-2"><ArrowUpRight className="h-5 w-5 shrink-0" aria-hidden /> Withdraw</Button>
      </div>
      <SendSheet open={sheet === 'send'} onClose={() => setSheet(null)} />
      <SwitcherSheet open={sheet === 'switch'} onClose={() => setSheet(null)} onNew={() => setSheet('new')} />
      <NewWalletSheet open={sheet === 'new'} onClose={() => setSheet(null)} />
      {verified && wallet.isSuccess && wallet.data.available <= 0 && <p className="mt-2 text-small text-ink-2">Add money first to withdraw.</p>}
      {me && !verified && (
        <p className="mt-2 text-small text-ink-2">
          {me.user.kyc_status === 'in_review' ? (
            "We're checking your ID. You can add or withdraw money once it's done."
          ) : (
            <><Link to="/verify" className="font-semibold text-brand-700 underline underline-offset-2">Finish verifying your identity</Link> to add or withdraw money.</>
          )}
        </p>
      )}
    </div>
  );
}
