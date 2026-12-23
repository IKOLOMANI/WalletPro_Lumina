import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowDownUp, ArrowUpRight, CalendarDays, ChevronDown, ChevronRight, Copy, Download, HandCoins, LifeBuoy, Pencil, ReceiptText, Wallet as WalletIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { get } from '@/lib/api';
import { date, dayLabel, kes, time } from '@/lib/format';
import { useClock, useToast } from '@/lib/hooks';
import { useSelectedWalletId, useWallet, useWallets, walletQuery, type WalletTxn, type Withdrawal } from '@/lib/wallet';
import { WalletHero } from '@/components/WalletCard';
import { AddMoneySheet, WithdrawalStatusSheet, WithdrawSheet } from '@/components/WalletSheets';
import { EditWalletSheet, MoveSheet } from '@/components/WalletManage';
import { Badge, Button, Card, EmptyState, ErrorState, ListIcon, Money, Sheet, Skeleton, cx } from '@/components/ui';

// Wallet tab (SCRUM-104): design screens/wallet.md, mock-up mockups/wallet-tab.html.

type Sheets = { kind: 'add' } | { kind: 'move' } | { kind: 'edit' } | { kind: 'withdraw' } | { kind: 'withdrawal'; w: Withdrawal } | { kind: 'txn'; t: WalletTxn } | null;

export default function WalletPage() {
  const [sheet, setSheet] = useState<Sheets>(null);
  return (
    <div>
      <h1 className="text-title">Wallet</h1>
      {/* minmax(0,…): the scrolling filter chips must not widen the column at 360 px (wallet.md layout note). */}
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:items-start lg:gap-10">
        <div className="space-y-4">
          <WalletHero onAdd={() => setSheet({ kind: 'add' })} onWithdraw={() => setSheet({ kind: 'withdraw' })} />
          <OnHold onOpen={(w) => setSheet({ kind: 'withdrawal', w })} />
          <WalletDetails onMove={() => setSheet({ kind: 'move' })} onEdit={() => setSheet({ kind: 'edit' })} />
        </div>
        <Transactions onOpen={(t) => setSheet({ kind: 'txn', t })} onAdd={() => setSheet({ kind: 'add' })} />
      </div>
      <AddMoneySheet open={sheet?.kind === 'add'} onClose={() => setSheet(null)} />
      <WithdrawSheet open={sheet?.kind === 'withdraw'} onClose={() => setSheet(null)} />
      <MoveSheet open={sheet?.kind === 'move'} onClose={() => setSheet(null)} />
      <EditSelectedWallet open={sheet?.kind === 'edit'} onClose={() => setSheet(null)} />
      <WithdrawalStatusSheet withdrawal={sheet?.kind === 'withdrawal' ? sheet.w : null} onClose={() => setSheet(null)} />
      <TxnSheet txn={sheet?.kind === 'txn' ? sheet.t : null} onClose={() => setSheet(null)} />
    </div>
  );
}

/** Gold chip per withdrawal in progress: "KES 300 on hold · withdrawal to M-Pesa in progress". */
function OnHold({ onOpen }: { onOpen: (w: Withdrawal) => void }) {
  const wallet = useWallet();
  const pending = wallet.data?.pending.filter((w) => w.status === 'processing') ?? [];
  if (!pending.length) return null;
  return (
    <div className="space-y-2">
      {pending.map((w) => (
        <button key={w.id} type="button" onClick={() => onOpen(w)} className="flex min-h-12 w-full items-center gap-2 rounded-lg bg-gold-50 px-4 py-2 text-left text-small text-gold-800 ring-1 ring-gold-300 hover:bg-gold-100">
          <span className="min-w-0 flex-1"><strong className="tabular">{kes(w.amount)} on hold</strong> · withdrawal to {w.method === 'mpesa' ? 'M-Pesa' : 'bank'} in progress</span>
          <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
        </button>
      ))}
    </div>
  );
}

/** "2048193748" → "2048 1937 48". */
export function groupedNumber(n: string) {
  return n.replace(/\D/g, '').replace(/(\d{4})(?=\d)/g, '$1 ');
}

type LoanItem = { loan: { id: string; status: string }; schedule: { due_date: string; total_due: number; total_paid: number }[] };

