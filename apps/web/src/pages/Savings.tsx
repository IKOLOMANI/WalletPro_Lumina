import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, FileText, Lock, PiggyBank, Plus, Wallet } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { date, dateTime, kes, KIND_LABEL, pct } from '@/lib/format';
import { useAction, useClock, useToast } from '@/lib/hooks';
import { StkSheet, type Checkout } from '@/components/Mpesa';
import { Alert, Badge, Button, ButtonLink, Card, Empty, ErrorState, Field, Input, PageLoader, SectionTitle, Sheet, Stat, cx } from '@/components/ui';

export type Account = { id: string; product: string; description: string; balance: number; available: number; annual_rate_bps: number; accrued_unpaid: number; interest_paid_net: number; tax_withheld: number; locked_until: string | null; min_balance: number; lock_days: number };
type Product = { id: string; name: string; description: string; min_balance: number; lock_days: number; annual_rate_bps: number };

/** `embedded`: shown inside the Money tab, which supplies the page title. */
export function SavingsPage({ embedded }: { embedded?: boolean } = {}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { now } = useClock();
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<{ accounts: Account[]; products: Product[]; wallet: { balance: number } }>({ queryKey: ['savings'], queryFn: () => get('/api/savings') });
  const tx = useQuery<{ items: any[] }>({ queryKey: ['wallet-tx'], queryFn: () => get('/api/wallet/transactions') });
  const [sheet, setSheet] = useState<{ kind: 'deposit' | 'withdraw' | 'wallet'; account?: Account } | null>(null);
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [opening, setOpening] = useState(false);
  if (isPending) return <PageLoader />;
  if (isError) return <Card><ErrorState title="We couldn't load your savings" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>;
  const unopened = data.products.filter((p) => !data.accounts.some((a) => a.product === p.name));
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
  return (
    <div>
      {!embedded && <h1 className="text-title">Savings</h1>}
      <p className="mt-1 text-ink-2">Your own money, separate from any group. Interest accrues daily and is paid monthly.</p>

      <Card className="mt-4 flex items-center gap-3 p-4">
        <span className="flex h-10 w-10 items-center justify-center rounded-md bg-brand-50 text-brand-600"><Wallet className="h-5 w-5" aria-hidden /></span>
        <div className="flex-1">
          <p className="text-sm text-ink-2">My wallet</p>
          <p className="text-xl font-bold tabular">{kes(data.wallet.balance)}</p>
          <p className="text-caption text-ink-2">Money sent to you by groups and loans</p>
        </div>
        <Button size="sm" variant="secondary" disabled={!data.wallet.balance} onClick={() => setSheet({ kind: 'wallet' })}>Withdraw</Button>
      </Card>

      <SectionTitle action={unopened.length ? <Button size="sm" variant="ghost" onClick={() => setOpening(true)}><Plus className="h-4 w-4" aria-hidden /> Open account</Button> : undefined}>Savings accounts</SectionTitle>
      {data.accounts.length ? (
        <div className="space-y-3">
          {data.accounts.map((a) => {
            const locked = a.locked_until && new Date(a.locked_until) > now;
            return (
              <Card key={a.id} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{a.product}</p>
                    <p className="text-sm text-ink-2">{pct(a.annual_rate_bps)} a year{a.lock_days ? ` · ${a.lock_days}-day lock` : ''}</p>
                  </div>
                  {locked && <Badge tone="warn"><Lock className="h-3 w-3" aria-hidden /> Until {date(a.locked_until)}</Badge>}
                </div>
                <p className="mt-3 text-3xl font-bold tabular">{kes(a.balance)}</p>
                <div className="mt-3 grid grid-cols-3 gap-3">
                  <Stat label="Accruing" value={kes(a.accrued_unpaid, { decimals: true })} sub="paid monthly" />
                  <Stat label="Interest paid" value={kes(a.interest_paid_net, { decimals: true })} sub="after tax" />
                  <Stat label="Tax withheld" value={kes(a.tax_withheld, { decimals: true })} />
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2">
                  <Button size="sm" variant="mpesa" onClick={() => setSheet({ kind: 'deposit', account: a })}><ArrowDownLeft className="h-4 w-4" aria-hidden /> Save</Button>
                  <Button size="sm" variant="secondary" disabled={!!locked || !a.available} onClick={() => setSheet({ kind: 'withdraw', account: a })}><ArrowUpRight className="h-4 w-4" aria-hidden /> Withdraw</Button>
                  <ButtonLink to={`/savings/${a.id}/statement`} size="sm" variant="secondary" block><FileText className="h-4 w-4" aria-hidden /> Statement</ButtonLink>
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card><Empty icon={<PiggyBank className="h-6 w-6" />} title="No savings account yet">Open one to start earning interest.<div className="mt-3"><Button size="sm" onClick={() => setOpening(true)}>Open an account</Button></div></Empty></Card>
      )}

      {!!tx.data?.items.length && (
        <>
          <SectionTitle>Recent</SectionTitle>
          <Card className="divide-y divide-line">
            {tx.data.items.slice(0, 15).map((t, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{t.description}</p>
                  <p className="text-caption text-ink-2">{KIND_LABEL[t.kind] ?? t.kind} · {t.account_name.split(': ').pop()} · {dateTime(t.created_at)}</p>
                </div>
                <p className={cx('whitespace-nowrap font-semibold tabular', t.amount > 0 && 'text-pos-700')}>{kes(t.amount, { sign: true, decimals: t.kind === 'interest_credit' })}</p>
              </div>
            ))}
          </Card>
        </>
      )}

      <Sheet open={opening} onClose={() => setOpening(false)} title="Open a savings account">
        <div className="space-y-3">
          {unopened.map((p) => (
            <Card key={p.id} className="p-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-semibold">{p.name}</p>
                  <p className="text-sm text-ink-2">{p.description}</p>
                  <p className="mt-1 text-sm">{pct(p.annual_rate_bps)} a year{p.min_balance ? ` · keep at least ${kes(p.min_balance)}` : ''}</p>
                </div>
              </div>
              <Button className="mt-3" block size="sm" onClick={() => open(p)}>Open {p.name}</Button>
            </Card>
          ))}
        </div>
      </Sheet>
      <MoveSheet sheet={sheet} onClose={() => setSheet(null)} onCheckout={(c) => { setSheet(null); setCheckout(c); }} />
      <StkSheet checkout={checkout} onClose={() => setCheckout(null)} title="Save with M-Pesa" />
    </div>
  );
}

export function MoveSheet({ sheet, onClose, onCheckout }: { sheet: { kind: 'deposit' | 'withdraw' | 'wallet'; account?: Account } | null; onClose: () => void; onCheckout: (c: Checkout) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [amount, setAmount] = useState('');
  const { busy, error, run } = useAction();
  if (!sheet) return null;
  const a = sheet.account;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    if (sheet.kind === 'deposit') {
      const r = await run(() => post(`/api/savings/${a!.id}/deposit`, { amount: n }));
      if (r) { setAmount(''); onCheckout(r.checkout); }
    } else {
      const r = await run(() => post(sheet.kind === 'wallet' ? '/api/wallet/withdraw' : `/api/savings/${a!.id}/withdraw`, { amount: n }));
      if (r) { toast(r.message); setAmount(''); qc.invalidateQueries(); onClose(); }
    }
  };
  const title = sheet.kind === 'deposit' ? `Save into ${a!.product}` : sheet.kind === 'wallet' ? 'Withdraw from my wallet' : `Withdraw from ${a!.product}`;
  return (
    <Sheet open onClose={onClose} title={title}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Amount" hint={sheet.kind === 'withdraw' ? `Available ${kes(a!.available)}${a!.min_balance ? ` · keep at least ${kes(a!.min_balance)} or withdraw everything` : ''}` : undefined}>
          {(id) => <Input id={id} prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus />}
        </Field>
        {sheet.kind !== 'deposit' && <p className="text-sm text-ink-2">Goes straight to your own M-Pesa — no approvals needed.</p>}
        {error && <Alert>{error}</Alert>}
        <Button type="submit" block size="lg" variant={sheet.kind === 'deposit' ? 'mpesa' : 'primary'} loading={busy}>{sheet.kind === 'deposit' ? 'Pay with M-Pesa' : 'Withdraw to M-Pesa'}</Button>
      </form>
    </Sheet>
  );
}

export function StatementPage() {
  const { id } = useParams();
  const { now } = useClock();
  const thisMonth = new Date(now).toISOString().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<any>({ queryKey: ['statement', id, month], queryFn: () => get(`/api/savings/${id}/statement?month=${month}`) });
  return (
    <div>
      <Link to="/savings" className="text-sm font-semibold text-brand-600">← Savings</Link>
      <div className="mt-2 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Statement</h1>
        <Input type="month" aria-label="Month" size="md" className="w-auto" value={month} onChange={(e) => setMonth(e.target.value)} />
      </div>
      {isPending ? <PageLoader /> : isError ? <Card><ErrorState title="We couldn't load this statement" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card> : (
        <>
          <p className="text-ink-2">{data.account.product}</p>
          <Card className="mt-4 grid grid-cols-2 gap-4 p-4">
            <Stat label="Opening balance" value={kes(data.opening, { decimals: true })} />
            <Stat label="Closing balance" value={kes(data.closing, { decimals: true })} />
          </Card>
          <SectionTitle>Interest for the month</SectionTitle>
          <Card className="p-4">
            {data.interest.pending ? (
              <p className="text-sm">Accrued so far: <strong>{kes(data.interest.gross, { decimals: true })}</strong>. It is credited after the month ends, less withholding tax.</p>
            ) : (
              <div className="grid grid-cols-3 gap-3">
                <Stat label="Gross" value={kes(data.interest.gross, { decimals: true })} />
                <Stat label={`Tax (${pct(data.interest.wht_rate_bps)})`} value={kes(data.interest.tax, { decimals: true })} />
                <Stat label="Net credited" value={kes(data.interest.net, { decimals: true })} tone="good" />
              </div>
            )}
            {!!data.accruals.length && <p className="mt-3 text-caption text-ink-2">{data.accruals.length} daily accruals, rounded to the cent, at {pct(data.accruals[data.accruals.length - 1].annual_rate_bps)} a year.</p>}
          </Card>
          <SectionTitle>Transactions</SectionTitle>
          {data.lines.length ? (
            <Card className="divide-y divide-line">
              {data.lines.map((l: any, i: number) => (
                <div key={i} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{l.description}</p>
                    <p className="text-caption text-ink-2">{dateTime(l.created_at)}{l.external_ref && ` · ${l.external_ref}`}</p>
                  </div>
                  <p className={cx('font-semibold tabular', l.amount > 0 && 'text-pos-700')}>{kes(l.amount, { sign: true, decimals: true })}</p>
                </div>
              ))}
            </Card>
          ) : <Card><Empty title="No transactions this month" /></Card>}
        </>
      )}
    </div>
  );
}
