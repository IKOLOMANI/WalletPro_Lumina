import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, Copy, LifeBuoy, Share2, Smartphone, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, get, post } from '@/lib/api';
import { formatAmountInput, kes, maskedPhone, phone } from '@/lib/format';
import { useAction, useHealth, useMe, useToast } from '@/lib/hooks';
import { useWallet, type Withdrawal } from '@/lib/wallet';
import { StkSheet, type Checkout } from '@/components/Mpesa';
import { Badge, Button, Card, Field, Input, Select, Sheet, Tabs, cx } from '@/components/ui';

// SCRUM-104 sheets. Design: screens/wallet.md §2–3 (journey-7-wallet). API: Integrations'
// docs/api/my-wallet.md. Request amounts are KES numbers; response amounts are integer cents.

type Method = 'mpesa' | 'bank';
const amountOf = (s: string) => Number(s.replace(/,/g, ''));
const money = (c: number) => kes(c, { decimals: c % 100 !== 0 });

function refresh(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['wallet'] });
  qc.invalidateQueries({ queryKey: ['wallet-tx'] });
}

function MethodTabs({ value, onChange, label }: { value: Method; onChange: (m: Method) => void; label: string }) {
  return <Tabs label={label} value={value} onChange={(v) => onChange(v as Method)} items={[{ value: 'mpesa', label: 'M-Pesa' }, { value: 'bank', label: 'Bank' }]} />;
}

function QuickChip({ on, onClick, children }: { on?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className={cx('h-10 rounded-full px-4 text-small font-semibold shadow-e1', on ? 'bg-brand-800 text-white' : 'bg-surface text-ink-2 hover:text-ink')}>
      {children}
    </button>
  );
}

function AmountInput({ value, onChange, error, hint }: { value: string; onChange: (v: string) => void; error?: string | null; hint?: ReactNode }) {
  return (
    <Field label="Amount" error={error} hint={hint}>
      {(id, aria) => <Input {...aria} id={id} prefix="KES" inputMode="decimal" value={value} onChange={(e) => onChange(formatAmountInput(e.target.value))} className="!text-2xl font-extrabold" required autoFocus />}
    </Field>
  );
}

function Row({ label, children, strong }: { label: string; children: ReactNode; strong?: boolean }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-3 py-2">
      <span className="text-small text-ink-2">{label}</span>
      <span className={cx('min-w-0 break-words text-right', strong ? 'text-heading font-extrabold tabular' : 'font-semibold')}>{children}</span>
    </div>
  );
}

const SUPPORT = 'tel:+254718209018';

// ================================================================ Add money (wallet.md §2)

export function AddMoneySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [method, setMethod] = useState<Method>('mpesa');
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  useEffect(() => {
    if (open) setMethod('mpesa');
  }, [open]);
  return (
    <>
      {open && !checkout && (
        <Sheet open onClose={onClose} title="Add money" caption="To My wallet">
          <MethodTabs label="Add money with" value={method} onChange={setMethod} />
          <div className="mt-4">{method === 'mpesa' ? <MpesaDeposit onCheckout={setCheckout} /> : <BankDeposit />}</div>
        </Sheet>
      )}
      <StkSheet
        checkout={checkout}
        onClose={() => {
          setCheckout(null);
          onClose();
        }}
        onRetry={() => setCheckout(null)}
        title="Add money with M-Pesa"
        caption="To My wallet"
        successText={(a) => `${kes(a)} added to My wallet`}
      />
    </>
  );
}

