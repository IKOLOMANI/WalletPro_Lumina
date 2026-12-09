import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, HandCoins, XCircle } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { date, dateTime, kes, pct } from '@/lib/format';
import { useAction, useMe, useRefresh } from '@/lib/hooks';
import { StkSheet, type Checkout } from '@/components/Mpesa';
import { Alert, Badge, Button, Card, Empty, ErrorState, Field, Input, PageLoader, Progress, SectionTitle, Sheet, SkeletonList, Stat, cx } from '@/components/ui';

const LOAN_STATUS: Record<string, { label: string; tone: any; help: string }> = {
  voting: { label: 'Members voting', tone: 'warn', help: 'Members have 72 hours to vote. It needs at least half of them to vote, and more votes for than against.' },
  vote_failed: { label: 'Vote did not pass', tone: 'bad', help: 'The members did not approve this loan.' },
  awaiting_release: { label: 'Awaiting release', tone: 'warn', help: 'Members approved. All three officials must now release the funds.' },
  release_rejected: { label: 'Not released', tone: 'bad', help: 'An official rejected the release, or the funds were no longer available.' },
  release_expired: { label: 'Release expired', tone: 'bad', help: 'The officials did not all approve within 72 hours.' },
  active: { label: 'Active', tone: 'brand', help: '' },
  repaid: { label: 'Repaid', tone: 'good', help: 'Fully repaid. Well done!' },
};

function LoanSummaryCard({ d }: { d: any }) {
  const l = d.loan;
  const s = LOAN_STATUS[l.status];
  const paid = d.totals ? l.principal - d.totals.principal : 0;
  return (
    <Link to={`/loans/${l.id}`}>
      <Card className="p-4 transition hover:border-brand-600/40">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-caption font-medium text-ink-2">{l.group_name}</p>
            <p className="text-xl font-bold tabular">{kes(l.principal)}</p>
            <p className="text-sm text-ink-2">{l.purpose}</p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <Badge tone={s.tone}>{s.label}</Badge>
            {l.overdue_flag && <Badge tone="bad">30+ days overdue</Badge>}
          </div>
        </div>
        {l.status === 'active' && d.totals && (
          <div className="mt-3 space-y-1.5">
            <Progress value={paid} max={l.principal} tone="good" label="Principal repaid" />
            <div className="flex justify-between text-caption text-ink-2">
              <span>{kes(paid)} of principal repaid</span>
              <span>Next due {date(d.totals.next_due)}</span>
            </div>
          </div>
        )}
      </Card>
    </Link>
  );
}