/** Wallet number (+ Copy) and the Loans row, which keeps Loans one tap away (WL7). */
function WalletDetails({ onMove, onEdit }: { onMove: () => void; onEdit: () => void }) {
  const toast = useToast();
  const wallet = useWallet();
  const all = useWallets();
  const loans = useQuery<{ items: LoanItem[] }>({ queryKey: ['loans'], queryFn: () => get('/api/loans') });
  const number = wallet.data?.number;
  const copy = async () => {
    if (!number) return;
    try {
      await navigator.clipboard.writeText(number);
      toast('Wallet number copied');
    } catch {
      toast("Couldn't copy. The number is on screen.", 'bad');
    }
  };
  const active = (loans.data?.items ?? []).filter((l) => l.loan.status === 'active');
  const owed = active.reduce((s, l) => s + l.schedule.reduce((a, i) => a + Math.max(0, i.total_due - i.total_paid), 0), 0);
  const next = active.flatMap((l) => l.schedule.filter((i) => i.total_due > i.total_paid)).sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
  return (
    <section aria-labelledby="wallet-details">
      <h2 id="wallet-details" className="sr-only">Wallet details</h2>
      <Card className="divide-y divide-line">
        {number && (
          <div className="flex min-h-14 items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-caption text-ink-3">Wallet number</p>
              <p className="font-bold tabular tracking-wide">{groupedNumber(number)}</p>
              <p className="text-caption text-ink-3">Use this as the reference when you add money from a bank.</p>
            </div>
            <Button size="sm" variant="ghost" onClick={copy} aria-label="Copy wallet number"><Copy className="h-4 w-4" aria-hidden /> Copy</Button>
          </div>
        )}
        {all.data && (
          <>
            <Link to="/wallets" className="flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-sunken/60">
              <ListIcon><WalletIcon aria-hidden /></ListIcon>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">My wallets</span>
                <span className="block truncate text-caption text-ink-3">{all.data.wallets.length} {all.data.wallets.length === 1 ? 'wallet' : 'wallets'} · Total {kes(all.data.total, { decimals: all.data.total % 100 !== 0 })}</span>
              </span>
              <ChevronRight className="h-5 w-5 text-ink-3" aria-hidden />
            </Link>
            {all.data.wallets.length > 1 && (
              <button type="button" onClick={onMove} className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-sunken/60">
                <ListIcon><ArrowDownUp aria-hidden /></ListIcon>
                <span className="min-w-0 flex-1"><span className="block font-semibold">Move money</span><span className="block truncate text-caption text-ink-3">Between your own wallets, free and instant</span></span>
                <ChevronRight className="h-5 w-5 text-ink-3" aria-hidden />
              </button>
            )}
            {all.data.wallets.find((w) => w.id === wallet.data?.id && !w.isMain) && (
              <button type="button" onClick={onEdit} className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-sunken/60">
                <ListIcon><Pencil aria-hidden /></ListIcon>
                <span className="min-w-0 flex-1"><span className="block font-semibold">Edit this wallet</span><span className="block truncate text-caption text-ink-3">Rename, colour, target or close</span></span>
                <ChevronRight className="h-5 w-5 text-ink-3" aria-hidden />
              </button>
            )}
          </>
        )}
        {loans.isError ? (
          <div className="flex min-h-14 items-center gap-3 px-4 py-3 text-small">
            <span className="flex-1 text-neg-700">We couldn't load your loans.</span>
            <Button size="sm" variant="ghost" onClick={() => loans.refetch()}>Try again</Button>
          </div>
        ) : (
          <Link to="/loans" className="flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-sunken/60">
            <ListIcon tone="group"><HandCoins aria-hidden /></ListIcon>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">Loans</span>
              <span className="block truncate text-caption text-ink-3">
                {loans.isPending ? 'Loading…' : owed > 0 ? <>You owe <strong className="text-ink">{kes(owed, { decimals: owed % 100 !== 0 })}</strong>{next && <> · next {kes(next.total_due - next.total_paid, { decimals: true })} on {date(next.due_date)}</>}</> : 'No loans'}
              </span>
            </span>
            <ChevronRight className="h-5 w-5 text-ink-3" aria-hidden />
          </Link>
        )}
      </Card>
    </section>
  );
}

