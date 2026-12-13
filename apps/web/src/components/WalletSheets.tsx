import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Check, CheckCircle2, Copy, Smartphone, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, get, post } from '@/lib/api';
import { formatAmountInput, kes, phone } from '@/lib/format';
import { useAction, useHealth, useMe, useToast } from '@/lib/hooks';
import { useWallet, type Withdrawal } from '@/lib/wallet';
import { StkSheet, type Checkout } from '@/components/Mpesa';
import { Button, Card, Field, Input, Select, Sheet, Tabs, cx } from '@/components/ui';

// SCRUM-104 sheets against Integrations' contract (docs/api/my-wallet.md).
// Request amounts are KES numbers; every amount in a response is integer cents.

type Method = 'mpesa' | 'bank';

function refresh(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['wallet'] });
  qc.invalidateQueries({ queryKey: ['wallet-tx'] });
}

function MethodTabs({ value, onChange, label }: { value: Method; onChange: (m: Method) => void; label: string }) {
  return <Tabs label={label} value={value} onChange={(v) => onChange(v as Method)} items={[{ value: 'mpesa', label: 'M-Pesa' }, { value: 'bank', label: 'Bank' }]} />;
}

function AmountField({ value, onChange, error, hint, chips }: { value: string; onChange: (v: string) => void; error?: string | null; hint?: ReactNode; chips?: number[] }) {
  const n = Number(value.replace(/,/g, ''));
  return (
    <>
      <Field label="Amount" error={error} hint={hint}>
        {(id, aria) => <Input {...aria} id={id} prefix="KES" inputMode="decimal" value={value} onChange={(e) => onChange(formatAmountInput(e.target.value))} className="!text-2xl font-extrabold" required autoFocus />}
      </Field>
      {chips && (
        <div className="flex flex-wrap gap-2">
          {chips.map((c) => (
            <button key={c} type="button" onClick={() => onChange(formatAmountInput(String(c)))} aria-pressed={n === c} className={cx('h-10 rounded-full px-4 text-small font-semibold shadow-e1', n === c ? 'bg-brand-800 text-white' : 'bg-surface text-ink-2')}>
              {kes(c * 100)}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

const amountOf = (s: string) => Number(s.replace(/,/g, ''));

// ---------------------------------------------------------------- Add money

export function AddMoneySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [method, setMethod] = useState<Method>('mpesa');
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  useEffect(() => {
    if (open) setMethod('mpesa');
  }, [open]);
  return (
    <>
      {open && !checkout && (
        <Sheet open onClose={onClose} title="Add money" caption="To my wallet">
          <MethodTabs label="Add money with" value={method} onChange={setMethod} />
          <div className="mt-4">{method === 'mpesa' ? <MpesaDeposit onCheckout={setCheckout} /> : <BankDeposit onDone={onClose} />}</div>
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
        caption="To my wallet"
        successText={(a) => `${kes(a)} added to your wallet`}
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
    if (!valid) return setError('Enter at least KES 10.');
    const r = await run(() => post<{ checkout: Checkout }>('/api/wallet/deposits/mpesa', { amount: value }));
    if (r) onCheckout(r.checkout);
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <AmountField value={amount} onChange={(v) => { setAmount(v); setError(null); }} error={error} chips={[500, 1000, 5000]} />
      <p className="text-small text-ink-2">We'll send an M-Pesa prompt to <strong className="text-ink">{phone(me?.user.phone)}</strong>. Your balance changes once M-Pesa confirms.</p>
      <Button type="submit" block size="lg" variant="mpesa" loading={busy} disabled={!valid}>{valid ? `Add ${kes(Math.round(value * 100))}` : 'Add with M-Pesa'}</Button>
    </form>
  );
}

type BankDetails = { bankName: string; accountName: string; accountNumber: string; branch?: string; swift?: string; reference: string; note?: string };

function CopyRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the value is on screen to type */
    }
  };
  return (
    <div className="flex min-h-14 items-center gap-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-caption text-ink-3">{label}</p>
        <p className={cx('break-all tabular', strong ? 'text-heading font-extrabold' : 'font-semibold')}>{value}</p>
      </div>
      <Button size="sm" variant="ghost" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`}>
        {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />} {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

function BankDeposit({ onDone }: { onDone: () => void }) {
  const { data: health } = useHealth();
  const details = useQuery<BankDetails>({ queryKey: ['wallet-bank-details'], queryFn: () => get('/api/wallet/deposits/bank') });
  if (details.isPending) return <p className="py-6 text-center text-small text-ink-2" role="status">Loading bank details…</p>;
  if (details.isError) return <p className="py-6 text-center text-small text-neg-700" role="alert">We couldn't load the bank details. {details.error.message}</p>;
  const d = details.data;
  return (
    <div className="space-y-4">
      <p className="text-small text-ink-2">Send a transfer from your bank app or at a branch to:</p>
      <Card className="divide-y divide-line px-4">
        <CopyRow label="Bank" value={d.bankName + (d.branch ? `, ${d.branch}` : '')} />
        <CopyRow label="Account name" value={d.accountName} />
        <CopyRow label="Account number" value={d.accountNumber} />
        <CopyRow label="Reference (your wallet number)" value={d.reference} strong />
      </Card>
      <p className="rounded-md bg-gold-50 p-3 text-small text-gold-800">Use your wallet number as the reference so the money reaches your wallet. {d.note}</p>
      {health?.demoMode && <DemoBankCredit onDone={onDone} />}
    </div>
  );
}

/** Demo only: simulate an incoming bank transfer (AT4). */
function DemoBankCredit({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [amount, setAmount] = useState('2,000');
  const { busy, error, run } = useAction();
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run(() => post<{ amount: number }>('/api/demo/bank/credit', { amount: amountOf(amount) }));
    if (r) {
      toast(`${kes(r.amount)} arrived from the bank`, 'good');
      refresh(qc);
      onDone();
    }
  };
  return (
    <form onSubmit={send} className="rounded-md border border-dashed border-line p-3">
      <p className="mb-2 text-small font-semibold">Demo: simulate a bank transfer</p>
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Field label="Amount" error={error}>{(id, aria) => <Input {...aria} id={id} size="sm" prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(formatAmountInput(e.target.value))} />}</Field>
        </div>
        <Button type="submit" variant="secondary" loading={busy}>Send</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- Withdraw

/** 4 dots over a numeric input, like sign-in. [dedupe] Merge with Auth's PinDots once #34 lands. */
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

const BANKS = ['KCB', 'Equity', 'Co-operative Bank', 'NCBA', 'Absa', 'Stanbic', 'Standard Chartered', 'I&M', 'DTB', 'Family Bank'];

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
    clientRef.current = crypto.randomUUID(); // same attempt = same withdrawal if a request is retried
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Follow the withdrawal until it succeeds or fails.
  const live = useQuery<{ withdrawal: Withdrawal }>({
    queryKey: ['withdrawal', withdrawal?.id],
    queryFn: () => get(`/api/wallet/withdrawals/${withdrawal!.id}`),
    enabled: !!withdrawal && withdrawal.status === 'processing',
    refetchInterval: (q) => (q.state.data?.withdrawal.status === 'processing' || !q.state.data ? 2000 : false),
  });
  const w = live.data?.withdrawal ?? withdrawal;
  useEffect(() => {
    if (w && w.status !== 'processing') refresh(qc);
  }, [w?.status, qc]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  const data = wallet.data;
  const limits = data?.limits;
  const available = data?.available ?? 0;
  const value = amountOf(amount);
  const cents = Math.round(value * 100);
  const min = limits?.minWithdrawal ?? 1000;
  const leftToday = limits ? Math.max(0, limits.maxWithdrawalPerDay - limits.withdrawnToday) : null;
  const problem =
    !Number.isFinite(value) || value <= 0 ? 'Enter an amount.'
    : cents < min ? `The minimum is ${kes(min)}.`
    : cents > available ? `You can withdraw up to ${kes(available)}.`
    : limits && cents > limits.maxWithdrawal ? `The most you can withdraw at once is ${kes(limits.maxWithdrawal)}.`
    : leftToday !== null && cents > leftToday ? `You can withdraw ${kes(leftToday)} more today.`
    : method === 'bank' && (!bank.bankCode || bank.accountName.trim().length < 2 || !/^\d{6,20}$/.test(bank.accountNumber)) ? 'Enter the bank, account name and account number.'
    : null;
  const to = method === 'mpesa' ? `M-Pesa ${phone(me?.user.phone)}` : `${bank.bankCode} · ${bank.accountNumber.replace(/.(?=.{4})/g, '•')}`;

  const review = (e: FormEvent) => {
    e.preventDefault();
    if (problem) return setError(problem);
    setError(null);
    setStep('review');
  };
  const confirm = async (code = passcode) => {
    if (code.length !== 4 || busy) return;
    try {
      setError(null);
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
          // A wrong passcode stays on this step; anything else goes back to the form with the reason.
          if (err instanceof ApiError && !['WRONG_PASSCODE', 'PASSCODE_LOCKED'].includes(err.code)) setStep('form');
          throw err;
        }
      });
      if (r) {
        setWithdrawal(r.withdrawal);
        setStep('result');
        refresh(qc); // the hold shows at once
      }
    } finally {
      setPasscode('');
    }
  };

  const title = step === 'result' ? (w?.status === 'succeeded' ? 'Money sent' : w?.status === 'failed' ? 'Withdrawal failed' : 'Sending your money') : 'Withdraw';
  return (
    <Sheet open onClose={onClose} title={title} caption="From my wallet">
      {step === 'form' && (
        <form onSubmit={review} className="space-y-4">
          <MethodTabs label="Withdraw to" value={method} onChange={(m) => { setMethod(m); setError(null); }} />
          <AmountField
            value={amount}
            onChange={(v) => { setAmount(v); setError(null); }}
            error={error}
            hint={<>Available {kes(available)}{leftToday !== null && ` · ${kes(leftToday)} left today`} · minimum {kes(min)}</>}
          />
          {method === 'mpesa' ? (
            <p className="flex items-center gap-2 text-small text-ink-2"><Smartphone className="h-4 w-4" aria-hidden />To your own M-Pesa, <strong className="text-ink">{phone(me?.user.phone)}</strong></p>
          ) : (
            <div className="space-y-4">
              <Field label="Bank">
                {(id, aria) => (
                  <Select {...aria} id={id} value={bank.bankCode} onChange={(e) => setBank({ ...bank, bankCode: e.target.value })} required>
                    <option value="">Choose a bank</option>
                    {BANKS.map((b) => <option key={b} value={b}>{b}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Account name">{(id, aria) => <Input {...aria} id={id} autoComplete="name" value={bank.accountName} onChange={(e) => setBank({ ...bank, accountName: e.target.value })} required />}</Field>
              <Field label="Account number">{(id, aria) => <Input {...aria} id={id} inputMode="numeric" value={bank.accountNumber} onChange={(e) => setBank({ ...bank, accountNumber: e.target.value.replace(/\D/g, '') })} required />}</Field>
            </div>
          )}
          <Button type="submit" block size="lg" disabled={!!problem}>Continue</Button>
        </form>
      )}

      {step === 'review' && (
        <div className="space-y-4">
          <Card className="divide-y divide-line px-4">
            <Row label="Amount"><strong className="text-heading tabular">{kes(cents)}</strong></Row>
            <Row label="To">{method === 'mpesa' ? <Smartphone className="mr-1 inline h-4 w-4" aria-hidden /> : <Building2 className="mr-1 inline h-4 w-4" aria-hidden />}{to}</Row>
            {method === 'bank' && <Row label="Account name">{bank.accountName}</Row>}
            <Row label="From">My wallet</Row>
          </Card>
          <p className="text-small text-ink-2">The money is held from your wallet straight away. If the transfer fails, it comes back.</p>
          <div className="grid grid-cols-2 gap-3">
            <Button variant="secondary" size="lg" onClick={() => setStep('form')}>Back</Button>
            <Button size="lg" onClick={() => setStep('passcode')}>Confirm</Button>
          </div>
        </div>
      )}

      {step === 'passcode' && (
        <form onSubmit={(e) => { e.preventDefault(); confirm(); }} className="space-y-4">
          <p className="text-body">Withdraw <strong>{kes(cents)}</strong> to {to}</p>
          <PasscodeField value={passcode} onChange={(v) => { setPasscode(v); setError(null); if (v.length === 4) confirm(v); }} error={error} />
          <Button type="submit" block size="lg" loading={busy} disabled={passcode.length !== 4}>Withdraw {kes(cents)}</Button>
        </form>
      )}

      {step === 'result' && w && <WithdrawResult w={w} onClose={onClose} onRetry={() => { clientRef.current = crypto.randomUUID(); setWithdrawal(null); setStep('form'); }} />}
    </Sheet>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-3 py-2">
      <span className="text-small text-ink-2">{label}</span>
      <span className="min-w-0 text-right font-semibold">{children}</span>
    </div>
  );
}

function WithdrawResult({ w, onClose, onRetry }: { w: Withdrawal; onClose: () => void; onRetry: () => void }) {
  if (w.status === 'processing') {
    return (
      <div className="space-y-4 py-2 text-center" role="status">
        <span className="mx-auto block h-12 w-12 rounded-full border-4 border-brand-100 border-t-brand-700 motion-safe:animate-spin" aria-hidden />
        <p className="text-body">Sending <strong>{kes(w.amount)}</strong> to {w.destination}…</p>
        <p className="text-small text-ink-2">{kes(w.amount)} is on hold in your wallet until it's done.</p>
        <Button variant="secondary" block onClick={onClose}>Close, I'll check later</Button>
      </div>
    );
  }
  if (w.status === 'succeeded') {
    return (
      <div className="space-y-4" role="status">
        <div className="grid place-items-center py-2"><CheckCircle2 className="h-14 w-14 text-pos-700" aria-hidden /></div>
        <p className="text-center text-body"><strong>{kes(w.amount)}</strong> sent to {w.destination}</p>
        <Card className="divide-y divide-line px-4">
          {w.receipt && <Row label="Receipt">{w.receipt}</Row>}
          <Row label="Reference">{w.ref}</Row>
          {w.completedAt && <Row label="Time">{new Date(w.completedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' })}</Row>}
        </Card>
        <Button block size="lg" onClick={onClose}>Done</Button>
      </div>
    );
  }
  return (
    <div className="space-y-4" role="alert">
      <div className="grid place-items-center py-2"><XCircle className="h-14 w-14 text-neg-700" aria-hidden /></div>
      <p className="text-center text-body"><strong>{kes(w.amount)}</strong> wasn't sent to {w.destination}.</p>
      {w.failureReason && <p className="rounded-md bg-neg-50 p-3 text-small text-neg-700">{w.failureReason}</p>}
      <p className="text-center text-small text-ink-2">The money is back in your wallet.</p>
      <div className="grid grid-cols-2 gap-3">
        <Button variant="secondary" size="lg" onClick={onClose}>Close</Button>
        <Button size="lg" onClick={onRetry}>Try again</Button>
      </div>
    </div>
  );
}
