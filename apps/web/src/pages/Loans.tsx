import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Check, CheckCircle2, ChevronRight, HandCoins, Minus, Plus, X, XCircle } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { date, dateTime, formatAmountInput, kes, pct } from '@/lib/format';
import { useAction, useClock, useMe, useRefresh } from '@/lib/hooks';
import { StkSheet, type Checkout } from '@/components/Mpesa';
import { Badge, Button, ButtonLink, Card, EmptyState, ErrorState, Field, GroupAvatar, HeroCard, Input, ListItem, Money, Progress, Sheet, Skeleton, SkeletonList, cx, type Tone } from '@/components/ui';

const LOAN_STATUS: Record<string, { label: string; tone: Tone; help: string }> = {
  voting: { label: 'Members voting', tone: 'warn', help: 'Members have 72 hours to vote. It needs at least half of them to vote, and more votes for than against.' },
  vote_failed: { label: 'Vote did not pass', tone: 'bad', help: 'The members did not approve this loan.' },
  awaiting_release: { label: 'Awaiting release', tone: 'warn', help: 'Members approved. All three officials must now release the money.' },
  release_rejected: { label: 'Not released', tone: 'bad', help: 'An official rejected the release, or the money was no longer available.' },
  release_expired: { label: 'Release expired', tone: 'bad', help: 'The officials did not all approve within 72 hours.' },
  active: { label: 'Active', tone: 'brand', help: '' },
  repaid: { label: 'Repaid', tone: 'good', help: 'Fully repaid. Well done!' },
};

type Instalment = { n: number; due_date: string; principal_due: number; interest_due: number; penalty_due: number; total_due: number; total_paid: number; past_due: boolean; status: string };
type Totals = { principal: number; interest: number; penalty: number; arrears: number; next_due: string | null };
type LoanRow = {
  loan: { id: string; group_id: string; group_name: string; borrower_id: string; borrower_name: string; principal: number; annual_rate_bps: number; method: string; term_months: number; penalty_monthly_bps: number; purpose: string; offset_consent: boolean; status: string; overdue_flag: boolean; disbursed_at: string | null; outflow_request_id: string | null; vote_status: string | null; vote_closes_at: string | null };
  schedule: Instalment[];
  totals: Totals | null;
};

const owedOf = (t: Totals | null) => (t ? t.principal + t.interest + t.penalty : 0);
const nextOf = (s: Instalment[]) => s.find((i) => i.total_paid < i.total_due);
const dueText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function LoanCard({ d }: { d: LoanRow }) {
  const l = d.loan;
  const s = LOAN_STATUS[l.status] ?? { label: l.status, tone: 'neutral' as Tone };
  const total = d.schedule.reduce((a, i) => a + i.total_due, 0);
  const paid = d.schedule.reduce((a, i) => a + i.total_paid, 0);
  const next = nextOf(d.schedule);
  return (
    <Link to={`/loans/${l.id}`} className="block rounded-lg bg-surface p-4 shadow-e1 transition hover:shadow-e2">
      <div className="flex items-center gap-3">
        <GroupAvatar name={l.group_name} size={40} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-caption text-ink-3">{l.group_name}</p>
          <p className="truncate font-semibold">{l.purpose}</p>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-ink-3" aria-hidden />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <Money cents={l.principal} size="lg" />
        <span className="flex flex-wrap gap-1">
          {l.overdue_flag ? <Badge tone="bad">30+ days overdue</Badge> : <Badge tone={s.tone}>{s.label}</Badge>}
        </span>
      </div>
      {l.status === 'active' && total > 0 && (
        <div className="mt-3 space-y-1.5">
          <Progress value={paid} max={total} tone="good" label="Repaid so far" />
          <div className="flex flex-wrap justify-between gap-x-3 text-caption text-ink-3">
            <span>{kes(paid)} of {kes(total)} repaid</span>
            {next && <span>Next due {dueText(next.due_date)}</span>}
          </div>
        </div>
      )}
    </Link>
  );
}