// ---------------------------------------------------------------- Transactions

type Dir = 'all' | 'in' | 'out';

/** The channel of a deposit or withdrawal. Both deposit kinds share `wallet_deposit`, so read it from the description. */
function channelOf(t: WalletTxn): 'M-Pesa' | 'Bank' | null {
  if (/bank/i.test(t.kind) || /bank/i.test(t.description)) return 'Bank';
  if (/m-?pesa/i.test(t.kind) || /m-?pesa/i.test(t.description)) return 'M-Pesa';
  return null;
}
const isDeposit = (t: WalletTxn) => /deposit/.test(t.kind);
const isWithdrawal = (t: WalletTxn) => /withdrawal/.test(t.kind);

const titleOf = (t: WalletTxn): string => {
  const ch = channelOf(t);
  if (isDeposit(t)) return ch === 'Bank' ? 'Bank deposit' : 'M-Pesa deposit';
  if (isWithdrawal(t)) return ch === 'Bank' ? 'Withdrawal to bank' : 'Withdrawal to M-Pesa';
  if (t.kind === 'loan_repayment') return 'Loan repayment';
  if (t.kind === 'payout_refund' || t.kind === 'reversal') return 'Money returned';
  return t.description;
};
/** The caption's first part: the channel for deposits and withdrawals ("M-Pesa · 20:47"), else the type. */
const TYPE: Record<string, string> = { payout: 'Payout', loan_disbursement: 'Loan', loan_repayment: 'Repayment', contribution: 'Contribution', payout_refund: 'Refund', reversal: 'Refund' };
const typeOf = (t: WalletTxn): string => ((isDeposit(t) || isWithdrawal(t)) && channelOf(t)) || TYPE[t.kind] || 'Transfer';
const statusOf = (t: WalletTxn) => t.status ?? 'posted';

function monthKey(d: Date) {
  return d.toLocaleDateString('en-CA', { year: 'numeric', month: '2-digit', timeZone: 'Africa/Nairobi' }).slice(0, 7);
}
function monthName(key: string) {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
function lastMonths(now: Date, n = 12) {
  return Array.from({ length: n }, (_, i) => monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 15))));
}

function Chip({ on, onClick, children, label }: { on?: boolean; onClick: () => void; children: ReactNode; label?: string }) {
  return (
    <button type="button" aria-pressed={on} aria-label={label} onClick={onClick} className={cx('inline-flex h-10 shrink-0 items-center gap-1 rounded-full px-4 text-small font-semibold', on ? 'bg-brand-800 text-white' : 'bg-surface text-ink-2 shadow-e1 hover:text-ink')}>
      {children}
    </button>
  );
}

