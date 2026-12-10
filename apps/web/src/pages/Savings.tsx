import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, CalendarDays, Check, ChevronDown, FileText, Lock, PiggyBank, Plus, TrendingUp, Wallet } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { date, dayLabel, formatAmountInput, kes, KIND_LABEL, pct, phone, time } from '@/lib/format';
import { useAction, useClock, useMe, useToast } from '@/lib/hooks';
import { StkSheet, type Checkout } from '@/components/Mpesa';
import { Badge, Button, ButtonLink, Card, EmptyState, ErrorState, Field, HeroCard, HeroSkeleton, Input, ListIcon, ListItem, Money, Sheet, Skeleton, SkeletonList, cx } from '@/components/ui';

export type Account = { id: string; product: string; description: string; balance: number; available: number; annual_rate_bps: number; accrued_unpaid: number; interest_paid_net: number; tax_withheld: number; locked_until: string | null; min_balance: number; lock_days: number };
type Product = { id: string; name: string; description: string; min_balance: number; lock_days: number; annual_rate_bps: number };
type WalletTxn = { description: string; amount: number; kind: string; account_name: string; created_at: string };

const firstOfNextMonth = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** `embedded`: shown inside the Money tab, which supplies the page title. */
export function SavingsPage({ embedded }: { embedded?: boolean } = {}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { now } = useClock();
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<{ accounts: Account[]; products: Product[]; wallet: { balance: number } }>({ queryKey: ['savings'], queryFn: () => get('/api/savings') });
  const tx = useQuery<{ items: WalletTxn[] }>({ queryKey: ['wallet-tx'], queryFn: () => get('/api/wallet/transactions') });
  const [sheet, setSheet] = useState<{ kind: 'deposit' | 'withdraw' | 'wallet'; account?: Account } | null>(null);
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [opening, setOpening] = useState(false);
  if (isPending) return <div className="space-y-4" aria-busy>{!embedded && <h1 className="text-title">Savings</h1>}<HeroSkeleton /><Card><SkeletonList rows={2} /></Card></div>;
  if (isError) return <Card><ErrorState title="We couldn't load your savings" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>;
  const unopened = data.products.filter((p) => !data.accounts.some((a) => a.product === p.name));
  const total = data.accounts.reduce((s, a) => s + a.balance, 0);
  const earned = data.accounts.reduce((s, a) => s + a.interest_paid_net, 0);
  const best = [...data.accounts].sort((a, b) => b.annual_rate_bps - a.annual_rate_bps)[0];
  const withdrawable = data.accounts.find((a) => a.available > 0 && !(a.locked_until && new Date(a.locked_until) > now));
  const open = async (p: Product) => {
    try {
      await post('/api/savings/open', { productId: p.id });
      toast(`${p.name} opened`);
      qc.invalidateQueries();
      setOpening(false);
    } catch (e: any) {
      toast(e.message, 'bad');
    }
  };
  const recent = (tx.data?.items ?? []).slice(0, 5);
  const days: [string, WalletTxn[]][] = [];
  for (const t of recent) {
    const d = dayLabel(t.created_at, now);
    const last = days[days.length - 1];
    if (last && last[0] === d) last[1].push(t);
    else days.push([d, [t]]);
  }

  return (
    <div className="space-y-5">
      {!embedded && <h1 className="text-title">Savings</h1>}

      {data.accounts.length > 0 && (
        <HeroCard label="My savings">
          <Money cents={total} size="xl" className="mt-1 block" />
          <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-caption text-gold-300">
            <TrendingUp className="h-4 w-4" aria-hidden />
            {earned > 0 ? `+${kes(earned, { decimals: earned % 100 !== 0 })} interest paid to you so far` : `Earning ${pct(best!.annual_rate_bps)} a year · ${best!.product}`}
          </p>
          <div className="mt-6 grid grid-cols-2 gap-3">
            <Button variant="accent" onClick={() => setSheet({ kind: 'deposit', account: best })}><Plus className="h-5 w-5" aria-hidden /> Save</Button>
            <Button variant="on-dark" disabled={!withdrawable} onClick={() => withdrawable && setSheet({ kind: 'withdraw', account: withdrawable })}><ArrowUpRight className="h-5 w-5" aria-hidden /> Withdraw</Button>
          </div>
        </HeroCard>
      )}

      {data.wallet.balance > 0 && (
        <Card className="p-4">
          <div className="flex items-center gap-3">
            <ListIcon tone="group"><Wallet aria-hidden /></ListIcon>
            <div className="min-w-0 flex-1">
              <p className="text-small text-ink-3">My wallet</p>
              <Money cents={data.wallet.balance} size="md" />
              <p className="text-caption text-ink-3">Money sent to you by groups and loans</p>
            </div>
          </div>
          <Button size="sm" variant="secondary" block className="mt-3" onClick={() => setSheet({ kind: 'wallet' })}>Withdraw to M-Pesa</Button>
          <p className="mt-2 text-center text-caption text-ink-3">Goes straight to your M-Pesa, no approvals needed.</p>
        </Card>
      )}

      <section>
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-heading">Savings accounts</h2>
          {!!unopened.length && !!data.accounts.length && <Button variant="ghost" className="-mr-3" onClick={() => setOpening(true)}><Plus className="h-4 w-4" aria-hidden /> Open account</Button>}
        </div>
        {data.accounts.length ? (
          <div className="space-y-3">
            {data.accounts.map((a) => {
              const locked = a.locked_until && new Date(a.locked_until) > now;
              return (
                <Card key={a.id} className="p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="mr-auto font-bold">{a.product}</p>
                    <Badge tone="brand">{pct(a.annual_rate_bps)} a year</Badge>
                    {locked && <Badge tone="warn"><Lock className="h-3 w-3" aria-hidden /> Locked until {date(a.locked_until)}</Badge>}
                  </div>
                  <Money cents={a.balance} size="lg" className="mt-2 block" />
                  <p className="mt-1 text-small text-ink-2">
                    {a.accrued_unpaid > 0 ? <>Interest this month so far <strong className="text-ink">{kes(a.accrued_unpaid, { decimals: true })}</strong> · paid on {firstOfNextMonth(now)}</> : `Interest is added daily and paid on ${firstOfNextMonth(now)}`}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="mpesa" onClick={() => setSheet({ kind: 'deposit', account: a })}><ArrowDownLeft className="h-4 w-4" aria-hidden /> Save</Button>
                    <Button size="sm" variant="secondary" disabled={!!locked || !a.available} onClick={() => setSheet({ kind: 'withdraw', account: a })}><ArrowUpRight className="h-4 w-4" aria-hidden /> Withdraw</Button>
                    <ButtonLink to={`/savings/${a.id}/statement`} variant="ghost" className="ml-auto"><FileText className="h-4 w-4" aria-hidden /> Statement</ButtonLink>
                  </div>
                  {locked && <p className="mt-2 text-caption text-ink-3">You can withdraw from {date(a.locked_until)}.</p>}
                </Card>
              );
            })}
          </div>
        ) : (
          <Card>
            <EmptyState icon={<PiggyBank />} title="Start saving">Your own money, separate from any group. Interest is added daily and paid monthly.</EmptyState>
            <div className="space-y-3 px-4 pb-4">
              {data.products.map((p) => (
                <div key={p.id} className="flex items-center gap-3 rounded-md bg-sunken p-4">
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">{p.name} · {pct(p.annual_rate_bps)} a year</p>
                    <p className="text-caption text-ink-3">{p.lock_days ? `Locked for ${p.lock_days} days` : 'Save and withdraw any time.'}</p>
                  </div>
                  <Button size="sm" onClick={() => open(p)}>Open</Button>
                </div>
              ))}
            </div>
          </Card>
        )}
      </section>

      {!!recent.length && (
        <section>
          <h2 className="mb-2 text-heading">Recent</h2>
          <Card className="pb-1">
            {days.map(([d, list]) => (
              <div key={d}>
                <p className="px-4 pt-4 text-caption text-ink-3">{d}</p>
                <ul className="divide-y divide-line">
                  {list.map((t, i) => (
                    <li key={i}>
                      <ListItem
                        leading={<ListIcon tone={t.amount > 0 ? 'in' : 'neutral'}>{t.amount > 0 ? <ArrowDownLeft aria-hidden /> : <ArrowUpRight aria-hidden />}</ListIcon>}
                        title={KIND_LABEL[t.kind] ?? t.description}
                        meta={<span className="flex min-w-0 gap-1"><span className="truncate">{t.account_name.split(': ').pop()}</span><span className="shrink-0">· {time(t.created_at)}</span></span>}
                        trailing={<Money cents={t.amount} sign tone="auto" size="md" />}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </Card>
        </section>
      )}

      <Sheet open={opening} onClose={() => setOpening(false)} title="Open a savings account">
        <div className="space-y-3">
          {unopened.map((p) => (
            <div key={p.id} className="rounded-md bg-sunken p-4">
              <p className="font-bold">{p.name} · {pct(p.annual_rate_bps)} a year</p>
              <p className="text-small text-ink-2">{p.description}</p>
              {!!p.min_balance && <p className="mt-1 text-caption text-ink-3">Keep at least {kes(p.min_balance)}</p>}
              <Button className="mt-3" block size="sm" onClick={() => open(p)}>Open {p.name}</Button>
            </div>
          ))}
        </div>
      </Sheet>
      <MoveSheet sheet={sheet} onClose={() => setSheet(null)} onCheckout={(c) => { setSheet(null); setCheckout(c); }} />
      <StkSheet checkout={checkout} onClose={() => setCheckout(null)} title="Save with M-Pesa" successText={(a) => `${kes(a)} saved`} />
    </div>
  );
}

/** Save (M-Pesa) / Withdraw (to M-Pesa) sheets, same structure as Contribute. */
export function MoveSheet({ sheet, onClose, onCheckout }: { sheet: { kind: 'deposit' | 'withdraw' | 'wallet'; account?: Account } | null; onClose: () => void; onCheckout: (c: Checkout) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: me } = useMe();
  const [amount, setAmount] = useState('');
  const { busy, error, run, setError } = useAction();
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  useEffect(() => {
    setAmount('');
    setError(null);
    if (sheet?.kind === 'wallet') get<{ wallet: { balance: number } }>('/api/savings').then((d) => setWalletBalance(d.wallet.balance)).catch(() => setWalletBalance(null));
  }, [sheet, setError]);
  if (!sheet) return null;
  const a = sheet.account;
  const deposit = sheet.kind === 'deposit';
  const limit = sheet.kind === 'withdraw' ? a!.available : sheet.kind === 'wallet' ? walletBalance : null;
  const value = Number(amount.replace(/,/g, ''));
  const valid = Number.isFinite(value) && value > 0 && (limit === null || Math.round(value * 100) <= limit);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return setError(limit !== null && value * 100 > limit ? `You can withdraw up to ${kes(limit)}.` : 'Enter an amount.');
    if (deposit) {
      const r = await run(() => post(`/api/savings/${a!.id}/deposit`, { amount: value }));
      if (r) onCheckout(r.checkout);
    } else {
      const r = await run(() => post(sheet.kind === 'wallet' ? '/api/wallet/withdraw' : `/api/savings/${a!.id}/withdraw`, { amount: value }));
      if (r) {
        toast(r.message);
        qc.invalidateQueries();
        onClose();
      }
    }
  };
  const title = deposit ? 'Save' : 'Withdraw';
  const caption = deposit ? a!.product : sheet.kind === 'wallet' ? 'From my wallet' : a!.product;
  const payer = phone(me?.user.phone);
  const label = valid ? (deposit ? `Save ${kes(Math.round(value * 100))} with M-Pesa` : `Withdraw ${kes(Math.round(value * 100))} to ${payer}`) : deposit ? 'Save with M-Pesa' : 'Withdraw to M-Pesa';
  return (
    <Sheet open onClose={onClose} title={title} caption={caption}>
      <form onSubmit={submit} className="space-y-4">
        <Field
          label="Amount"
          error={error}
          hint={limit !== null ? `Available to withdraw ${kes(limit)}${sheet.kind === 'withdraw' && a!.min_balance ? ` · keep at least ${kes(a!.min_balance)} or withdraw everything` : ''}` : undefined}
        >
          {(id, aria) => <Input {...aria} id={id} prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(formatAmountInput(e.target.value))} className="!text-2xl font-extrabold" required autoFocus />}
        </Field>
        {deposit && (
          <div className="flex flex-wrap gap-2">
            {[500, 1000, 5000].map((c) => (
              <button key={c} type="button" onClick={() => setAmount(formatAmountInput(String(c)))} aria-pressed={value === c} className={cx('h-11 rounded-full px-4 text-small font-semibold shadow-e1', value === c ? 'bg-brand-800 text-white' : 'bg-surface text-ink-2')}>{kes(c * 100)}</button>
            ))}
          </div>
        )}
        <p className="text-small text-ink-2">{deposit ? <>M-Pesa prompt to <strong className="text-ink">{payer}</strong></> : 'Goes straight to your own M-Pesa, no approvals needed.'}</p>
        <Button type="submit" block size="lg" variant={deposit ? 'mpesa' : 'primary'} loading={busy} disabled={!valid}>{label}</Button>
      </form>
    </Sheet>
  );
}

function recentMonths(now: Date) {
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    return { value: d.toISOString().slice(0, 7), label: d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
  });
}

function LedgerRow({ label, value, strong, tone }: { label: string; value: number; strong?: boolean; tone?: 'in' | 'out' }) {
  return (
    <div className={cx('flex justify-between gap-3 py-2', strong && 'border-t border-line pt-3')}>
      <span className={strong ? 'font-bold' : 'text-ink-2'}>{label}</span>
      <span className={cx('tabular', strong ? 'font-bold' : 'font-semibold', tone === 'in' && 'text-pos-700')}>{kes(value, { sign: !!tone, decimals: value % 100 !== 0 })}</span>
    </div>
  );
}

export function StatementPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { now } = useClock();
  const months = recentMonths(now);
  const [month, setMonth] = useState(months[0]!.value);
  const [picking, setPicking] = useState(false);
  const label = months.find((m) => m.value === month)?.label ?? month;
  const monthName = label.split(' ')[0];
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<any>({ queryKey: ['statement', id, month], queryFn: () => get(`/api/savings/${id}/statement?month=${month}`) });
  const lines: { description: string; amount: number; created_at: string; external_ref: string | null; kind?: string }[] = data?.lines ?? [];
  const moneyIn = lines.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0);
  const moneyOut = lines.filter((l) => l.amount < 0).reduce((s, l) => s + l.amount, 0);
  return (
    <div className="mx-auto max-w-xl">
      <header className="-mx-4 mb-2 flex items-center gap-1 px-2 lg:mx-0 lg:px-0">
        <button type="button" onClick={() => (history.length > 1 ? nav(-1) : nav('/money'))} className="grid h-12 w-12 place-items-center rounded-full hover:bg-sunken" aria-label="Back">
          <ArrowLeft className="h-6 w-6" strokeWidth={1.75} />
        </button>
      </header>
      <h1 className="text-title">{data?.account.product ? `${data.account.product} statement` : 'Statement'}</h1>
      <button type="button" onClick={() => setPicking(true)} aria-label={`Month: ${label}`} className="mt-3 flex h-10 items-center gap-2 rounded-full bg-surface px-4 text-small font-semibold text-ink-2 shadow-e1 hover:text-ink">
        <CalendarDays className="h-4 w-4 text-brand-600" aria-hidden /> {label} <ChevronDown className="h-4 w-4" aria-hidden />
      </button>

      {isPending ? (
        <Card className="mt-4 p-5" role="status" aria-label="Loading"><Skeleton className="h-4 w-1/2" /><Skeleton className="mt-3 h-4 w-2/3" /><Skeleton className="mt-3 h-4 w-1/2" /></Card>
      ) : isError ? (
        <Card className="mt-4"><ErrorState title="We couldn't load this statement" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>
      ) : (
        <>
          <Card className="mt-4 p-5 text-small">
            <LedgerRow label="Opening balance" value={data.opening} />
            <LedgerRow label="Money in" value={moneyIn} tone="in" />
            <LedgerRow label="Money out" value={moneyOut} tone="out" />
            <LedgerRow label="Closing balance" value={data.closing} strong />
          </Card>

          <section className="mt-5">
            <h2 className="mb-2 text-heading">Interest for {monthName}</h2>
            <Card className="p-5 text-small">
              {data.interest.pending ? (
                <p className="text-ink-2">Accrued so far <strong className="text-ink">{kes(data.interest.gross, { decimals: true })}</strong>. It's credited after the month ends, less {data.interest.wht_rate_bps ? pct(data.interest.wht_rate_bps) : '15%'} withholding tax.</p>
              ) : (
                <dl>
                  <div className="flex justify-between py-2"><dt className="text-ink-2">Gross interest</dt><dd className="font-semibold tabular">{kes(data.interest.gross, { decimals: true })}</dd></div>
                  <div className="flex justify-between py-2"><dt className="text-ink-2">Withholding tax ({pct(data.interest.wht_rate_bps)})</dt><dd className="font-semibold tabular">−{kes(data.interest.tax, { decimals: true })}</dd></div>
                  <div className="flex justify-between border-t border-line pt-3"><dt className="font-bold">Net credited</dt><dd className="font-bold tabular text-pos-700">{kes(data.interest.net, { decimals: true })}</dd></div>
                </dl>
              )}
              {!!data.accruals.length && <p className="mt-3 text-caption text-ink-3">{data.accruals.length} daily accruals, rounded to the cent, at {pct(data.accruals[data.accruals.length - 1].annual_rate_bps)} a year.</p>}
            </Card>
          </section>

          <section className="mt-5">
            <h2 className="mb-2 text-heading">Transactions</h2>
            {lines.length ? (
              <Card>
                <ul className="divide-y divide-line">
                  {lines.map((l, i) => (
                    <li key={i}>
                      <ListItem
                        leading={<ListIcon tone={l.amount > 0 ? 'in' : 'neutral'}>{l.amount > 0 ? <ArrowDownLeft aria-hidden /> : <ArrowUpRight aria-hidden />}</ListIcon>}
                        title={l.description}
                        meta={`${dayLabel(l.created_at, now)} · ${time(l.created_at)}${l.external_ref ? ` · ${l.external_ref}` : ''}`}
                        trailing={<Money cents={l.amount} sign tone="auto" size="md" />}
                      />
                    </li>
                  ))}
                </ul>
              </Card>
            ) : (
              <Card><EmptyState title={`No transactions in ${monthName}`} /></Card>
            )}
          </section>
        </>
      )}

      <Sheet open={picking} onClose={() => setPicking(false)} title="Statement month">
        <ul className="-mx-5 divide-y divide-line">
          {months.map((m) => (
            <li key={m.value}>
              <button type="button" onClick={() => { setMonth(m.value); setPicking(false); }} className="flex min-h-12 w-full items-center justify-between px-5 py-3 text-left text-body hover:bg-sunken/60" aria-pressed={month === m.value}>
                {m.label}
                {month === m.value && <Check className="h-5 w-5 text-brand-600" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </div>
  );
}
