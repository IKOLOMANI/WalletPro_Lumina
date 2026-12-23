import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, HandCoins } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError, get, post } from '@/lib/api';
import { date, dateTime, formatAmountInput, kes } from '@/lib/format';
import { useToast } from '@/lib/hooks';
import { useP2pConfig, useP2pLoans, useP2pOffers, type P2pLoan, type P2pOffer } from '@/lib/p2p';
import { useSelectedWalletId, useWallets } from '@/lib/wallet';
import { Alert, Avatar, Badge, Button, Card, EmptyState, ErrorState, Field, Input, ListItem, Sheet, Skeleton, cx } from '@/components/ui';
import { LendSheet, QuoteCard } from '@/components/LendSheet';
import { PasscodeField } from '@/components/WalletSheets';
import type { Tone } from '@/components/ui';

// p2p-lend.md flows B and "after acceptance": the borrower's offer screen, the loan, repaying and reminders.

const money = (c: number) => kes(c, { decimals: c % 100 !== 0 });
const OFFER: Record<P2pOffer['status'], { label: string; tone: Tone }> = {
  offered: { label: 'Waiting for a reply', tone: 'warn' },
  accepted: { label: 'Accepted', tone: 'good' },
  declined: { label: 'Declined', tone: 'bad' },
  expired: { label: 'Expired', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};
const LOAN_TONE: Record<P2pLoan['displayStatus'], Tone> = { Active: 'brand', 'Due soon': 'warn', Overdue: 'bad', Repaid: 'good' };

function Back({ title }: { title: string }) {
  const nav = useNavigate();
  return (
    <header className="-mx-4 mb-2 flex items-center gap-1 px-2 lg:mx-0 lg:px-0">
      <button type="button" onClick={() => (history.length > 1 ? nav(-1) : nav('/loans'))} className="grid h-12 w-12 place-items-center rounded-full hover:bg-sunken" aria-label="Back"><ArrowLeft className="h-6 w-6" strokeWidth={1.75} /></button>
      <h1 className="text-heading">{title}</h1>
    </header>
  );
}

/** Peer loans on the Loans page: lend, offers waiting on me, loans I took and gave. Hidden when lending is off. */
export function PeerLoans({ enabled }: { enabled: boolean }) {
  const [lend, setLend] = useState(false);
  const received = useP2pOffers('borrower', 'offered', enabled);
  const sent = useP2pOffers('lender', 'offered', enabled);
  const taken = useP2pLoans('taken', enabled);
  const given = useP2pLoans('given', enabled);
  if (!enabled) return null;
  const empty = !received.data?.offers.length && !sent.data?.offers.length && !taken.data?.loans.length && !given.data?.loans.length;
  const loanRow = (l: P2pLoan) => (
    <li key={l.id}>
      <ListItem to={`/p2p/loans/${l.id}`} leading={<Avatar name={l.counterparty.name} />} title={l.counterparty.name} meta={l.status === 'repaid' ? 'Repaid' : l.nextPayment ? `${money(l.remaining)} left · next ${date(l.nextPayment.dueDate)}` : money(l.remaining)} trailing={<Badge tone={LOAN_TONE[l.displayStatus]}>{l.displayStatus}</Badge>} />
    </li>
  );
  return (
    <section className="mt-6" aria-label="Loans between members">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-heading">Loans between members</h2>
        <Button size="sm" variant="secondary" onClick={() => setLend(true)}><HandCoins className="h-4 w-4" aria-hidden /> Lend</Button>
      </div>
      {empty ? (
        <Card><EmptyState icon={<HandCoins />} title="No loans between members yet">You haven't lent to anyone yet. Lend sets your own rate and period.</EmptyState></Card>
      ) : (
        <div className="space-y-4">
          {!!received.data?.offers.length && (
            <Card><ul className="divide-y divide-line" aria-label="Offers for you">{received.data.offers.map((o) => <li key={o.id}><ListItem to={`/p2p/offers/${o.id}`} leading={<Avatar name={o.lender.name} />} title={`${o.lender.name} offered you ${money(o.amount)}`} meta={`Reply before ${dateTime(o.expiresAt)}`} trailing={<Badge tone="warn">Needs you</Badge>} /></li>)}</ul></Card>
          )}
          {!!sent.data?.offers.length && (
            <Card><ul className="divide-y divide-line" aria-label="Offers you sent">{sent.data.offers.map((o) => <li key={o.id}><ListItem to={`/p2p/offers/${o.id}`} leading={<Avatar name={o.borrower.name} />} title={`Offer to ${o.borrower.name}`} meta={`${money(o.amount)} · waiting for a reply`} trailing={<Badge tone="warn">Waiting</Badge>} /></li>)}</ul></Card>
          )}
          {!!taken.data?.loans.length && <Card><h3 className="px-4 pt-4 text-small font-semibold text-ink-2">Loans you took</h3><ul className="divide-y divide-line">{taken.data.loans.map(loanRow)}</ul></Card>}
          {!!given.data?.loans.length && <Card><h3 className="px-4 pt-4 text-small font-semibold text-ink-2">Loans you gave</h3><ul className="divide-y divide-line">{given.data.loans.map(loanRow)}</ul></Card>}
        </div>
      )}
      <LendSheet open={lend} onClose={() => setLend(false)} />
    </section>
  );
}

// ---------------------------------------------------------------- the offer

export function OfferPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<{ offer: P2pOffer }, Error>({ queryKey: ['p2p-offer', id], queryFn: () => get(`/api/p2p/offers/${id}`) });
  const [consent, setConsent] = useState(false);
  const [step, setStep] = useState<'view' | 'passcode'>('view');
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [passcode, setPasscode] = useState('');
  const [passErr, setPassErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const o = data?.offer;
  const notFinal = useP2pConfig().data?.final === false;

  const accept = async (code: string) => {
    if (code.length !== 4 || busy) return;
    setBusy('accept'); setPassErr(null);
    try {
      const r = await post(`/api/p2p/offers/${id}/accept`, { consent: true, passcode: code });
      setDone(r.message ?? `${money(o!.amount)} is in your Main wallet.`);
      qc.invalidateQueries();
    } catch (e) {
      setPasscode('');
      const err = e as ApiError;
      if (err.code === 'WRONG_PASSCODE' || err.code === 'PASSCODE_LOCKED') setPassErr(err.message);
      else { toast(err.message, 'bad'); setStep('view'); qc.invalidateQueries(); }
    } finally { setBusy(null); }
  };
  const act = async (what: 'decline' | 'withdraw') => {
    setBusy(what);
    try {
      await post(`/api/p2p/offers/${id}/${what}`, what === 'decline' ? { reason: reason.trim() || undefined } : {});
      toast(what === 'decline' ? 'Offer declined' : 'Offer withdrawn. Your money is released.', 'brand');
      setDeclining(false);
      qc.invalidateQueries();
      nav('/loans');
    } catch (e) { toast((e as Error).message, 'bad'); } finally { setBusy(null); }
  };

  return (
    <div>
      <Back title={o?.role === 'lender' ? 'Your loan offer' : 'Loan offer'} />
      {isPending ? <Card className="p-5" role="status" aria-label="Loading"><Skeleton className="h-8 w-40" /><Skeleton className="mt-4 h-24 w-full" /></Card>
        : isError ? <Card><ErrorState title="We couldn't load this offer" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>
        : done ? (
          <Card className="space-y-4 p-6 text-center" role="status">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-pos-50 text-pos-700"><Check className="h-7 w-7" aria-hidden /></div>
            <p className="text-heading">{done}</p>
            {o!.loanId && <Button block size="lg" onClick={() => nav(`/p2p/loans/${o!.loanId}`)}>See the repayment schedule</Button>}
          </Card>
        ) : (
          <Card className="space-y-4 p-5">
            <div className="flex items-center gap-3">
              <Avatar name={o!.role === 'lender' ? o!.borrower.name : o!.lender.name} />
              <div className="min-w-0 flex-1"><p className="break-words font-semibold">{o!.role === 'lender' ? `To ${o!.borrower.name}` : o!.lender.name}</p><p className="text-caption text-ink-2">Offered {dateTime(o!.createdAt)}</p></div>
            </div>
            <div><Badge tone={OFFER[o!.status].tone}>{OFFER[o!.status].label}</Badge></div>
            <p className="text-money-lg font-extrabold">{money(o!.amount)}</p>
            <p className="text-small text-ink-2"><strong className="text-ink">{o!.terms.inWords}</strong></p>
            {o!.note && <p className="rounded-md bg-sunken px-4 py-3 text-small">“{o!.note}”</p>}
            <div>
              <p className="mb-2 text-small text-ink-2">Total to repay</p>
              <p className="text-money-md font-extrabold">{money(o!.disclosure.totalToRepay)}</p>
              <p className="text-small text-ink-2">Total interest {money(o!.disclosure.totalInterest)}</p>
            </div>
            <QuoteCard q={o!.disclosure} compact />
            {o!.disclosure.lateFee && <p className="text-small text-ink-2">{o!.disclosure.lateFee}</p>}
            <p className="text-caption text-ink-3">Dates count from the day the loan is accepted. These terms are set by the lender{notFinal ? ', within limits that are not final' : ''}.</p>
            {o!.status === 'declined' && o!.declineReason && <p className="text-small text-ink-2">Reason: “{o!.declineReason}”</p>}

            {o!.status === 'offered' && o!.role === 'borrower' && step === 'view' && (
              <div className="space-y-3">
                <label className="flex min-h-12 items-start gap-3 rounded-md bg-sunken p-3 text-small">
                  <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" />
                  <span>I've read the terms and agree to repay on these dates.</span>
                </label>
                <p className="text-small text-ink-2">The money goes to your Main wallet.</p>
                <Button block size="lg" disabled={!consent} onClick={() => { setPasscode(''); setPassErr(null); setStep('passcode'); }}>Accept loan</Button>
                <Button block variant="danger-ghost" onClick={() => setDeclining(true)}>Decline</Button>
                <p className="text-center text-caption text-ink-3">Reply before {dateTime(o!.expiresAt)}</p>
              </div>
            )}
            {o!.status === 'offered' && o!.role === 'borrower' && step === 'passcode' && (
              <form onSubmit={(e) => { e.preventDefault(); accept(passcode); }} className="space-y-4">
                <p className="text-heading">Enter your passcode to accept {money(o!.amount)}</p>
                <PasscodeField value={passcode} onChange={(v) => { setPasscode(v); setPassErr(null); if (v.length === 4) accept(v); }} error={passErr} />
                <Button type="submit" block size="lg" loading={busy === 'accept'} disabled={passcode.length !== 4}>Accept loan</Button>
                <Button type="button" variant="ghost" block onClick={() => setStep('view')} disabled={busy === 'accept'}>Back</Button>
              </form>
            )}
            {o!.status === 'offered' && o!.role === 'lender' && (
              <div className="space-y-3">
                <p className="rounded-md bg-gold-50 px-4 py-3 text-small text-gold-800">{money(o!.amount)} is on hold in your wallet until {o!.borrower.name} replies or the offer expires on {dateTime(o!.expiresAt)}.</p>
                <Button block variant="secondary" loading={busy === 'withdraw'} onClick={() => act('withdraw')}>Withdraw offer</Button>
              </div>
            )}
            {o!.status === 'accepted' && o!.loanId && <Button block variant="secondary" onClick={() => nav(`/p2p/loans/${o!.loanId}`)}>Open the loan</Button>}
          </Card>
        )}
      <Sheet open={declining} onClose={() => setDeclining(false)} title="Decline this offer?" caption={o ? `${money(o.amount)} from ${o.lender.name}` : undefined}>
        <form onSubmit={(e) => { e.preventDefault(); act('decline'); }} className="space-y-4">
          <Field label="Reason (optional)" hint="The lender will see this.">{(fid, aria) => <Input {...aria} id={fid} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />}</Field>
          <div className="grid grid-cols-2 gap-3"><Button type="button" variant="ghost" onClick={() => setDeclining(false)}>Keep it</Button><Button type="submit" variant="danger" loading={busy === 'decline'}>Decline offer</Button></div>
        </form>
      </Sheet>
    </div>
  );
}

// ---------------------------------------------------------------- the loan

export function P2pLoanPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<{ loan: P2pLoan }, Error>({ queryKey: ['p2p-loan', id], queryFn: () => get(`/api/p2p/loans/${id}`) });
  const [repay, setRepay] = useState(false);
  const [busy, setBusy] = useState(false);
  const l = data?.loan;
  const remind = async () => {
    setBusy(true);
    try { await post(`/api/p2p/loans/${id}/remind`, {}); toast(`Reminder sent to ${l!.counterparty.name}`, 'good'); } catch (e) { toast((e as Error).message, 'bad'); } finally { setBusy(false); }
  };
  return (
    <div>
      <Back title="Loan" />
      {isPending ? <Card className="p-5" role="status" aria-label="Loading"><Skeleton className="h-8 w-40" /><Skeleton className="mt-4 h-24 w-full" /></Card>
        : isError ? <Card><ErrorState title="We couldn't load this loan" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>
        : (
          <Card className="space-y-4 p-5">
            <div className="flex items-center gap-3">
              <Avatar name={l!.counterparty.name} />
              <div className="min-w-0 flex-1"><p className="break-words font-semibold">{l!.role === 'borrower' ? `From ${l!.counterparty.name}` : `To ${l!.counterparty.name}`}</p><p className="text-caption text-ink-2">{l!.role === 'borrower' ? 'You took this loan' : 'You gave this loan'}</p></div>
              <Badge tone={LOAN_TONE[l!.displayStatus]}>{l!.displayStatus}</Badge>
            </div>
            {l!.overdueSince && <Alert>{money(l!.owedNow)} overdue since {date(l!.overdueSince)}.</Alert>}
            <div className="grid grid-cols-2 gap-3 text-small">
              <div className="rounded-md bg-sunken p-3"><p className="text-ink-2">Still to repay</p><p className="text-money-md font-extrabold">{money(l!.remaining)}</p></div>
              <div className="rounded-md bg-sunken p-3"><p className="text-ink-2">{l!.nextPayment ? 'Next payment' : 'Total repaid'}</p><p className="text-money-md font-extrabold">{l!.nextPayment ? money(l!.nextPayment.amount) : money(l!.totalToRepay)}</p>{l!.nextPayment && <p className="text-caption text-ink-2">{date(l!.nextPayment.dueDate)}</p>}</div>
            </div>
            <p className="text-small text-ink-2">{money(l!.principal)} lent · total to repay {money(l!.totalToRepay)} (interest {money(l!.totalInterest)})</p>
            <section aria-label="Schedule">
              <h2 className="mb-2 text-heading">Schedule</h2>
              <ul className="divide-y divide-line rounded-md bg-sunken">
                {l!.schedule.map((s) => (
                  <li key={s.n} className="flex items-center justify-between gap-3 px-4 py-3 text-small">
                    <span>{date(s.dueDate)}</span>
                    <span className="flex items-center gap-2"><strong>{money(s.amount + s.lateFee)}</strong><Badge tone={s.status === 'paid' ? 'good' : s.status === 'overdue' ? 'bad' : s.status === 'due_soon' ? 'warn' : 'neutral'}>{s.status === 'paid' ? 'Paid' : s.status === 'overdue' ? 'Overdue' : s.status === 'due_soon' ? 'Due soon' : 'Upcoming'}</Badge></span>
                  </li>
                ))}
              </ul>
            </section>
            {!!l!.payments.length && (
              <section aria-label="Payments"><h2 className="mb-2 text-heading">Payments</h2><ul className="space-y-1 text-small">{l!.payments.map((p) => <li key={p.id} className="flex justify-between gap-3"><span className="text-ink-2">{dateTime(p.at)}</span><strong>{money(p.amount)}</strong></li>)}</ul></section>
            )}
            {l!.status !== 'repaid' && l!.role === 'borrower' && <Button block size="lg" onClick={() => setRepay(true)}>Repay</Button>}
            {l!.status !== 'repaid' && l!.role === 'lender' && <Button block variant="secondary" loading={busy} onClick={remind}>Send reminder</Button>}
          </Card>
        )}
      {l && <RepayP2pSheet open={repay} loan={l} onClose={() => setRepay(false)} onDone={() => { qc.invalidateQueries(); }} />}
    </div>
  );
}

