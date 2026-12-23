import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiError, get, post } from '@/lib/api';
import { date, formatAmountInput, kes } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import { useP2pConfig, type P2pOffer, type ScheduleRow } from '@/lib/p2p';
import { useSelectedWalletId, useWallets } from '@/lib/wallet';
import { Alert, Avatar, Button, Field, Input, Sheet, cx } from '@/components/ui';
import { PasscodeField } from '@/components/WalletSheets';

// p2p-lend.md Flow A: lend to a member on your own terms. Limits come from /api/p2p/config.

const money = (c: number) => kes(c, { decimals: c % 100 !== 0 });
type Person = { id: string; name: string; maskedPhone: string; canReceive: boolean };
type Quote = { totalInterest: number; totalToRepay: number; effectiveAnnualPct: number | null; schedule: ScheduleRow[]; scheduleIfAcceptedOn: string };
type Step = 'who' | 'terms' | 'review' | 'passcode' | 'sent';

export function LendSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const cfg = useP2pConfig().data;
  const lim = cfg?.limits;
  const wallets = useWallets().data?.wallets ?? [];
  const selected = useSelectedWalletId();
  const [step, setStep] = useState<Step>('who');
  const [q, setQ] = useState('');
  const [to, setTo] = useState<Person | null>(null);
  const [amount, setAmount] = useState('');
  const [rate, setRate] = useState('');
  const [count, setCount] = useState('2');
  const [unit, setUnit] = useState<'months' | 'weeks'>('months');
  const [repayment, setRepayment] = useState<'single' | 'instalments'>('instalments');
  const [note, setNote] = useState('');
  const [passcode, setPasscode] = useState('');
  const [passErr, setPassErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [offer, setOffer] = useState<P2pOffer | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const key = useRef(`lend-${crypto.randomUUID()}`);
  const { setError } = useAction();

  useEffect(() => {
    if (!open) return;
    setStep('who'); setQ(''); setTo(null); setAmount(''); setRate(''); setCount('2'); setUnit('months'); setRepayment('instalments'); setNote('');
    setPasscode(''); setPassErr(null); setOffer(null); setFailed(null); setError(null);
    key.current = `lend-${crypto.randomUUID()}`;
  }, [open, setError]);

  const term = q.trim();
  const search = useQuery<{ people: Person[]; notRegistered?: boolean }>({ queryKey: ['people-search', term], queryFn: () => get(`/api/people/search?q=${encodeURIComponent(term)}`), enabled: open && step === 'who' && term.length >= 2 });
  const from = wallets.find((w) => w.id === selected) ?? wallets.find((w) => w.isMain) ?? wallets[0];

  const value = Number(amount.replace(/,/g, ''));
  const cents = Math.round(value * 100);
  const rateN = rate === '' ? NaN : Number(rate);
  const countN = Number(count);
  const maxTerm = lim ? (unit === 'months' ? lim.maxTermMonths : lim.maxTermWeeks) : 0;
  const problem = !lim ? null
    : value > 0 && cents < lim.minAmount ? `The smallest loan is ${money(lim.minAmount)}.`
    : value > 0 && cents > lim.maxAmount ? `The largest loan is ${money(lim.maxAmount)}.`
    : from && value > 0 && cents > from.available ? `You have ${money(from.available)} available in ${from.isMain ? 'Main' : from.name}.`
    : null;
  const rateProblem = lim && Number.isFinite(rateN) && (rateN < 0 || rateN > lim.maxRatePct) ? `Between 0% and ${lim.maxRatePct}% for the whole period.` : null;
  const termProblem = lim && countN > maxTerm ? `Up to ${maxTerm} ${unit}.` : null;
  const termsOk = value > 0 && !problem && Number.isFinite(rateN) && !rateProblem && countN >= 1 && !termProblem;
  const body = { amount: value, ratePct: rateN, termCount: countN, termUnit: unit, repayment };
  const quote = useQuery<Quote>({ queryKey: ['p2p-quote', body], queryFn: () => post('/api/p2p/quote', body), enabled: open && step === 'terms' && termsOk, retry: false });

  const submit = async (code: string) => {
    if (code.length !== 4 || sending) return;
    setSending(true);
    setPassErr(null);
    try {
      const r = await post<{ offer: P2pOffer }>('/api/p2p/offers', { ...body, toUserId: to!.id, fromWalletId: from?.id, note: note.trim() || undefined, passcode: code, idempotencyKey: key.current });
      setOffer(r.offer);
      qc.invalidateQueries();
      setStep('sent');
    } catch (e) {
      setPasscode('');
      const err = e as ApiError;
      if (err.code === 'WRONG_PASSCODE' || err.code === 'PASSCODE_LOCKED') setPassErr(err.message);
      else { setFailed(err.message ?? 'Something went wrong.'); setStep('sent'); }
    } finally {
      setSending(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title={step === 'sent' ? (offer ? 'Offer sent' : 'Not sent') : 'Lend to a member'} caption={to && step !== 'who' && step !== 'sent' ? `To ${to.name}` : undefined}>
      {step === 'who' && (
        <div className="space-y-4">
          <Field label="Name or phone number" hint="They must be a verified member.">
            {(id, aria) => (
              <div className="relative">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-3" aria-hidden />
                <Input {...aria} id={id} value={q} onChange={(e) => setQ(e.target.value)} className="!pl-12" autoComplete="off" />
              </div>
            )}
          </Field>
          {term.length >= 2 && (search.isPending ? <p className="text-small text-ink-2" role="status">Searching…</p> : search.data?.notRegistered ? <p className="rounded-md bg-sunken px-4 py-3 text-small text-ink-2">That number isn't on WalletPro Lumina yet.</p> : search.data?.people.length ? (
            <ul className="space-y-2" aria-label="Members">
              {search.data.people.map((p) => (
                <li key={p.id}>
                  <button type="button" disabled={!p.canReceive} onClick={() => { setTo(p); setStep('terms'); }} className="flex min-h-14 w-full items-center gap-3 rounded-md bg-surface px-3 text-left ring-1 ring-line disabled:opacity-60">
                    <Avatar name={p.name} /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.name}</span><span className="block text-caption text-ink-2">{p.canReceive ? p.maskedPhone : "Hasn't finished verifying their identity."}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="text-small text-ink-2">No members match “{term}”. Try a phone number.</p>)}
        </div>
      )}

      {step === 'terms' && (
        <form onSubmit={(e) => { e.preventDefault(); if (termsOk && quote.data) setStep('review'); }} className="space-y-4">
          <Field label="Amount" error={problem} hint={lim ? `Between ${money(lim.minAmount)} and ${money(lim.maxAmount)}${from ? ` · ${money(from.available)} available` : ''}` : undefined}>
            {(id, aria) => <Input {...aria} id={id} prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(formatAmountInput(e.target.value))} className="!text-2xl font-extrabold" autoFocus required />}
          </Field>
          <Field label="Interest rate (%) for the whole period" error={rateProblem} hint={lim ? `Between 0% and ${lim.maxRatePct}%. Flat: KES 5,000 at 5% repays KES 5,250.` : undefined}>
            {(id, aria) => <Input {...aria} id={id} inputMode="decimal" placeholder="5" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ''))} required />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Repay over" error={termProblem}>
              {(id, aria) => <Input {...aria} id={id} inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, '').slice(0, 3))} required />}
            </Field>
            <div role="radiogroup" aria-label="Period unit" className="mt-6 flex gap-1 rounded-md bg-sunken p-1">
              {(['months', 'weeks'] as const).map((u) => <button key={u} type="button" role="radio" aria-checked={unit === u} onClick={() => setUnit(u)} className={cx('min-h-11 flex-1 rounded-[10px] text-small font-semibold capitalize', unit === u ? 'bg-surface text-ink shadow-e1' : 'text-ink-2')}>{u}</button>)}
            </div>
          </div>
          <div role="radiogroup" aria-label="Repayments" className="flex gap-1 rounded-md bg-sunken p-1">
            {(lim?.repayments ?? ['single', 'instalments']).map((r) => <button key={r} type="button" role="radio" aria-checked={repayment === r} onClick={() => setRepayment(r)} className={cx('min-h-11 flex-1 rounded-[10px] px-2 text-small font-semibold', repayment === r ? 'bg-surface text-ink shadow-e1' : 'text-ink-2')}>{r === 'single' ? 'One payment at the end' : unit === 'months' ? 'Monthly instalments' : 'Weekly instalments'}</button>)}
          </div>
          <Field label="Note (optional)" hint="The borrower sees this.">{(id, aria) => <Input {...aria} id={id} value={note} onChange={(e) => setNote(e.target.value.slice(0, 120))} maxLength={120} />}</Field>
          {termsOk && quote.data && <QuoteCard q={quote.data} />}
          {termsOk && quote.isError && <Alert>{(quote.error as Error).message}</Alert>}
          <Button type="submit" block size="lg" disabled={!termsOk || !quote.data}>Review offer</Button>
        </form>
      )}

      {step === 'review' && quote.data && to && (
        <div className="space-y-4">
          <p className="text-heading">You're offering {money(cents)} to {to.name}</p>
          <dl className="divide-y divide-line rounded-md bg-sunken text-small">
            <Row k="Rate">{rateN}% for {countN} {unit}, repaid {repayment === 'single' ? 'in one payment at the end' : unit === 'months' ? 'monthly' : 'weekly'}</Row>
            <Row k="Total to repay"><strong>{money(quote.data.totalToRepay)}</strong> (interest {money(quote.data.totalInterest)})</Row>
            <Row k="From">{from?.isMain ? 'Main wallet' : from?.name}: {money(cents)} is held until they reply</Row>
            <Row k="Offer expires">{lim ? `after ${lim.offerExpiryHours} hours` : 'if not answered'}</Row>
          </dl>
          <QuoteCard q={quote.data} compact />
          <Button block size="lg" onClick={() => { setPasscode(''); setPassErr(null); setStep('passcode'); }}>Send loan offer</Button>
          <Button variant="ghost" block onClick={() => setStep('terms')}>Back</Button>
        </div>
      )}

      {step === 'passcode' && (
        <form onSubmit={(e) => { e.preventDefault(); submit(passcode); }} className="space-y-4">
          <p className="text-heading">Enter your passcode to offer {money(cents)} to {to?.name}</p>
          <PasscodeField value={passcode} onChange={(v) => { setPasscode(v); setPassErr(null); if (v.length === 4) submit(v); }} error={passErr} />
          <Button type="submit" block size="lg" loading={sending} disabled={passcode.length !== 4}>Send loan offer</Button>
          <Button type="button" variant="ghost" block onClick={() => setStep('review')} disabled={sending}>Back</Button>
        </form>
      )}

      {step === 'sent' && (
        <div className="space-y-4 text-center" role="status">
          {offer ? (
            <>
              <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-pos-50 text-pos-700"><Check className="h-7 w-7" aria-hidden /></div>
              <p className="text-heading">Offer sent to {offer.borrower.name}</p>
              <p className="text-small text-ink-2">We'll tell you when they reply. {money(offer.amount)} is on hold in your wallet until then. You can withdraw the offer until it's accepted.</p>
              <Button block size="lg" onClick={onClose}>Done</Button>
            </>
          ) : (
            <>
              <p className="text-heading">The offer wasn't sent</p>
              <p className="text-small text-ink-2">{failed} No money was held.</p>
              <Button block size="lg" onClick={() => { setFailed(null); setStep('terms'); }}>Back to the terms</Button>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-4 px-4 py-3"><dt className="shrink-0 text-ink-2">{k}</dt><dd className="min-w-0 text-right">{children}</dd></div>;
}

/** "They'll repay KES 10,600 in total: interest KES 600", then the schedule (shared by the lender and borrower views). */
export function QuoteCard({ q, compact }: { q: { totalInterest: number; totalToRepay: number; effectiveAnnualPct: number | null; schedule: ScheduleRow[] }; compact?: boolean }) {
  const notFinal = useP2pConfig().data?.final === false;
  return (
    <div className="rounded-md bg-brand-50 p-4" aria-label="Quote">
      {!compact && <p>They'll repay <strong className="text-money-md">{money(q.totalToRepay)}</strong> in total: interest <strong>{money(q.totalInterest)}</strong>.</p>}
      <ul className={cx('space-y-1 text-small', !compact && 'mt-3')} aria-label="Repayment schedule">
        {q.schedule.map((s) => <li key={s.n} className="flex justify-between gap-3"><span className="text-ink-2">{date(s.dueDate)}</span><span className="font-semibold">{money(s.amount)}</span></li>)}
      </ul>
      {q.effectiveAnnualPct != null && <p className="mt-3 text-caption text-ink-3">About {Math.round(q.effectiveAnnualPct)}% a year on a simple basis.{notFinal && ' These limits are not final.'}</p>}
    </div>
  );
}
