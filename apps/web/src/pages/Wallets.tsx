import { ArrowDownUp, ArrowLeft, ChevronRight, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { date, kes } from '@/lib/format';
import { selectWallet, useWallets, type WalletItem } from '@/lib/wallet';
import { Dot, EditWalletSheet, MoveSheet, NewWalletSheet } from '@/components/WalletManage';
import { Badge, Button, Card, EmptyState, ErrorState, Progress, Skeleton } from '@/components/ui';

// My wallets (SCRUM-102): design screens/wallets.md. Tap a wallet to open it on the Wallet tab,
// where its card, activity, Add money, Withdraw and statement all follow the choice.

const money = (c: number) => kes(c, { decimals: c % 100 !== 0 });

export default function WalletsPage() {
  const nav = useNavigate();
  const wallets = useWallets();
  const [sheet, setSheet] = useState<'new' | 'move' | null>(null);
  const [editing, setEditing] = useState<WalletItem | null>(null);
  const open = (w: WalletItem) => {
    selectWallet(w.isMain ? null : w.id);
    nav('/wallet');
  };
  return (
    <div className="mx-auto max-w-xl">
      <div className="-mx-2 flex items-center gap-1">
        <Link to="/wallet" className="grid h-12 w-12 place-items-center rounded-full hover:bg-sunken" aria-label="Back to Wallet"><ArrowLeft className="h-6 w-6" strokeWidth={1.75} /></Link>
        <div className="min-w-0">
          <h1 className="text-title">My wallets</h1>
          {wallets.data && <p className="text-small text-ink-2">Total <strong className="text-ink">{money(wallets.data.total)}</strong></p>}
        </div>
      </div>

      {wallets.isPending ? (
        <div className="mt-4 space-y-3" role="status" aria-label="Loading your wallets">{[0, 1, 2].map((i) => <Card key={i} className="p-4"><Skeleton className="h-4 w-1/3" /><Skeleton className="mt-3 h-7 w-1/2" /></Card>)}</div>
      ) : wallets.isError ? (
        <Card className="mt-4"><ErrorState title="We couldn't load your wallets" error={wallets.error} onRetry={() => wallets.refetch()} retrying={wallets.isFetching} home={false} /></Card>
      ) : (
        <>
          <ul className="mt-4 space-y-3">
            {wallets.data.wallets.map((w) => (
              <li key={w.id}>
                <Card className="p-0">
                  <button type="button" onClick={() => open(w)} className="flex w-full items-start gap-3 rounded-lg p-4 text-left hover:bg-sunken/50">
                    <span className="mt-1.5"><Dot colour={w.colour} size={14} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 font-bold"><span className="truncate">{w.isMain ? 'Main wallet' : w.name}</span>{w.isMain && <Badge>Default</Badge>}</span>
                      <span className="mt-1 block text-money-lg tabular">{money(w.balance)}</span>
                      {w.held > 0 && <span className="block text-caption text-gold-800">{money(w.held)} on hold</span>}
                      {w.target && (
                        <span className="mt-3 block">
                          <Progress value={Math.min(w.balance, w.target.amount)} max={w.target.amount} tone="good" label={`Progress to ${money(w.target.amount)}`} />
                          <span className="mt-1 block text-caption text-ink-2">{money(w.balance)} of {money(w.target.amount)}{w.target.date && ` · by ${date(w.target.date)}`}</span>
                        </span>
                      )}
                    </span>
                    <ChevronRight className="mt-1.5 h-5 w-5 shrink-0 text-ink-3" aria-hidden />
                  </button>
                  {!w.isMain && (
                    <div className="border-t border-line px-2">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(w)}><Pencil className="h-4 w-4" aria-hidden /> Edit or close<span className="sr-only"> {w.name}</span></Button>
                    </div>
                  )}
                </Card>
              </li>
            ))}
          </ul>
          {wallets.data.wallets.length === 1 && (
            <Card className="mt-3"><EmptyState icon={<Plus />} title="Keep money aside">For school fees, rent or a goal.</EmptyState></Card>
          )}
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Button variant="secondary" size="lg" onClick={() => setSheet('new')}><Plus className="h-5 w-5" aria-hidden /> New wallet</Button>
            <Button variant="secondary" size="lg" onClick={() => setSheet('move')} disabled={wallets.data.wallets.length < 2}><ArrowDownUp className="h-5 w-5" aria-hidden /> Move money</Button>
          </div>
        </>
      )}
      <NewWalletSheet open={sheet === 'new'} onClose={() => setSheet(null)} />
      <MoveSheet open={sheet === 'move'} onClose={() => setSheet(null)} />
      <EditWalletSheet open={!!editing} wallet={editing} onClose={() => setEditing(null)} />
    </div>
  );
}
