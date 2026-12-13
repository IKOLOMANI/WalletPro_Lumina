import { ArrowUpRight, Eye, EyeOff, Plus, Sun } from 'lucide-react';
import { useState } from 'react';
import { useMe } from '@/lib/hooks';
import { maskedWalletNumber, useWallet, type Wallet } from '@/lib/wallet';
import { Button, Card, ErrorState, Money, cx } from '@/components/ui';

const HIDE = 'walletpro.wallet.hidden';

function readHidden() {
  try {
    return localStorage.getItem(HIDE) === '1';
  } catch {
    return false;
  }
}

/**
 * My wallet as a debit card (SCRUM-104 AC2): Lumina indigo with gold, card proportions, the
 * WalletPro Lumina mark, the holder's name, the masked wallet number and the balance with a
 * show/hide eye. No card-network or bank branding. `label` leaves room for a wallet switcher
 * (SCRUM-102).
 */
export function WalletCard({ wallet, holder, label = 'My wallet', className }: { wallet: Wallet; holder: string | null | undefined; label?: string; className?: string }) {
  const [hidden, setHidden] = useState(readHidden);
  const toggle = () => {
    setHidden((h) => {
      try {
        localStorage.setItem(HIDE, h ? '0' : '1');
      } catch {
        /* per-device convenience only */
      }
      return !h;
    });
  };
  const number = maskedWalletNumber(wallet.number);
  const name = wallet.holder ?? holder ?? '';
  return (
    <section aria-label={label} className={cx('relative isolate aspect-[1.586/1] w-full max-w-[460px] overflow-hidden rounded-xl bg-brand-800 p-5 text-white shadow-e3 sm:p-6', className)}>
      {/* Lumina light: an indigo glow and a gold arc, purely decorative */}
      <div className="pointer-events-none absolute -right-20 -top-24 -z-10 h-64 w-64 rounded-full bg-brand-500/60 blur-3xl" aria-hidden />
      <div className="pointer-events-none absolute -bottom-28 -left-16 -z-10 h-56 w-56 rounded-full bg-brand-400/30 blur-2xl" aria-hidden />
      <div className="pointer-events-none absolute -right-10 bottom-[-55%] -z-10 aspect-square w-[85%] rounded-full border-[18px] border-gold-400/15" aria-hidden />

      <div className="flex h-full flex-col">
        <div className="flex items-start justify-between gap-3">
          <span className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-md bg-gold-400 text-brand-950"><Sun className="h-4 w-4" strokeWidth={2} aria-hidden /></span>
            <span className="text-small font-extrabold tracking-tight">WalletPro <span className="font-medium text-brand-200">Lumina</span></span>
          </span>
          <span className="text-small font-semibold text-brand-100">{label}</span>
        </div>

        <div className="mt-auto">
          <div className="flex items-center gap-2">
            <p className="text-caption text-brand-200">Balance</p>
            <button
              type="button"
              onClick={toggle}
              className="-m-2 grid h-11 w-11 place-items-center rounded-full text-brand-100 hover:bg-white/10 hover:text-white"
              aria-label={hidden ? 'Show balance' : 'Hide balance'}
              aria-pressed={hidden}
            >
              {hidden ? <EyeOff className="h-5 w-5" aria-hidden /> : <Eye className="h-5 w-5" aria-hidden />}
            </button>
          </div>
          {hidden ? (
            <p className="text-money-lg font-semibold tracking-widest sm:text-money-xl" aria-label="Balance hidden">KES ••••••</p>
          ) : (
            <Money cents={wallet.balance} size="xl" className="block max-[380px]:text-money-lg" />
          )}
          {!hidden && wallet.held > 0 && <p className="mt-0.5 text-caption text-gold-300"><Money cents={wallet.held} /> on hold for a withdrawal</p>}
        </div>

        <div className="mt-4 flex items-end justify-between gap-3 text-small">
          <span className="min-w-0 truncate font-semibold uppercase tracking-wide text-brand-50">{name}</span>
          {number && <span className="shrink-0 font-semibold tabular tracking-widest text-brand-100" aria-label={`Wallet number ending ${number.slice(-4)}`}>{number}</span>}
        </div>
      </div>
    </section>
  );
}

/** Skeleton in the card's shape. */
export function WalletCardSkeleton({ className }: { className?: string }) {
  return (
    <div role="status" aria-label="Loading your wallet" className={cx('flex aspect-[1.586/1] w-full max-w-[460px] flex-col rounded-xl bg-brand-800 p-5 shadow-e3 sm:p-6', className)}>
      <span className="flex items-center gap-2"><span className="h-8 w-8 rounded-md bg-white/20" /><span className="h-4 w-28 rounded-sm bg-white/15" /></span>
      <span className="mt-auto block h-3 w-16 rounded-sm bg-white/15" />
      <span className="mt-2 block h-9 w-44 rounded-sm bg-white/20" />
      <span className="mt-4 flex justify-between"><span className="h-4 w-32 rounded-sm bg-white/15" /><span className="h-4 w-20 rounded-sm bg-white/15" /></span>
    </div>
  );
}

/** The card with its two actions under it. Shared by Home and the Wallet tab. */
export function WalletHero({ onAdd, onWithdraw }: { onAdd: () => void; onWithdraw: () => void }) {
  const { data: me } = useMe();
  const wallet = useWallet();
  if (wallet.isPending) return <WalletCardSkeleton />;
  if (wallet.isError)
    return <Card className="max-w-[460px]"><ErrorState title="We couldn't load your wallet" error={wallet.error} onRetry={() => wallet.refetch()} retrying={wallet.isFetching} home={false} /></Card>;
  return (
    <div className="max-w-[460px]">
      <WalletCard wallet={wallet.data} holder={me?.user.full_name} />
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Button variant="accent" size="lg" onClick={onAdd}><Plus className="h-5 w-5" aria-hidden /> Add money</Button>
        <Button variant="secondary" size="lg" onClick={onWithdraw} disabled={wallet.data.available <= 0}><ArrowUpRight className="h-5 w-5" aria-hidden /> Withdraw</Button>
      </div>
    </div>
  );
}