function Transactions({ onOpen, onAdd }: { onOpen: (t: WalletTxn) => void; onAdd: () => void }) {
  const { now } = useClock();
  const [dir, setDir] = useState<Dir>('all');
  const [month, setMonth] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'month' | 'statement' | null>(null);
  const walletId = useSelectedWalletId();
  const tx = useInfiniteQuery({
    queryKey: ['wallet-tx', walletId ?? 'main', dir, month],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams();
      if (dir !== 'all') p.set('direction', dir);
      if (month) p.set('month', month);
      if (walletId) p.set('walletId', walletId);
      if (pageParam) p.set('before', pageParam);
      const qs = p.toString();
      return get<{ items: WalletTxn[]; nextCursor?: string | null }>(`/api/wallet/transactions${qs ? `?${qs}` : ''}`);
    },
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  // [API] Older builds return every account the member owns, unfiltered; keep the personal wallet's entries.
  const items = (tx.data?.pages.flatMap((p) => p.items) ?? [])
    .filter((t) => !t.account_kind || t.account_kind === 'personal_wallet')
    .filter((t) => (dir === 'all' || (dir === 'in' ? t.amount > 0 : t.amount < 0)) && (!month || monthKey(new Date(t.created_at)) === month));
  const days: [string, WalletTxn[]][] = [];
  for (const t of items) {
    const d = dayLabel(t.created_at, now);
    const last = days[days.length - 1];
    if (last && last[0] === d) last[1].push(t);
    else days.push([d, [t]]);
  }
  const filtered = dir !== 'all' || !!month;
  return (
    <section aria-labelledby="wallet-tx" className="min-w-0">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="wallet-tx" className="text-heading">Transactions</h2>
        <Button variant="ghost" className="-mr-3" onClick={() => setSheet('statement')}><Download className="h-4 w-4" aria-hidden /> Statement</Button>
      </div>
      <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1 lg:sticky lg:top-0 lg:z-10 lg:mx-0 lg:bg-canvas lg:px-0 lg:py-2">
        <Chip on={dir === 'all'} onClick={() => setDir('all')}>All</Chip>
        <Chip on={dir === 'in'} onClick={() => setDir('in')}>Money in</Chip>
        <Chip on={dir === 'out'} onClick={() => setDir('out')}>Money out</Chip>
        <Chip on={!!month} onClick={() => setSheet('month')} label={`Month: ${month ? monthName(month) : 'all months'}`}>
          <CalendarDays className="h-4 w-4" aria-hidden /> {month ? monthName(month) : 'All months'} <ChevronDown className="h-4 w-4" aria-hidden />
        </Chip>
      </div>
      {tx.isPending ? (
        <Card className="p-4" role="status" aria-label="Loading transactions">
          {[0, 1, 2, 3, 4].map((i) => <div key={i} className="flex items-center gap-3 py-2.5"><Skeleton className="h-10 w-10 rounded-full" /><span className="flex-1 space-y-2"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-3 w-1/3" /></span><Skeleton className="h-4 w-16" /></div>)}
        </Card>
      ) : tx.isError ? (
        <Card><ErrorState title="We couldn't load your transactions" error={tx.error} onRetry={() => tx.refetch()} retrying={tx.isFetching} home={false} /></Card>
      ) : !items.length ? (
        filtered ? (
          <Card><EmptyState icon={<ReceiptText />} title={`No money ${dir === 'out' ? 'out' : dir === 'in' ? 'in' : 'moved'}${month ? ` in ${monthName(month).split(' ')[0]}` : ''}.`}>Try another filter.</EmptyState></Card>
        ) : (
          <Card>
            <EmptyState icon={<ReceiptText />} title="No transactions yet">Add money from M-Pesa or your bank to get started.</EmptyState>
            <div className="px-4 pb-5"><Button block onClick={onAdd}>Add money</Button></div>
          </Card>
        )
      ) : (
        <>
          <Card className="pb-1">
            {days.map(([d, list]) => (
              <div key={d}>
                <p className="px-4 pt-4 text-caption text-ink-3">{d}</p>
                <ul className="divide-y divide-line">
                  {list.map((t, i) => (
                    <li key={t.id ?? t.cursor ?? i}><TxnRow t={t} onOpen={() => onOpen(t)} /></li>
                  ))}
                </ul>
              </div>
            ))}
          </Card>
          {tx.hasNextPage && <Button variant="secondary" block className="mt-3" loading={tx.isFetchingNextPage} onClick={() => tx.fetchNextPage()}>Load more</Button>}
        </>
      )}
      <MonthSheet open={sheet === 'month'} value={month} months={lastMonths(now)} onPick={(m) => { setMonth(m); setSheet(null); }} onClose={() => setSheet(null)} />
      <StatementSheet open={sheet === 'statement'} months={lastMonths(now)} initial={month ?? monthKey(now)} onClose={() => setSheet(null)} />
    </section>
  );
}

function TxnRow({ t, onOpen }: { t: WalletTxn; onOpen: () => void }) {
  const st = statusOf(t);
  const incoming = t.amount > 0;
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-sunken/60">
      <ListIcon tone={incoming ? 'in' : 'neutral'}>{incoming ? <ArrowDownLeft aria-hidden /> : <ArrowUpRight aria-hidden />}</ListIcon>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{titleOf(t)}</span>
        <span className="block text-caption text-ink-3">{typeOf(t)} · {time(t.created_at)}</span>
        {st === 'pending' && <Badge tone="warn" className="mt-1">Pending</Badge>}
        {st === 'failed_returned' && <Badge tone="bad" className="mt-1">Failed · money returned</Badge>}
      </span>
      <Money cents={t.amount} sign tone={st === 'pending' ? 'pending' : 'auto'} size="md" />
    </button>
  );
}

function MonthSheet({ open, value, months, onPick, onClose }: { open: boolean; value: string | null; months: string[]; onPick: (m: string | null) => void; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Month">
      <ul className="divide-y divide-line">
        {[null, ...months].map((m) => (
          <li key={m ?? 'all'}>
            <button type="button" onClick={() => onPick(m)} aria-pressed={value === m} className={cx('flex min-h-12 w-full items-center justify-between px-1 text-left', value === m && 'font-bold text-brand-700')}>
              {m ? monthName(m) : 'All months'}
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function StatementSheet({ open, months, initial, onClose }: { open: boolean; months: string[]; initial: string; onClose: () => void }) {
  const [month, setMonth] = useState(initial);
  const walletId = useSelectedWalletId();
  const href = (format: 'pdf' | 'csv') => `/api/wallet/statement?month=${month}&format=${format}${walletId ? `&${walletQuery(walletId)}` : ''}`;
  const link = 'inline-flex h-control-lg items-center justify-center gap-2 rounded-md px-5 font-bold';
  return (
    <Sheet open={open} onClose={onClose} title="Statement" caption="My wallet">
      <label className="mb-1 block text-small font-semibold" htmlFor="stmt-month">Month</label>
      <select id="stmt-month" value={month} onChange={(e) => setMonth(e.target.value)} className="mb-4 h-14 w-full rounded-md border-[1.5px] border-line bg-surface px-4">
        {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
      </select>
      <div className="grid grid-cols-2 gap-3">
        <a href={href('pdf')} download className={cx(link, 'bg-brand-700 text-white hover:bg-brand-800')}><Download className="h-5 w-5" aria-hidden /> PDF</a>
        <a href={href('csv')} download className={cx(link, 'bg-surface text-ink shadow-e1 hover:bg-sunken')}><Download className="h-5 w-5" aria-hidden /> CSV</a>
      </div>
    </Sheet>
  );
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-3 py-2">
      <span className="text-small text-ink-2">{label}</span>
      <span className="min-w-0 break-all text-right font-semibold">{children}</span>
    </div>
  );
}

function TxnSheet({ txn, onClose }: { txn: WalletTxn | null; onClose: () => void }) {
  if (!txn) return null;
  const st = statusOf(txn);
  return (
    <Sheet open onClose={onClose} title={titleOf(txn)} caption="My wallet">
      <p className="text-center"><Money cents={txn.amount} sign tone={st === 'pending' ? 'pending' : 'auto'} size="xl" /></p>
      <Card className="mt-4 divide-y divide-line px-4">
        <DetailRow label="Type">{isDeposit(txn) || isWithdrawal(txn) ? `${isDeposit(txn) ? 'Deposit' : 'Withdrawal'} · ${channelOf(txn) ?? 'Wallet'}` : typeOf(txn)}</DetailRow>
        <DetailRow label="Status">{st === 'pending' ? 'Pending' : st === 'failed_returned' ? 'Failed · money returned' : 'Completed'}</DetailRow>
        <DetailRow label="Date">{new Date(txn.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' })}</DetailRow>
        {txn.external_ref && <DetailRow label={/bank/.test(txn.kind) ? 'Bank reference' : 'M-Pesa receipt'}>{txn.external_ref}</DetailRow>}
        {txn.id && <DetailRow label="Our reference">{txn.id.slice(0, 8).toUpperCase()}</DetailRow>}
        {!!txn.fee && <DetailRow label="Fee">{kes(txn.fee, { decimals: txn.fee % 100 !== 0 })}</DetailRow>}
      </Card>
      <p className="mt-4 text-center text-small text-ink-2">
        Need help with this? <a href="tel:+254718209018" className="inline-flex min-h-12 items-center gap-1 font-semibold text-brand-700"><LifeBuoy className="h-4 w-4" aria-hidden />Contact support</a>
      </p>
    </Sheet>
  );
}

/** The Edit sheet for whichever wallet is showing on the tab. */
function EditSelectedWallet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const wallet = useWallet();
  const all = useWallets();
  return <EditWalletSheet open={open} wallet={all.data?.wallets.find((w) => w.id === wallet.data?.id) ?? null} onClose={onClose} />;
}