function MpesaDeposit({ onCheckout }: { onCheckout: (c: Checkout) => void }) {
  const { data: me } = useMe();
  const [amount, setAmount] = useState('');
  const { busy, error, run, setError } = useAction();
  const value = amountOf(amount);
  const valid = Number.isFinite(value) && value >= 10;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return setError('The minimum is KES 10.');
    const r = await run(() => post<{ checkout: Checkout }>('/api/wallet/deposits/mpesa', { amount: value }));
    if (r) onCheckout(r.checkout);
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <AmountInput value={amount} onChange={(v) => { setAmount(v); setError(null); }} error={error} />
      <div className="flex flex-wrap gap-2">
        {[500, 1000, 5000].map((c) => <QuickChip key={c} on={value === c} onClick={() => setAmount(formatAmountInput(String(c)))}>{kes(c * 100)}</QuickChip>)}
      </div>
      <p className="flex items-center gap-2 text-small text-ink-2"><Smartphone className="h-4 w-4 shrink-0" aria-hidden />M-Pesa prompt to <strong className="text-ink">{phone(me?.user.phone)}</strong></p>
      <Button type="submit" block size="lg" variant="mpesa" loading={busy} disabled={!valid}>{valid ? `Pay ${kes(Math.round(value * 100))} with M-Pesa` : 'Pay with M-Pesa'}</Button>
    </form>
  );
}

/**
 * Pay-in details. `available: false` means the bank account isn't configured: show nothing to pay
 * to (never a guess). `demo: true` marks fake details that exist only in demo mode.
 * [API] Integrations' fix; an older response without these fields is treated as available, not demo.
 */
type BankDetails = { available?: boolean; demo?: boolean; bankName: string; accountName: string; accountNumber: string; branch?: string; swift?: string; reference: string; note?: string };

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function CopyRow({ label, value, reference }: { label: string; value: string; reference?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (await copyText(value)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };
  return (
    <div className={cx('flex min-h-14 items-center gap-3 px-4 py-2', reference && 'bg-gold-50')}>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-caption text-ink-3">{label}{reference && <Badge tone="warn">Required</Badge>}</p>
        <p className={cx('break-all font-semibold tabular', reference && 'text-heading font-extrabold')}>{value}</p>
      </div>
      <button type="button" onClick={copy} className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-brand-700 hover:bg-sunken" aria-label={copied ? `${label} copied` : `Copy ${label.toLowerCase()}`}>
        {copied ? <Check className="h-5 w-5" aria-hidden /> : <Copy className="h-5 w-5" aria-hidden />}
      </button>
    </div>
  );
}

function BankDeposit() {
  const toast = useToast();
  const { data: health } = useHealth();
  const details = useQuery<BankDetails>({ queryKey: ['wallet-bank-details'], queryFn: () => get('/api/wallet/deposits/bank'), retry: false });
  if (details.isPending) return <p className="py-6 text-center text-small text-ink-2" role="status">Loading bank details…</p>;
  if (details.error instanceof ApiError && details.error.code === 'bank_deposits_unavailable')
    return (
      <p className="rounded-md bg-surface-2 px-4 py-6 text-center text-small text-ink-2" role="status">
        Bank deposits aren't available yet. Add money with M-Pesa for now.
      </p>
    );
  if (details.isError)
    return (
      <div className="py-4 text-center" role="alert">
        <p className="text-small text-neg-700">We couldn't load the bank details. {details.error.message}</p>
        <Button variant="ghost" className="mt-2" onClick={() => details.refetch()}>Try again</Button>
      </div>
    );
  const d = details.data;
  if (d.available === false || !d.accountNumber) {
    return (
      <div className="rounded-md bg-sunken p-4 text-center" role="status">
        <p className="font-semibold">Bank deposits aren't available yet.</p>
        <p className="mt-1 text-small text-ink-2">Add money with M-Pesa for now.</p>
      </div>
    );
  }
  const ref = d.reference.replace(/(\d{4})(?=\d)/g, '$1 ');
  const all = [`Bank: ${d.bankName}${d.branch ? `, ${d.branch}` : ''}`, `Account name: ${d.accountName}`, `Account number: ${d.accountNumber}`, d.swift && `SWIFT: ${d.swift}`, `Reference: ${d.reference}`].filter(Boolean).join('\n');
  const canShare = typeof navigator !== 'undefined' && 'share' in navigator;
  return (
    <div className="space-y-4">
      {d.demo && <p role="note" className="rounded-md bg-gold-50 p-3 text-small font-semibold text-gold-800 ring-1 ring-gold-300">Demo details: don't send real money.</p>}
      <p className="text-small font-semibold">Pay from your bank app, internet banking or a branch to:</p>
      <Card className="divide-y divide-line overflow-hidden">
        <CopyRow label="Bank" value={d.bankName + (d.branch ? `, ${d.branch}` : '')} />
        <CopyRow label="Account name" value={d.accountName} />
        <CopyRow label="Account number" value={d.accountNumber} />
        {d.swift && <CopyRow label="SWIFT" value={d.swift} />}
        <CopyRow label="Reference" value={ref} reference />
      </Card>
      <p className="text-small text-ink-2"><strong className="text-ink">Always use your wallet number as the reference</strong>, or we can't match your money to your wallet. {(d.note ?? '').split(/(?<=\.)\s+/).filter((x) => x && !/reference/i.test(x)).join(' ') || "We'll send you an SMS when it lands."}</p>
      <div className="grid grid-cols-2 gap-3">
        <Button onClick={async () => toast((await copyText(all)) ? 'Bank details copied' : "Couldn't copy. The details are on screen.", 'brand')} className={canShare ? '' : 'col-span-2'}><Copy className="h-5 w-5" aria-hidden /> Copy all details</Button>
        {canShare && <Button variant="secondary" onClick={() => navigator.share({ title: 'Add money to my WalletPro wallet', text: all }).catch(() => undefined)}><Share2 className="h-5 w-5" aria-hidden /> Share</Button>}
      </div>
      {health?.demoMode && <DemoBankCredit reference={d.reference} />}
    </div>
  );
}

/** Demo only: simulate an incoming bank transfer (AT4). Credits once, then shows the success state. */
function DemoBankCredit({ reference }: { reference: string }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState('2,000');
  const [done, setDone] = useState<{ amount: number; transactionRef: string } | null>(null);
  const { busy, error, run } = useAction();
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run(() => post<{ amount: number; transactionRef: string }>('/api/demo/bank/credit', { amount: amountOf(amount) }));
    if (r) {
      setDone(r);
      refresh(qc);
    }
  };
  if (done)
    return (
      <div className="flex items-start gap-3 rounded-md bg-pos-50 p-3 text-small text-pos-700" role="status">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
        <span><strong>{money(done.amount)} from your bank is now in My wallet.</strong><br />Bank deposit · ref {done.transactionRef || reference}</span>
      </div>
    );
  return (
    <form onSubmit={send} className="rounded-md border border-dashed border-line p-3">
      <p className="mb-2 text-small font-semibold">Demo: simulate a bank deposit</p>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field label="Amount" error={error}>{(id, aria) => <Input {...aria} id={id} size="sm" prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(formatAmountInput(e.target.value))} />}</Field>
        </div>
        <Button type="submit" variant="secondary" loading={busy}>Simulate deposit</Button>
      </div>
    </form>
  );
}