/** The loans list (/loans), reached from Wallet → Wallet details → Loans. */
export function LoansPage({ embedded }: { embedded?: boolean } = {}) {
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<{ items: LoanRow[] }>({ queryKey: ['loans'], queryFn: () => get('/api/loans') });
  const groups = useQuery<{ groups: { id: string; name: string; status: string }[] }>({ queryKey: ['groups'], queryFn: () => get('/api/groups') });
  const [repay, setRepay] = useState<LoanRow | null>(null);
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const activeGroups = groups.data?.groups.filter((g) => g.status === 'active') ?? [];
  const active = (data?.items ?? []).filter((d) => d.loan.status === 'active');
  const owed = active.reduce((s, d) => s + owedOf(d.totals), 0);
  const soonest = [...active].sort((a, b) => (nextOf(a.schedule)?.due_date ?? '9').localeCompare(nextOf(b.schedule)?.due_date ?? '9'))[0];
  const next = soonest && nextOf(soonest.schedule);
  return (
    <div>
      {!embedded && (
        <div className="flex items-center gap-1">
          <Link to="/wallet" className="-ml-3 grid h-12 w-12 place-items-center rounded-full hover:bg-sunken" aria-label="Back to Wallet"><ArrowLeft className="h-5 w-5" aria-hidden /></Link>
          <h1 className="text-title">Loans</h1>
        </div>
      )}
      <div className="mt-1 space-y-4">
        {isPending ? (
          <Card><SkeletonList rows={2} /></Card>
        ) : isError ? (
          <Card><ErrorState title="We couldn't load your loans" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>
        ) : data.items.length ? (
          <>
            {active.length > 0 && (
              <HeroCard label="You owe">
                <Money cents={owed} size="xl" className="mt-1 block" />
                {next && <p className="mt-2 text-small text-brand-200">Next payment {kes(next.total_due - next.total_paid)} on {dueText(next.due_date)}</p>}
                {soonest!.loan.borrower_id && (
                  <Button variant="mpesa" className="mt-5" block onClick={() => setRepay(soonest!)}>Repay</Button>
                )}
              </HeroCard>
            )}
            {data.items.map((d) => <LoanCard key={d.loan.id} d={d} />)}
          </>
        ) : (
          <Card>
            <EmptyState icon={<HandCoins />} title="No loans" action={<ButtonLink to="/groups" variant="secondary">Go to groups</ButtonLink>}>
              Borrow from your group's pool. Members vote, and all three officials release the money.
            </EmptyState>
          </Card>
        )}
      </div>
      {!!activeGroups.length && (
        <section className="mt-6">
          <h2 className="mb-2 text-heading">Borrow from</h2>
          <Card>
            <ul className="divide-y divide-line">
              {activeGroups.map((g) => (
                <li key={g.id}>
                  <ListItem to={`/groups/${g.id}/borrow`} leading={<GroupAvatar name={g.name} size={40} />} title={g.name} meta="Apply for a loan" />
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}
      {repay && (
        <RepaySheet
          open
          loanId={repay.loan.id}
          owed={owedOf(repay.totals)}
          arrears={repay.totals?.arrears ?? 0}
          nextAmount={(() => { const n = nextOf(repay.schedule); return n ? n.total_due - n.total_paid : 0; })()}
          onClose={() => setRepay(null)}
          onCheckout={(c) => { setRepay(null); setCheckout(c); }}
        />
      )}
      <StkSheet checkout={checkout} onClose={() => setCheckout(null)} title="Repay with M-Pesa" successText={(a) => `${kes(a)} paid towards your loan`} />
    </div>
  );
}

/** Pre-active loans: Apply → Members vote → Officials release → Money sent. */
function LoanStepper({ l }: { l: LoanRow['loan'] }) {
  const order = ['applied', 'voting', 'awaiting_release', 'active'];
  const at = l.status === 'voting' ? 1 : l.status === 'awaiting_release' ? 2 : l.status === 'active' || l.status === 'repaid' ? 4 : 1;
  const failedAt = l.status === 'vote_failed' ? 1 : l.status === 'release_rejected' || l.status === 'release_expired' ? 2 : -1;
  const steps: { label: string; link?: ReactNode }[] = [
    { label: 'Applied' },
    { label: 'Members vote', link: l.status === 'voting' && <Link to={`/groups/${l.group_id}?tab=votes`} className="font-bold text-brand-600">See the vote</Link> },
    { label: 'Officials release', link: l.status === 'awaiting_release' && l.outflow_request_id && <Link to={`/requests/${l.outflow_request_id}`} className="font-bold text-brand-600">See the release approvals</Link> },
    { label: 'Money sent' },
  ];
  return (
    <ol className="space-y-3">
      {steps.map((s, i) => {
        const done = i < at && i !== failedAt;
        const failed = i === failedAt;
        return (
          <li key={order[i]} className="flex items-center gap-3">
            <span className={cx('grid h-8 w-8 shrink-0 place-items-center rounded-full text-caption font-bold', failed ? 'bg-neg-50 text-neg-700' : done ? 'bg-pos-500 text-white' : i === at ? 'bg-gold-50 text-gold-800 ring-2 ring-gold-400' : 'bg-sunken text-ink-3')}>
              {failed ? <X className="h-4 w-4" aria-hidden /> : done ? <Check className="h-4 w-4" aria-hidden /> : i + 1}
            </span>
            <span className="min-w-0 flex-1 text-body font-semibold">{s.label}</span>
            {s.link && <span className="text-small">{s.link}</span>}
          </li>
        );
      })}
    </ol>
  );
}

function scheduleStatus(i: Instalment, now: Date): { label: string; tone?: Tone } {
  if (i.status === 'paid') return { label: 'Paid', tone: 'good' };
  if (i.status === 'overdue' || i.past_due) return { label: 'overdue', tone: 'bad' };
  if (i.status === 'part_paid') return { label: `${kes(i.total_paid)} paid`, tone: 'warn' };
  const days = (new Date(`${i.due_date}T12:00:00Z`).getTime() - now.getTime()) / 86400000;
  if (days <= 7) return { label: 'Due soon', tone: 'warn' };
  return { label: 'Upcoming' };
}

/** Schedule: a list on phones (never scrolls sideways), a table on desktop. */
function Schedule({ items }: { items: Instalment[] }) {
  const { now } = useClock();
  return (
    <>
      <Card className="md:hidden">
        <ul aria-label="Repayment schedule" className="divide-y divide-line">
          {items.map((i) => {
            const st = scheduleStatus(i, now);
            return (
              <li key={i.n} className="flex items-start gap-3 px-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{i.n} · {date(i.due_date)}</p>
                  <p className="text-caption text-ink-3">
                    Principal {kes(i.principal_due, { decimals: true }).replace('KES ', '')} · Interest {kes(i.interest_due, { decimals: true }).replace('KES ', '')}
                    {i.penalty_due > 0 && <span data-penalty className="text-neg-700"> · Penalty {kes(i.penalty_due, { decimals: true })}</span>}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="font-bold tabular">{kes(i.total_due + i.penalty_due, { decimals: true })}</span>
                  {st.tone ? <Badge tone={st.tone}>{st.label}</Badge> : <span className="text-caption text-ink-3">{st.label}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
      <Card className="hidden md:block">
        <table className="w-full text-small" aria-label="Repayment schedule">
          <thead className="text-left text-caption text-ink-3">
            <tr className="border-b border-line">
              <th className="px-4 py-3 font-medium">#</th>
              <th className="py-3 font-medium">Due</th>
              <th className="py-3 text-right font-medium">Principal</th>
              <th className="py-3 text-right font-medium">Interest</th>
              <th className="py-3 text-right font-medium">Penalty</th>
              <th className="py-3 text-right font-medium">Total</th>
              <th className="py-3 pr-4 text-right font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="tabular">
            {items.map((i) => {
              const st = scheduleStatus(i, now);
              return (
                <tr key={i.n} className="border-b border-line last:border-0">
                  <td className="px-4 py-3 text-ink-3">{i.n}</td>
                  <td className="py-3">{date(i.due_date)}</td>
                  <td className="py-3 text-right">{kes(i.principal_due, { decimals: true })}</td>
                  <td className="py-3 text-right">{kes(i.interest_due, { decimals: true })}</td>
                  <td className="py-3 text-right">{i.penalty_due ? <span data-penalty className="text-neg-700">{kes(i.penalty_due, { decimals: true })}</span> : '—'}</td>
                  <td className="py-3 text-right font-bold">{kes(i.total_due + i.penalty_due, { decimals: true })}</td>
                  <td className="py-3 pr-4 text-right">{st.tone ? <Badge tone={st.tone}>{st.label}</Badge> : <span className="text-caption text-ink-3">{st.label}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-caption text-ink-3">{label}</p>
      <p className="mt-0.5 text-small font-semibold text-ink">{children}</p>
    </div>
  );
}

export function LoanPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: me } = useMe();
  const { now } = useClock();
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<LoanRow & { repayments: any[] }, Error>({ queryKey: ['loan', id], queryFn: () => get(`/api/loans/${id}`) });
  const [repay, setRepay] = useState(false);
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const back = (
    <header className="-mx-4 mb-2 flex items-center gap-1 px-2 lg:mx-0 lg:px-0">
      <button type="button" onClick={() => (history.length > 1 ? nav(-1) : nav('/money?tab=loans'))} className="grid h-12 w-12 place-items-center rounded-full hover:bg-sunken" aria-label="Back">
        <ArrowLeft className="h-6 w-6" strokeWidth={1.75} />
      </button>
      {data && <Link to={`/groups/${data.loan.group_id}`} className="truncate text-small font-bold text-brand-600">{data.loan.group_name}</Link>}
    </header>
  );
  if (isPending) return <div>{back}<Card className="p-5" role="status" aria-label="Loading"><Skeleton className="h-8 w-48" /><Skeleton className="mt-4 h-20 w-full" /></Card></div>;
  if (isError) return <div>{back}<Card><ErrorState title="We couldn't load this loan" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card></div>;
  const l = data.loan;
  const t = data.totals;
  const s = LOAN_STATUS[l.status] ?? { label: l.status, tone: 'neutral' as Tone, help: '' };
  const mine = l.borrower_id === me?.user.id;
  const owed = owedOf(t);
  const total = data.schedule.reduce((a, i) => a + i.total_due + i.penalty_due, 0);
  const paid = data.schedule.reduce((a, i) => a + i.total_paid, 0);
  const next = nextOf(data.schedule);
  const firstLate = data.schedule.find((i) => i.past_due && i.total_paid < i.total_due);
  const daysLate = firstLate ? Math.floor((now.getTime() - new Date(`${firstLate.due_date}T12:00:00Z`).getTime()) / 86400000) : 0;
  const preActive = ['voting', 'awaiting_release', 'vote_failed', 'release_rejected', 'release_expired'].includes(l.status);

  return (
    <div>
      {back}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-title">{kes(l.principal)} loan</h1>
          <p className="text-small text-ink-2">{mine ? 'Your loan' : l.borrower_name} · {l.purpose}</p>
        </div>
        <Badge tone={s.tone}>{s.label}</Badge>
      </div>

      {l.overdue_flag && (
        <div className="mt-4 flex gap-3 rounded-lg bg-neg-50 p-4 text-small text-neg-700" role="alert">
          <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden />
          <p>
            <strong>More than 30 days overdue</strong>: this loan is {daysLate} days late{t?.penalty ? ` and penalties of ${kes(t.penalty, { decimals: true })} have been added` : ''}. New loans are blocked until the arrears ({kes(t?.arrears, { decimals: true })}) are paid.
            {l.offset_consent && ' Because you agreed at application, overdue amounts may be taken from your WalletPro wallet.'}
          </p>
        </div>
      )}

      <div className="mt-4 grid gap-5 lg:grid-cols-[1fr_1.2fr] lg:gap-8">
        <div className="min-w-0 space-y-4">
          {preActive ? (
            <Card className="p-5">
              {s.help && <p className="mb-4 text-small text-ink-2">{s.help}</p>}
              <LoanStepper l={l} />
            </Card>
          ) : (
            <Card className="p-5">
              <p className="text-small text-ink-3">Owed now</p>
              <Money cents={owed} size="lg" className={cx('block', t?.arrears ? 'text-neg-700' : undefined)} />
              {total > 0 && <p className="text-caption text-ink-3">of {kes(total, { decimals: total % 100 !== 0 })} total · {kes(paid, { decimals: paid % 100 !== 0 })} repaid</p>}
              {total > 0 && <div className="mt-3"><Progress value={paid} max={total} tone="good" label="Repaid so far" /></div>}
              {next && l.status === 'active' && <p className="mt-3 text-small text-ink-2">Next payment <strong className="text-ink">{kes(next.total_due - next.total_paid, { decimals: true })}</strong> on {date(next.due_date)}</p>}
              {s.help && <p className="mt-3 text-small text-pos-700">{s.help}</p>}
            </Card>
          )}
          {mine && l.status === 'active' && <Button block size="lg" variant="mpesa" onClick={() => setRepay(true)}>Repay with M-Pesa</Button>}
          <Card className="grid grid-cols-2 gap-4 p-5">
            <Fact label="Rate">{pct(l.annual_rate_bps)} a year, {l.method === 'flat' ? 'flat' : 'reducing balance'}</Fact>
            <Fact label="Term">{l.term_months} months{l.disbursed_at ? `, from ${date(l.disbursed_at)}` : ''}</Fact>
            <Fact label="Penalty">{pct(l.penalty_monthly_bps)} a month if late</Fact>
            <Fact label="Wallet offset">{l.offset_consent ? 'Agreed' : 'Not agreed'}</Fact>
          </Card>
        </div>

        <div className="min-w-0 space-y-5">
          {!!data.schedule.length && (
            <section>
              <h2 className="mb-2 text-heading">Repayment schedule</h2>
              <Schedule items={data.schedule} />
            </section>
          )}
          {!!data.repayments.length && (
            <section>
              <h2 className="mb-2 text-heading">Payments</h2>
              <Card>
                <ul className="divide-y divide-line">
                  {data.repayments.map((r: any) => (
                    <li key={r.id} className="px-4 py-3.5">
                      <div className="flex justify-between gap-3">
                        <Money cents={r.amount} size="md" decimals />
                        <span className="text-caption text-ink-3">{dateTime(r.created_at)}</span>
                      </div>
                      <p className="text-caption text-ink-3">
                        {r.source === 'savings_offset' ? 'From your wallet (consented offset)' : `M-Pesa${r.external_ref ? ` ${r.external_ref}` : ''}`} · penalties {kes(r.penalty_part, { decimals: true })} → interest {kes(r.interest_part, { decimals: true })} → principal {kes(r.principal_part, { decimals: true })}
                      </p>
                    </li>
                  ))}
                </ul>
              </Card>
            </section>
          )}
        </div>
      </div>

      <RepaySheet open={repay} loanId={l.id} owed={owed} arrears={t?.arrears ?? 0} nextAmount={next ? next.total_due - next.total_paid : 0} onClose={() => setRepay(false)} onCheckout={(c) => { setRepay(false); setCheckout(c); }} />
      <StkSheet checkout={checkout} onClose={() => setCheckout(null)} title="Repay with M-Pesa" successText={(a) => `${kes(a)} paid towards your loan`} onRetry={() => { setCheckout(null); setRepay(true); }} />
    </div>
  );
}

/** Repay amount sheet: prefilled with the next instalment (or arrears); chips for next / full / other. */
function RepaySheet({ open, loanId, owed, arrears, nextAmount, onClose, onCheckout }: { open: boolean; loanId: string; owed: number; arrears: number; nextAmount: number; onClose: () => void; onCheckout: (c: Checkout) => void }) {
  const { data: me } = useMe();
  const [amount, setAmount] = useState('');
  const { busy, error, run, setError } = useAction();
  const first = Math.ceil((arrears || nextAmount || owed) / 100);
  useEffect(() => {
    if (open) {
      setAmount(formatAmountInput(String(first)));
      setError(null);
    }
  }, [open, first, setError]);
  const value = Number(amount.replace(/,/g, ''));
  const valid = Number.isFinite(value) && value > 0;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return setError('Enter an amount to repay.');
    const r = await run(() => post(`/api/loans/${loanId}/repay`, { amount: value }));
    if (r) onCheckout(r.checkout);
  };
  const chips: [string, number][] = [
    [arrears ? 'Overdue' : 'Next instalment', Math.ceil((arrears || nextAmount) / 100)],
    ['Full balance', Math.ceil(owed / 100)],
  ];
  return (
    <Sheet open={open} onClose={onClose} title="Repay loan" caption={`You owe ${kes(owed, { decimals: owed % 100 !== 0 })}`}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Amount" error={error} hint="Payments go to penalties first, then interest, then principal.">
          {(id, aria) => <Input {...aria} id={id} prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(formatAmountInput(e.target.value))} className="!text-2xl font-extrabold" required />}
        </Field>
        <div className="flex flex-wrap gap-2">
          {chips.filter(([, v]) => v > 0).map(([label, v]) => (
            <button key={label} type="button" onClick={() => setAmount(formatAmountInput(String(v)))} aria-pressed={value === v} className={cx('h-11 rounded-full px-4 text-small font-semibold shadow-e1', value === v ? 'bg-brand-800 text-white' : 'bg-surface text-ink-2')}>
              {label} · {kes(v * 100)}
            </button>
          ))}
        </div>
        <p className="text-small text-ink-2">M-Pesa prompt to <strong className="text-ink">{me?.user.phone?.replace(/^\+254/, '0')}</strong></p>
        <Button type="submit" block size="lg" variant="mpesa" loading={busy} disabled={!valid}>{valid ? `Pay ${kes(Math.round(value * 100))} with M-Pesa` : 'Pay with M-Pesa'}</Button>
      </form>
    </Sheet>
  );
}

export function BorrowPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const refresh = useRefresh();
  const group = useQuery<any>({ queryKey: ['group', id], queryFn: () => get(`/api/groups/${id}`) });
  const [amount, setAmount] = useState('');
  const [term, setTerm] = useState(3);
  const [purpose, setPurpose] = useState('');
  const [consent, setConsent] = useState(false);
  const [debounced, setDebounced] = useState({ amount: '', term: 3 });
  useEffect(() => {
    const t = setTimeout(() => setDebounced({ amount: amount.replace(/,/g, ''), term }), 350);
    return () => clearTimeout(t);
  }, [amount, term]);
  const quote = useQuery<any, Error>({
    queryKey: ['quote', id, debounced],
    queryFn: () => get(`/api/groups/${id}/loans/quote?amount=${debounced.amount}&term=${debounced.term}`),
    enabled: Number(debounced.amount) >= 100 && debounced.term >= 1,
    retry: false,
  });
  const { busy, error, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run(() => post(`/api/groups/${id}/loans`, { amount: Number(amount.replace(/,/g, '')), termMonths: term, purpose, offsetConsent: consent }));
    if (r) {
      refresh();
      nav(`/loans/${r.id}`);
    }
  };
  const g = group.data;
  const maxTerm = g?.loanRules.max_term_months ?? 12;
  const q = quote.data;
  const first = q?.schedule?.[0];
  const checkText = (c: any) =>
    c.ok
      ? c.message.split('.')[0].replace('must be', 'is').replace('You have a loan more than 30 days overdue', 'No loans 30+ days overdue').replace('You already have a loan in progress or outstanding in this group', 'No other loan in this group')
      : c.message;
  return (
    <div className="mx-auto max-w-xl">
      <header className="-mx-4 mb-2 flex items-center gap-1 px-2 lg:mx-0 lg:px-0">
        <button type="button" onClick={() => (history.length > 1 ? nav(-1) : nav(`/groups/${id}`))} className="grid h-12 w-12 place-items-center rounded-full hover:bg-sunken" aria-label="Back">
          <ArrowLeft className="h-6 w-6" strokeWidth={1.75} />
        </button>
      </header>
      <h1 className="text-title">Borrow from {g?.group.name ?? 'your group'}</h1>
      {g && <p className="mt-1 text-small text-ink-2">{pct(g.loanRules.annual_rate_bps)} a year {g.loanRules.method === 'flat' ? 'flat' : 'on the reducing balance'}, up to {maxTerm} months.</p>}

      <form onSubmit={submit} className="mt-5 space-y-5">
        <Field label="Amount">{(fid, aria) => <Input {...aria} id={fid} prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(formatAmountInput(e.target.value))} className="!text-2xl font-extrabold" required />}</Field>

        <div>
          <p className="mb-1.5 text-small font-semibold" id="months-label">Months to repay</p>
          <div className="flex items-center gap-3" role="group" aria-labelledby="months-label">
            <Button type="button" variant="secondary" className="!px-0 w-12" aria-label="Fewer months" disabled={term <= 1} onClick={() => setTerm((t) => Math.max(1, t - 1))}><Minus className="h-5 w-5" aria-hidden /></Button>
            <output className="w-16 text-center text-heading tabular" aria-live="polite">{term}</output>
            <Button type="button" variant="secondary" className="!px-0 w-12" aria-label="More months" disabled={term >= maxTerm} onClick={() => setTerm((t) => Math.min(maxTerm, t + 1))}><Plus className="h-5 w-5" aria-hidden /></Button>
            <div className="ml-auto hidden gap-2 sm:flex">
              {[3, 6, 9, 12].filter((m) => m <= maxTerm).map((m) => (
                <button key={m} type="button" onClick={() => setTerm(m)} aria-pressed={term === m} className={cx('h-11 min-w-11 rounded-full px-3 text-small font-semibold shadow-e1', term === m ? 'bg-brand-800 text-white' : 'bg-surface text-ink-2')}>{m}</button>
              ))}
            </div>
          </div>
        </div>

        {q?.eligible && first && (
          <Card className="p-5" aria-live="polite">
            <p className="text-small text-ink-2">You'd repay about</p>
            <p className="text-money-lg">{kes(first.principal_due + first.interest_due)} <span className="text-body font-semibold text-ink-2">a month</span></p>
            <div className="mt-3 grid grid-cols-3 gap-3 text-small">
              <div><p className="text-caption text-ink-3">Interest</p><p className="font-semibold tabular">{kes(q.totalInterest, { decimals: q.totalInterest % 100 !== 0 })}</p></div>
              <div><p className="text-caption text-ink-3">Total to repay</p><p className="font-semibold tabular">{kes(q.totalRepayable, { decimals: q.totalRepayable % 100 !== 0 })}</p></div>
              <div><p className="text-caption text-ink-3">First payment</p><p className="font-semibold">{first.due_date ? dueText(first.due_date) : '—'}</p></div>
            </div>
          </Card>
        )}

        {q && (
          <Card className="p-5">
            <p className="font-bold">Can you borrow this?</p>
            <ul className="mt-3 space-y-2.5 text-small">
              {q.checks.map((c: any) => (
                <li key={c.rule} className="flex gap-2.5">
                  {c.ok ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-pos-700" aria-label="Passed" /> : <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-neg-700" aria-label="Failed" />}
                  <span className={c.ok ? 'text-ink-2' : 'font-semibold text-neg-700'}>{checkText(c)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-caption text-ink-3">Most you can borrow now: <strong className="text-ink">{kes(q.lendable)}</strong> (50% of the group's free balance, less loans already out).</p>
          </Card>
        )}
        {quote.error && <ErrorState title="We couldn't check this amount" error={quote.error} home={false} onRetry={() => quote.refetch()} />}

        <Field label="What is it for?">{(fid, aria) => <Input {...aria} id={fid} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. Stock for my shop" required />}</Field>

        <label className="flex min-h-14 cursor-pointer items-start gap-3 rounded-md bg-sunken p-4">
          <input type="checkbox" className="mt-0.5 h-6 w-6 shrink-0 accent-brand-700" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span className="text-small">
            If this loan is more than 30 days overdue, take the overdue amount from my WalletPro wallet.
            <span className="block text-caption text-ink-3">Optional. Only used if you tick it.</span>
          </span>
        </label>
        {error && <ErrorState title="We couldn't send your application" error={error} home={false} />}
        <div>
          <Button type="submit" block size="lg" loading={busy} disabled={!q?.eligible}>Send to members for a vote</Button>
          <p className="mt-2 text-center text-caption text-ink-3">Members have 72 hours to vote. Then all three officials release the money.</p>
        </div>
      </form>
    </div>
  );
}