/** `embedded`: shown inside the Money tab, which supplies the page title. */
export function LoansPage({ embedded }: { embedded?: boolean } = {}) {
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<{ items: any[] }>({ queryKey: ['loans'], queryFn: () => get('/api/loans') });
  const groups = useQuery<{ groups: any[] }>({ queryKey: ['groups'], queryFn: () => get('/api/groups') });
  const active = groups.data?.groups.filter((g) => g.status === 'active') ?? [];
  return (
    <div>
      {!embedded && <h1 className="text-title">Loans</h1>}
      <p className="mt-1 text-ink-2">Borrow from your group's pool. Members vote, and all three officials release the money.</p>
      <div className="mt-5 space-y-3">
        {isPending ? <Card><SkeletonList rows={2} /></Card> : isError ? (
          <Card><ErrorState title="We couldn't load your loans" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>
        ) : data.items.length ? data.items.map((d) => <LoanSummaryCard key={d.loan.id} d={d} />) : (
          <Card><Empty icon={<HandCoins className="h-6 w-6" />} title="No loans">When you borrow from a group, it shows here with its repayment schedule.</Empty></Card>
        )}
      </div>
      {!!active.length && (
        <>
          <SectionTitle>Borrow from</SectionTitle>
          <div className="space-y-2">
            {active.map((g) => (
              <Link key={g.id} to={`/groups/${g.id}/borrow`}>
                <Card className="flex items-center justify-between p-4 hover:border-brand-600/40"><span className="font-semibold">{g.name}</span><span className="text-sm font-semibold text-brand-600">Apply →</span></Card>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function LoanPage() {
  const { id } = useParams();
  const { data: me } = useMe();
  const { data, isLoading, error } = useQuery<any, Error>({ queryKey: ['loan', id], queryFn: () => get(`/api/loans/${id}`) });
  const [repay, setRepay] = useState(false);
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  if (isLoading) return <PageLoader />;
  if (error || !data) return <Alert>{error?.message ?? 'Loan not found'}</Alert>;
  const l = data.loan;
  const t = data.totals;
  const s = LOAN_STATUS[l.status];
  const mine = l.borrower_id === me?.user.id;
  const owed = t ? t.principal + t.interest + t.penalty : 0;
  return (
    <div>
      <Link to={`/groups/${l.group_id}?tab=loans`} className="text-sm font-semibold text-brand-600">← {l.group_name}</Link>
      <div className="mt-2 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{kes(l.principal)} loan</h1>
          <p className="text-ink-2">{mine ? 'Your loan' : l.borrower_name} · {l.purpose}</p>
        </div>
        <Badge tone={s.tone}>{s.label}</Badge>
      </div>
      {s.help && <div className="mt-3"><Alert tone={s.tone === 'bad' ? 'bad' : s.tone === 'good' ? 'good' : 'brand'}>{s.help}</Alert></div>}
      {l.status === 'voting' && <Link to={`/groups/${l.group_id}?tab=votes`}><Button className="mt-3" variant="secondary" block>See the vote</Button></Link>}
      {l.status === 'awaiting_release' && l.outflow_request_id && <Link to={`/requests/${l.outflow_request_id}`}><Button className="mt-3" variant="secondary" block>See the release approvals</Button></Link>}
      {l.overdue_flag && <div className="mt-3"><Alert><AlertTriangle className="mr-1 inline h-4 w-4" aria-hidden /> More than 30 days overdue. New loans are blocked until the arrears ({kes(t?.arrears)}) are paid.{l.offset_consent && ' Because you agreed at application, overdue amounts may be taken from your savings.'}</Alert></div>}

      <Card className="mt-4 grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
        <Stat label="Rate" value={`${pct(l.annual_rate_bps)} p.a.`} sub={l.method === 'flat' ? 'Flat' : 'Reducing balance'} />
        <Stat label="Term" value={`${l.term_months} months`} sub={l.disbursed_at ? `from ${date(l.disbursed_at)}` : undefined} />
        <Stat label="Owed now" value={kes(owed)} sub={t?.penalty ? `incl. ${kes(t.penalty)} penalties` : undefined} tone={t?.arrears ? 'bad' : undefined} />
        <Stat label="Savings offset" value={l.offset_consent ? 'Agreed' : 'Not agreed'} />
      </Card>

      {mine && l.status === 'active' && <Button className="mt-4" block size="lg" variant="mpesa" onClick={() => setRepay(true)}>Repay with M-Pesa</Button>}

      {!!data.schedule.length && (
        <>
          <SectionTitle>Repayment schedule</SectionTitle>
          <Card className="overflow-x-auto" tabIndex={0} role="region" aria-label="Repayment schedule">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="text-left text-caption uppercase tracking-wide text-ink-2">
                <tr className="border-b border-line">
                  <th className="px-4 py-2.5 font-medium">#</th><th className="py-2.5 font-medium">Due</th><th className="py-2.5 text-right font-medium">Principal</th><th className="py-2.5 text-right font-medium">Interest</th><th className="py-2.5 text-right font-medium">Penalty</th><th className="py-2.5 pr-4 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="tabular">
                {data.schedule.map((i: any) => (
                  <tr key={i.n} className="border-b border-line last:border-0">
                    <td className="px-4 py-2.5 text-ink-2">{i.n}</td>
                    <td className="py-2.5">{date(i.due_date)}</td>
                    <td className="py-2.5 text-right">{kes(i.principal_due, { decimals: true })}</td>
                    <td className="py-2.5 text-right">{kes(i.interest_due, { decimals: true })}</td>
                    <td className={cx('py-2.5 text-right', i.penalty_due > 0 && 'text-neg-700')}>{i.penalty_due ? kes(i.penalty_due, { decimals: true }) : '—'}</td>
                    <td className="py-2.5 pr-4 text-right">
                      <Badge tone={i.status === 'paid' ? 'good' : i.status === 'overdue' ? 'bad' : i.status === 'part_paid' ? 'warn' : 'neutral'}>{i.status === 'part_paid' ? `${kes(i.total_paid)} paid` : i.status}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}

      {!!data.repayments.length && (
        <>
          <SectionTitle>Payments</SectionTitle>
          <Card className="divide-y divide-line">
            {data.repayments.map((r: any) => (
              <div key={r.id} className="px-4 py-3">
                <div className="flex justify-between"><p className="font-semibold tabular">{kes(r.amount, { decimals: true })}</p><p className="text-caption text-ink-2">{dateTime(r.created_at)}</p></div>
                <p className="text-caption text-ink-2">{r.source === 'savings_offset' ? 'From savings (consented offset)' : 'M-Pesa'} · penalties {kes(r.penalty_part, { decimals: true })} → interest {kes(r.interest_part, { decimals: true })} → principal {kes(r.principal_part, { decimals: true })}</p>
              </div>
            ))}
          </Card>
        </>
      )}
      <RepaySheet open={repay} loanId={l.id} owed={owed} arrears={t?.arrears ?? 0} onClose={() => setRepay(false)} onCheckout={(c) => { setRepay(false); setCheckout(c); }} />
      <StkSheet checkout={checkout} onClose={() => setCheckout(null)} title="Repay with M-Pesa" />
    </div>
  );
}

function RepaySheet({ open, loanId, owed, arrears, onClose, onCheckout }: { open: boolean; loanId: string; owed: number; arrears: number; onClose: () => void; onCheckout: (c: Checkout) => void }) {
  const [amount, setAmount] = useState('');
  const { busy, error, run } = useAction();
  useEffect(() => { if (open) setAmount(String(Math.ceil((arrears || Math.min(owed, owed)) / 100))); }, [open]); // eslint-disable-line
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run(() => post(`/api/loans/${loanId}/repay`, { amount: Number(amount) }));
    if (r) onCheckout(r.checkout);
  };
  return (
    <Sheet open={open} onClose={onClose} title="Repay loan">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Amount" hint={`You owe ${kes(owed, { decimals: true })} in total${arrears ? `, of which ${kes(arrears, { decimals: true })} is overdue` : ''}. Payments go to penalties first, then interest, then principal.`}>
          {(id) => <Input id={id} prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />}
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" block size="lg" variant="mpesa" loading={busy}>Pay with M-Pesa</Button>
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
  const [term, setTerm] = useState('3');
  const [purpose, setPurpose] = useState('');
  const [consent, setConsent] = useState(false);
  const [debounced, setDebounced] = useState({ amount: '', term: '3' });
  useEffect(() => {
    const t = setTimeout(() => setDebounced({ amount, term }), 350);
    return () => clearTimeout(t);
  }, [amount, term]);
  const quote = useQuery<any, Error>({
    queryKey: ['quote', id, debounced],
    queryFn: () => get(`/api/groups/${id}/loans/quote?amount=${debounced.amount}&term=${debounced.term}`),
    enabled: Number(debounced.amount) >= 100 && Number(debounced.term) >= 1,
    retry: false,
  });
  const { busy, error, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run(() => post(`/api/groups/${id}/loans`, { amount: Number(amount), termMonths: Number(term), purpose, offsetConsent: consent }));
    if (r) {
      refresh();
      nav(`/loans/${r.id}`);
    }
  };
  const g = group.data;
  return (
    <div>
      <Link to={`/groups/${id}?tab=loans`} className="text-sm font-semibold text-brand-600">← {g?.group.name ?? 'Group'}</Link>
      <h1 className="mt-2 text-2xl font-bold tracking-tight">Apply for a loan</h1>
      {g && <p className="mt-1 text-ink-2">{pct(g.loanRules.annual_rate_bps)} a year, {g.loanRules.method === 'flat' ? 'flat' : 'on the reducing balance'}, up to {g.loanRules.max_term_months} months.</p>}
      <form onSubmit={submit} className="mt-5 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount">{(fid) => <Input id={fid} prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />}</Field>
          <Field label="Months">{(fid) => <Input id={fid} inputMode="numeric" value={term} onChange={(e) => setTerm(e.target.value.replace(/\D/g, ''))} required />}</Field>
        </div>
        <Field label="What is it for?">{(fid) => <Input id={fid} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="Stock for my shop" required />}</Field>

        {quote.data && (
          <Card className="p-4">
            <p className="font-semibold">Eligibility</p>
            <ul className="mt-2 space-y-1.5 text-sm">
              {quote.data.checks.map((c: any) => (
                <li key={c.rule} className="flex gap-2">
                  {c.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-pos-700" aria-label="Passed" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-neg-700" aria-label="Failed" />}
                  <span className={c.ok ? 'text-ink-2' : 'font-medium text-neg-700'}>{c.ok ? c.message.split('.')[0].replace('must be', 'is').replace("You have a loan more than 30 days overdue", 'No loans 30+ days overdue').replace('You already have a loan in progress or outstanding in this group', 'No other loan in this group') : c.message}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-caption text-ink-2">Most you can borrow now: {kes(quote.data.lendable)} (50% of the group's free balance, less loans already out).</p>
            {quote.data.eligible && (
              <div className="mt-3 border-t border-line pt-3">
                <div className="grid grid-cols-3 gap-3">
                  <Stat label="Monthly" value={kes(quote.data.schedule[0].principal_due + quote.data.schedule[0].interest_due)} sub="first instalment" />
                  <Stat label="Interest" value={kes(quote.data.totalInterest)} />
                  <Stat label="Total" value={kes(quote.data.totalRepayable)} />
                </div>
              </div>
            )}
          </Card>
        )}
        {quote.error && <Alert>{quote.error.message}</Alert>}

        <label className="flex items-start gap-3 rounded-md bg-sunken p-4 text-sm">
          <input type="checkbox" className="mt-0.5 h-5 w-5 accent-brand-700" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>If this loan is more than 30 days overdue, I agree that the overdue amount may be taken from my WalletPro savings. <span className="text-ink-2">(Optional — it's only ever done if you tick this.)</span></span>
        </label>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" block size="lg" loading={busy} disabled={!quote.data?.eligible}>Send to members for a vote</Button>
      </form>
    </div>
  );
}