// ================================================================ Withdraw (wallet.md §3)

/** 4 dots over a numeric input. [dedupe] Merge with Auth's PinDots once #34 lands. */
function PasscodeField({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string | null }) {
  return (
    <Field label="Passcode" error={error} hint="The 4 numbers you sign in with. Not your M-Pesa PIN.">
      {(id, aria) => (
        <div className="relative">
          <div className={cx('flex justify-center gap-4 rounded-md border-[1.5px] bg-surface py-4', error ? 'border-neg-500' : 'border-line')} aria-hidden>
            {[0, 1, 2, 3].map((i) => <span key={i} className={cx('h-4 w-4 rounded-full', i < value.length ? 'bg-brand-700' : 'border-2 border-n-300')} />)}
          </div>
          <input {...aria} id={id} type="password" inputMode="numeric" autoComplete="current-password" maxLength={4} value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))} className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0" autoFocus required />
          <span className="pointer-events-none absolute inset-0 rounded-md ring-brand-500/25 peer-focus:ring-4" aria-hidden />
        </div>
      )}
    </Field>
  );
}

// [API] Until Integrations ships a bank list endpoint; text only, no logos.
const BANKS = ['Absa', 'Co-operative Bank', 'DTB', 'Equity', 'Family Bank', 'I&M', 'KCB', 'NCBA', 'Stanbic', 'Standard Chartered'];

