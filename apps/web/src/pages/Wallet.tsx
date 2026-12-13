import { useQuery } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, ReceiptText } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { get } from '@/lib/api';
import { dayLabel, KIND_LABEL, time } from '@/lib/format';
import { useClock } from '@/lib/hooks';
import { type WalletTxn } from '@/lib/wallet';
import { WalletHero } from '@/components/WalletCard';
import { AddMoneySheet, WithdrawSheet } from '@/components/WalletSheets';
import { Card, EmptyState, ErrorState, ListIcon, ListItem, Money, SkeletonList, Tabs, cx } from '@/components/ui';
import { LoansPage } from './Loans';

type Tab = 'wallet' | 'loans';

/** Wallet tab (SCRUM-104 AC3): the card, Add money, Withdraw and the history. Loans stay one tab away. */
export default function WalletPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'loans' ? 'loans' : 'wallet';
  return (
    <div>
      <h1 className="text-title">Wallet</h1>
      <div className="mt-3">
        <Tabs
          label="Wallet"
          value={tab}
          onChange={(t) => setParams(t === 'wallet' ? {} : { tab: t }, { replace: true })}
          items={[
            { value: 'wallet', label: 'My wallet' },
            { value: 'loans', label: 'Loans' },
          ]}
        />
      </div>
      <div className="mt-4" role="tabpanel" aria-label={tab === 'loans' ? 'Loans' : 'My wallet'}>
        {tab === 'loans' ? <LoansPage embedded /> : <MyWallet />}
      </div>
    </div>
  );
}

function monthKey(iso: string) {
  return new Date(iso).toLocaleDateString('en-CA', { year: 'numeric', month: '2-digit', timeZone: 'Africa/Nairobi' }).slice(0, 7);
}
function monthName(key: string) {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function MyWallet() {
  const [sheet, setSheet] = useState<'add' | 'withdraw' | null>(null);
  return (
    <div className="space-y-6 lg:grid lg:grid-cols-[minmax(0,460px)_1fr] lg:items-start lg:gap-10 lg:space-y-0">
      <WalletHero onAdd={() => setSheet('add')} onWithdraw={() => setSheet('withdraw')} />
      <History />
      <AddMoneySheet open={sheet === 'add'} onClose={() => setSheet(null)} />
      <WithdrawSheet open={sheet === 'withdraw'} onClose={() => setSheet(null)} />
    </div>
  );
}

type Dir = 'all' | 'in' | 'out';

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cx('h-10 rounded-full px-4 text-small font-semibold', on ? 'bg-brand-700 text-white' : 'bg-surface text-ink-2 shadow-e1 hover:text-ink')}>
      {children}
    </button>
  );
}

/** Wallet history: in/out and month filters (AC3). Only the personal wallet's entries. */
function History() {
  const { now } = useClock();
  const tx = useQuery<{ items: WalletTxn[] }>({ queryKey: ['wallet-tx'], queryFn: () => get('/api/wallet/transactions') });
  const [dir, setDir] = useState<Dir>('all');
  const [month, setMonth] = useState<string>('');
  const mine = useMemo(() => (tx.data?.items ?? []).filter((t) => !t.account_kind || t.account_kind === 'personal_wallet'), [tx.data]);
  const months = useMemo(() => [...new Set(mine.map((t) => monthKey(t.created_at)))], [mine]);
  const shown = mine.filter((t) => (dir === 'all' || (dir === 'in' ? t.amount > 0 : t.amount < 0)) && (!month || monthKey(t.created_at) === month));
  const days: [string, WalletTxn[]][] = [];
  for (const t of shown) {
    const d = dayLabel(t.created_at, now);
    const last = days[days.length - 1];
    if (last && last[0] === d) last[1].push(t);
    else days.push([d, [t]]);
  }
  return (
    <section aria-labelledby="wallet-history">
      <h2 id="wallet-history" className="mb-3 text-heading">Transactions</h2>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Chip on={dir === 'all'} onClick={() => setDir('all')}>All</Chip>
        <Chip on={dir === 'in'} onClick={() => setDir('in')}>Money in</Chip>
        <Chip on={dir === 'out'} onClick={() => setDir('out')}>Money out</Chip>
        {months.length > 1 && (
          <select aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} className="ml-auto h-10 rounded-full border-0 bg-surface px-4 text-small font-semibold text-ink-2 shadow-e1">
            <option value="">All months</option>
            {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
          </select>
        )}
      </div>
      {tx.isPending ? (
        <Card><SkeletonList rows={4} /></Card>
      ) : tx.isError ? (
        <Card><ErrorState title="We couldn't load your transactions" error={tx.error} onRetry={() => tx.refetch()} retrying={tx.isFetching} home={false} /></Card>
      ) : !shown.length ? (
        <Card><EmptyState icon={<ReceiptText />} title={mine.length ? 'Nothing here' : 'No transactions yet'}>{mine.length ? 'No transactions match these filters.' : 'Money you add, withdraw or receive from groups shows here.'}</EmptyState></Card>
      ) : (
        <Card className="pb-1">
          {days.map(([d, list]) => (
            <div key={d}>
              <p className="px-4 pt-4 text-caption text-ink-3">{d}</p>
              <ul className="divide-y divide-line">
                {list.map((t, i) => (
                  <li key={t.id ?? i}>
                    <ListItem
                      leading={<ListIcon tone={t.amount > 0 ? 'in' : 'neutral'}>{t.amount > 0 ? <ArrowDownLeft aria-hidden /> : <ArrowUpRight aria-hidden />}</ListIcon>}
                      title={KIND_LABEL[t.kind] ?? t.description}
                      meta={<span className="flex min-w-0 gap-1"><span className="truncate">{t.description}</span><span className="shrink-0">· {time(t.created_at)}</span></span>}
                      trailing={<Money cents={t.amount} sign tone="auto" size="md" />}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Card>
      )}
    </section>
  );
}