function RepayP2pSheet({ open, loan, onClose, onDone }: { open: boolean; loan: P2pLoan; onClose: () => void; onDone: () => void }) {
  const wallets = useWallets().data?.wallets ?? [];
  const selected = useSelectedWalletId();
  const from = wallets.find((w) => w.id === selected) ?? wallets.find((w) => w.isMain) ?? wallets[0];
  const [amount, setAmount] = useState('');
  const [step, setStep] = useState<'amount' | 'passcode' | 'result'>('amount');
  const [passcode, setPasscode] = useState('');
  const [passErr, setPassErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const key = useRef(`repay-${crypto.randomUUID()}`);
  useEffect(() => {
    if (!open) return;
    setAmount(formatAmountInput(String((loan.nextPayment?.amount ?? loan.remaining) / 100)));
    setStep('amount'); setPasscode(''); setPassErr(null); setFailed(null);
    key.current = `repay-${crypto.randomUUID()}`;
  }, [open, loan.nextPayment?.amount, loan.remaining]);
  const cents = Math.round(Number(amount.replace(/,/g, '')) * 100);
  const problem = !(cents > 0) ? null : cents > loan.remaining ? `You only owe ${money(loan.remaining)}.` : from && cents > from.available ? `You have ${money(from.available)} in ${from.isMain ? 'Main' : from.name}.` : null;
  const pay = async (code: string) => {
    if (code.length !== 4 || busy) return;
    setBusy(true); setPassErr(null);
    try {
      await post(`/api/p2p/loans/${loan.id}/repay`, { amount: cents / 100, fromWalletId: from?.id, passcode: code, idempotencyKey: key.current });
      onDone();
      setStep('result');
    } catch (e) {
      setPasscode('');
      const err = e as ApiError;
      if (err.code === 'WRONG_PASSCODE' || err.code === 'PASSCODE_LOCKED') setPassErr(err.message);
      else { setFailed(err.message); setStep('result'); }
    } finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Repay loan" caption={`To ${loan.counterparty.name}`}>
      {step === 'amount' && (
        <form onSubmit={(e) => { e.preventDefault(); if (cents > 0 && !problem) setStep('passcode'); }} className="space-y-4">
          <Field label="Amount" error={problem} hint={`Still to repay ${money(loan.remaining)}${loan.nextPayment ? ` · next payment ${money(loan.nextPayment.amount)}` : ''}. Part payments are fine.`}>
            {(id, aria) => <Input {...aria} id={id} prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(formatAmountInput(e.target.value))} className="!text-2xl font-extrabold" autoFocus required />}
          </Field>
          {from && <p className="text-small text-ink-2">From {from.isMain ? 'Main wallet' : from.name} · {money(from.available)} available</p>}
          <Button type="submit" block size="lg" disabled={!(cents > 0) || !!problem}>Continue</Button>
        </form>
      )}
      {step === 'passcode' && (
        <form onSubmit={(e) => { e.preventDefault(); pay(passcode); }} className="space-y-4">
          <p className="text-heading">Enter your passcode to repay {money(cents)}</p>
          <PasscodeField value={passcode} onChange={(v) => { setPasscode(v); setPassErr(null); if (v.length === 4) pay(v); }} error={passErr} />
          <Button type="submit" block size="lg" loading={busy} disabled={passcode.length !== 4}>Repay {money(cents)}</Button>
          <Button type="button" variant="ghost" block onClick={() => setStep('amount')} disabled={busy}>Back</Button>
        </form>
      )}
      {step === 'result' && (
        <div className="space-y-4 text-center" role="status">
          {failed ? <><p className="text-heading">That didn't go through</p><p className="text-small text-ink-2">{failed} No money was taken.</p><Button block size="lg" onClick={() => setStep('passcode')}>Try again</Button></> : <>
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-pos-50 text-pos-700"><Check className="h-7 w-7" aria-hidden /></div>
            <p className="text-heading">{money(cents)} paid to {loan.counterparty.name}</p><Button block size="lg" onClick={onClose}>Done</Button></>}
        </div>
      )}
    </Sheet>
  );
}