type Step = 'form' | 'review' | 'passcode' | 'result';

export function WithdrawSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const wallet = useWallet();
  const [step, setStep] = useState<Step>('form');
  const [method, setMethod] = useState<Method>('mpesa');
  const [amount, setAmount] = useState('');
  const [bank, setBank] = useState({ bankCode: '', accountName: '', accountNumber: '' });
  const [passcode, setPasscode] = useState('');
  const [withdrawal, setWithdrawal] = useState<Withdrawal | null>(null);
  const clientRef = useRef('');
  const { busy, error, run, setError } = useAction();

  useEffect(() => {
    if (!open) return;
    setStep('form');
    setMethod('mpesa');
    setAmount('');
    setBank({ bankCode: '', accountName: me?.user.full_name ?? '', accountNumber: '' });
    setPasscode('');
    setWithdrawal(null);
    setError(null);
    clientRef.current = crypto.randomUUID(); // one attempt = one withdrawal, even if a request is retried
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;
  if (step === 'result' && withdrawal) return <WithdrawalStatusSheet withdrawal={withdrawal} onClose={onClose} onRetry={() => { clientRef.current = crypto.randomUUID(); setWithdrawal(null); setStep('form'); }} />;

  const data = wallet.data;
  const limits = data?.limits;
  const available = data?.available ?? 0;
  const value = amountOf(amount);
  const cents = Math.round(value * 100);
  const min = limits?.minWithdrawal ?? 1000;
  const leftToday = limits ? Math.max(0, limits.maxWithdrawalPerDay - limits.withdrawnToday) : null;
  const max = Math.min(available, limits?.maxWithdrawal ?? Infinity, leftToday ?? Infinity);
  const amountProblem =
    !amount || !Number.isFinite(value) || value <= 0 ? null
    : method === 'mpesa' && cents % 100 !== 0 ? 'M-Pesa withdrawals must be whole shillings.'
    : cents < min ? `The minimum is ${money(min)}.`
    : cents > available ? `You have ${money(available)} in your wallet.`
    : limits && cents > limits.maxWithdrawal ? `The most you can withdraw at once is ${money(limits.maxWithdrawal)}.`
    : leftToday !== null && cents > leftToday ? `You can withdraw ${money(leftToday)} more today.`
    : null;
  const bankProblem = method === 'bank' && (!bank.bankCode || bank.accountName.trim().length < 2 || !/^\d{6,20}$/.test(bank.accountNumber));
  const ready = !!amount && value > 0 && !amountProblem && !bankProblem;
  const mpesaTo = me?.user.phone ? phone(me.user.phone).replace(/^(\d{4}) (\d{3}) (\d{3})$/, '$1 ••• $3') : '';
  const to = method === 'mpesa' ? `M-Pesa ${mpesaTo}` : `${bank.bankCode} · •••• ${bank.accountNumber.slice(-4)}`;

  const confirm = async (code = passcode) => {
    if (code.length !== 4 || busy) return;
    const r = await run(async () => {
      try {
        return await post<{ withdrawal: Withdrawal }>('/api/wallet/withdraw', {
          amount: value,
          passcode: code,
          method,
          ...(method === 'bank' ? { bank: { bankCode: bank.bankCode, accountName: bank.accountName.trim(), accountNumber: bank.accountNumber } } : {}),
          clientRef: clientRef.current,
        });
      } catch (err) {
        // A wrong passcode stays here (the message says how many tries are left); anything else goes back to the form.
        if (err instanceof ApiError && !['WRONG_PASSCODE', 'PASSCODE_LOCKED'].includes(err.code)) setStep('form');
        throw err;
      } finally {
        setPasscode('');
      }
    });
    if (r) {
      setWithdrawal(r.withdrawal);
      setStep('result');
      refresh(qc); // the hold shows on the card at once
    }
  };

  return (
    <Sheet open onClose={onClose} title="Withdraw" caption={<>From My wallet · Available <strong>{money(available)}</strong></>}>
      {step === 'form' && (
        <form onSubmit={(e) => { e.preventDefault(); if (ready) { setError(null); setStep('review'); } }} className="space-y-4">
          <MethodTabs label="Withdraw to" value={method} onChange={(m) => { setMethod(m); setError(null); }} />
          {method === 'mpesa' ? (
            <div className="rounded-md bg-sunken px-4 py-3">
              <p className="flex items-center gap-2 font-semibold"><Smartphone className="h-4 w-4" aria-hidden />To your M-Pesa {phone(me?.user.phone)}</p>
              <p className="text-caption text-ink-3">Withdrawals go only to your own registered number.</p>
            </div>
          ) : (
            <div className="space-y-4">
              <Field label="Bank">
                {(id, aria) => (
                  <Select {...aria} id={id} value={bank.bankCode} onChange={(e) => setBank({ ...bank, bankCode: e.target.value })} required>
                    <option value="">Choose your bank</option>
                    {BANKS.map((b) => <option key={b} value={b}>{b}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Account name">{(id, aria) => <Input {...aria} id={id} autoComplete="name" value={bank.accountName} onChange={(e) => setBank({ ...bank, accountName: e.target.value })} required />}</Field>
              <Field label="Account number">{(id, aria) => <Input {...aria} id={id} inputMode="numeric" value={bank.accountNumber} onChange={(e) => setBank({ ...bank, accountNumber: e.target.value.replace(/\D/g, '') })} required />}</Field>
            </div>
          )}
          <AmountInput
            value={amount}
            onChange={(v) => { setAmount(v); setError(null); }}
            error={amountProblem ?? error}
            hint={<>Min {money(min)}{limits && ` · up to ${money(limits.maxWithdrawal)}`}{leftToday !== null && ` · ${money(leftToday)} left today`}</>}
          />
          {max > 0 && <QuickChip onClick={() => setAmount(formatAmountInput(String(max / 100)))}>Max {money(max)}</QuickChip>}
          <Button type="submit" block size="lg" disabled={!ready}>Continue</Button>
        </form>
      )}

      {step === 'review' && (
        <div className="space-y-4">
          <Card className="divide-y divide-line px-4">
            <Row label="Withdraw" strong>{money(cents)}</Row>
            <Row label="To">{to}</Row>
            {method === 'bank' && <Row label="Account name">{bank.accountName}</Row>}
            <Row label="You'll receive">{money(cents)}</Row>
            <Row label="Arrives">{method === 'mpesa' ? 'Usually within a minute' : 'Within the bank’s working hours'}</Row>
          </Card>
          <p className="text-small text-ink-2">The money is held in your wallet straight away. If it can't be sent, it comes back.</p>
          <div className="grid grid-cols-[auto_1fr] gap-3">
            <Button variant="secondary" size="lg" onClick={() => setStep('form')}>Back</Button>
            <Button size="lg" onClick={() => setStep('passcode')}>Withdraw {money(cents)}</Button>
          </div>
        </div>
      )}

      {step === 'passcode' && (
        <form onSubmit={(e) => { e.preventDefault(); confirm(); }} className="space-y-4">
          <p className="text-heading">Enter your passcode to withdraw {money(cents)}</p>
          <PasscodeField value={passcode} onChange={(v) => { setPasscode(v); setError(null); if (v.length === 4) confirm(v); }} error={error} />
          <Button type="submit" block size="lg" loading={busy} disabled={passcode.length !== 4}>Withdraw {money(cents)}</Button>
          <Button variant="ghost" block onClick={() => setStep('review')} disabled={busy}>Back</Button>
        </form>
      )}
    </Sheet>
  );
}

/** Pending → Sent (receipt) or Failed (money back), polling until it settles. Also opened from the on-hold chip. */
export function WithdrawalStatusSheet({ withdrawal, onClose, onRetry }: { withdrawal: Withdrawal | null; onClose: () => void; onRetry?: () => void }) {
  const qc = useQueryClient();
  const wallet = useWallet();
  const live = useQuery<{ withdrawal: Withdrawal }>({
    queryKey: ['withdrawal', withdrawal?.id],
    queryFn: () => get(`/api/wallet/withdrawals/${withdrawal!.id}`),
    enabled: !!withdrawal,
    refetchInterval: (q) => (!q.state.data || q.state.data.withdrawal.status === 'processing' ? 2000 : false),
  });
  const w = live.data?.withdrawal ?? withdrawal;
  useEffect(() => {
    if (w && w.status !== 'processing') refresh(qc);
  }, [w?.status, qc]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!w) return null;
  const where = w.method === 'mpesa' ? 'M-Pesa' : 'your bank';
  const title = w.status === 'succeeded' ? 'Money sent' : w.status === 'failed' ? "Withdrawal didn't go through" : 'Sending your money';
  return (
    <Sheet open onClose={onClose} title={title} caption="From My wallet">
      {w.status === 'processing' && (
        <div className="space-y-4 py-2 text-center" role="status">
          <span className="mx-auto block h-12 w-12 rounded-full border-4 border-brand-100 border-t-brand-700 motion-safe:animate-spin" aria-hidden />
          <p className="text-heading">Sending {money(w.amount)} to {where}…</p>
          <p className="text-small text-ink-2">{money(w.amount)} is on hold in your wallet until {w.method === 'mpesa' ? 'M-Pesa' : 'the bank'} confirms. You can close this; we'll notify you.</p>
          <Button variant="secondary" block onClick={onClose}>Close</Button>
        </div>
      )}
      {w.status === 'succeeded' && (
        <div className="space-y-4" role="status">
          <div className="grid place-items-center pt-2"><CheckCircle2 className="h-14 w-14 text-pos-700" aria-hidden /></div>
          <p className="text-center text-heading">{money(w.amount)} sent to {w.method === 'mpesa' ? 'your M-Pesa' : 'your bank'}</p>
          <Card className="divide-y divide-line px-4">
            <Row label="Amount">{money(w.amount)}</Row>
            <Row label="To">{w.method === 'mpesa' ? maskedPhone(w.destination) : w.destination}</Row>
            {w.receipt && <Row label={w.method === 'mpesa' ? 'M-Pesa receipt' : 'Bank reference'}>{w.receipt}</Row>}
            <Row label="Our reference">{w.ref}</Row>
            {w.completedAt && <Row label="Date">{new Date(w.completedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' })}</Row>}
            {wallet.data && <Row label="New balance">{money(wallet.data.balance)}</Row>}
          </Card>
          <Button block size="lg" onClick={onClose}>Done</Button>
          {'share' in navigator && (
            <Button variant="ghost" block onClick={() => navigator.share({ title: 'WalletPro receipt', text: `${money(w.amount)} sent to ${w.method === 'mpesa' ? maskedPhone(w.destination) : w.destination}. Receipt ${w.receipt ?? w.ref}.` }).catch(() => undefined)}>
              <Share2 className="h-4 w-4" aria-hidden /> Share receipt
            </Button>
          )}
        </div>
      )}
      {w.status === 'failed' && (
        <div className="space-y-4" role="alert">
          <div className="grid place-items-center pt-2"><XCircle className="h-14 w-14 text-neg-700" aria-hidden /></div>
          {w.failureReason && <p className="text-center text-body">{w.failureReason}</p>}
          <p className="mx-auto w-fit rounded-full bg-pos-50 px-4 py-2 text-small font-semibold text-pos-700">{money(w.amount)} is back in your wallet</p>
          <div className="grid gap-3">
            {onRetry && <Button size="lg" block onClick={onRetry}>Try again</Button>}
            <a href={SUPPORT} className="inline-flex min-h-12 items-center justify-center gap-1 font-semibold text-brand-700"><LifeBuoy className="h-4 w-4" aria-hidden />Contact support</a>
          </div>
        </div>
      )}
    </Sheet>
  );
}
