import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock, Smartphone, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { get, post } from '@/lib/api';
import { kes, phone as fmtPhone, dateTime } from '@/lib/format';
import { useHealth, useToast } from '@/lib/hooks';
import { Button, Sheet } from './ui';

export type Checkout = { checkout_request_id: string; amount: number; phone: string };

/** Plain reasons for M-Pesa failures (contribute.md §3). */
function failureReason(desc: string | null | undefined) {
  if (!desc) return 'M-Pesa did not complete the payment.';
  if (/cancel/i.test(desc)) return 'You cancelled on your phone.';
  if (/insufficient/i.test(desc)) return 'Your M-Pesa balance was too low.';
  return `${desc.replace(/\.$/, '')}.`;
}

function Outcome({ tone, icon, title, children }: { tone: 'pos' | 'neg' | 'gold'; icon: ReactNode; title: ReactNode; children?: ReactNode }) {
  const circle = { pos: 'bg-pos-500 text-white', neg: 'bg-neg-50 text-neg-700', gold: 'bg-gold-50 text-gold-800' }[tone];
  return (
    <div className="flex flex-col items-center gap-2 pb-2 pt-4 text-center">
      <span className={`grid h-16 w-16 place-items-center rounded-full ${circle} [&_svg]:h-8 [&_svg]:w-8`}>{icon}</span>
      <p className="mt-2 text-heading text-ink">{title}</p>
      {children}
    </div>
  );
}

/**
 * The M-Pesa prompt, from "check your phone" to the result (contribute.md §2–3). Money is only
 * credited when the callback confirms it. In demo mode a simulated handset lets the presenter
 * "enter the M-Pesa PIN"; it never appears when DEMO_MODE is off.
 */
export function StkSheet({
  checkout,
  onClose,
  title = 'Pay with M-Pesa',
  caption,
  successText = (amount) => `${kes(amount)} paid`,
  onRetry,
  successNote,
}: {
  checkout: Checkout | null;
  onClose: () => void;
  title?: string;
  caption?: ReactNode;
  /** Headline on success, e.g. "KES 5,000 added to Umoja Women Chama". */
  successText?: (amount: number) => string;
  /** Start again from the amount sheet after a failure. */
  onRetry?: () => void;
  /** Extra line under the success headline, e.g. "Every member gets an SMS." */
  successNote?: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: health } = useHealth();
  const [pin, setPin] = useState('');
  const [sending, setSending] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const id = checkout?.checkout_request_id;
  const { data } = useQuery<{ stk: { status: string; result_desc: string | null; receipt: string | null; completed_at?: string | null } }>({
    queryKey: ['stk', id],
    queryFn: () => get(`/api/mpesa/stk/${id}`),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data?.stk.status === 'pending' ? 1500 : false),
  });
  const status = data?.stk.status ?? 'pending';
  useEffect(() => {
    setPin('');
    setElapsed(0);
  }, [id]);
  useEffect(() => {
    if (!id || status !== 'pending') return;
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [id, status]);
  useEffect(() => {
    if (status === 'succeeded') {
      qc.invalidateQueries();
      toast(`${kes(checkout?.amount)} confirmed by M-Pesa. Every member gets an SMS.`);
    }
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  const respond = async (outcome: 'success' | 'cancelled' | 'insufficient') => {
    setSending(true);
    try {
      await post(`/api/demo/mpesa/${id}`, { outcome });
      await qc.invalidateQueries({ queryKey: ['stk', id] });
    } finally {
      setSending(false);
    }
  };

  const amount = checkout?.amount ?? 0;
  const payer = fmtPhone(checkout?.phone);
  const timedOut = status === 'pending' && elapsed >= 120;
  const slow = status === 'pending' && elapsed >= 60;
  const left = Math.max(0, 60 - elapsed);

  return (
    <Sheet open={!!checkout} onClose={onClose} title={title} caption={caption}>
      <div aria-live="polite">
        {status === 'pending' && !timedOut && (
          <div className="space-y-4">
            <div className="flex flex-col items-center gap-2 pt-2 text-center">
              <span className="relative grid h-16 w-16 place-items-center rounded-full bg-mpesa-50 text-mpesa">
                <span className="absolute inset-0 rounded-full bg-mpesa/20 motion-safe:animate-ping" aria-hidden />
                <Smartphone className="relative h-8 w-8" strokeWidth={1.75} aria-hidden />
              </span>
              <p className="mt-2 text-heading">Check your phone</p>
              <p className="text-small text-ink-2">
                Enter your M-Pesa PIN on <strong className="text-ink">{payer}</strong> to pay <strong className="text-ink">{kes(amount)}</strong> to WalletPro Lumina.
              </p>
              <p className="text-caption text-ink-3">Nothing is added until M-Pesa confirms.</p>
              <p className="text-caption text-ink-3 tabular">{slow ? "Didn't get the prompt?" : `Waiting… ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</p>
            </div>
            {slow && (
              <div className="grid grid-cols-2 gap-3">
                <Button variant="ghost" onClick={onClose}>Cancel</Button>
                {onRetry ? <Button variant="secondary" onClick={onRetry}>Try again</Button> : <Button variant="secondary" onClick={onClose}>Close</Button>}
              </div>
            )}
            {health?.demoMode && (
              <div className="mx-auto w-full max-w-[280px] rounded-[2rem] border-[6px] border-n-700 bg-[#f4f6f4] p-4 text-[#1b1b1b] shadow-e3">
                <div className="mb-3 flex items-center justify-between text-caption font-semibold text-[#555]">
                  <span className="flex items-center gap-1"><Smartphone className="h-3.5 w-3.5" aria-hidden /> Demo phone</span>
                  <span>Safaricom</span>
                </div>
                <div className="rounded-md bg-white p-3.5 shadow-e1">
                  <p className="text-small font-extrabold text-mpesa">M-PESA</p>
                  <p className="mt-2 text-small leading-snug">
                    Do you want to pay <strong>{kes(amount, { decimals: true })}</strong> to <strong>WALLETPRO LUMINA</strong>?
                  </p>
                  <label className="mt-3 block text-caption text-[#555]" htmlFor="mpesa-pin">Enter M-PESA PIN</label>
                  <input
                    id="mpesa-pin"
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                    className="mt-1 h-11 w-full rounded-sm border border-[#ccc] bg-white px-3 text-center text-lg tracking-[0.5em] text-[#111]"
                    autoFocus
                  />
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button className="h-11 rounded-sm border border-[#ccc] text-small font-semibold text-[#333]" onClick={() => respond('cancelled')} disabled={sending}>Cancel</button>
                    <button className="h-11 rounded-sm bg-mpesa text-small font-semibold text-white disabled:opacity-50" onClick={() => respond('success')} disabled={sending || pin.length !== 4}>Send</button>
                  </div>
                </div>
                <button className="mt-2 min-h-11 w-full text-center text-caption text-[#555] underline" onClick={() => respond('insufficient')} disabled={sending}>
                  Simulate “insufficient balance”
                </button>
              </div>
            )}
          </div>
        )}
        {timedOut && (
          <Outcome tone="gold" icon={<Clock aria-hidden />} title="We're still waiting for M-Pesa">
            <p className="text-small text-ink-2">If you paid, it will show here within a few minutes and you'll get an SMS.</p>
            <Button className="mt-4" block onClick={onClose}>OK</Button>
          </Outcome>
        )}
        {status === 'succeeded' && (
          <Outcome tone="pos" icon={<Check aria-hidden />} title={successText(amount)}>
            <p className="text-small text-ink-2">Payment confirmed by M-Pesa.{successNote ? ` ${successNote}` : ''}</p>
            <p className="text-caption text-ink-3">{data?.stk.receipt}{data?.stk.completed_at ? ` · ${dateTime(data.stk.completed_at)}` : ''}</p>
            <Button className="mt-4" block size="lg" onClick={onClose}>Done</Button>
          </Outcome>
        )}
        {status === 'failed' && (
          <Outcome tone="neg" icon={<X aria-hidden />} title="Payment not completed">
            <p className="text-small text-ink-2">{failureReason(data?.stk.result_desc)}</p>
            <p className="text-small font-semibold text-ink">No money was taken.</p>
            <div className="mt-4 grid w-full gap-2">
              {onRetry && <Button variant="mpesa" size="lg" block onClick={onRetry}>Try again</Button>}
              <Button variant="ghost" block onClick={onClose}>Close</Button>
            </div>
          </Outcome>
        )}
      </div>
    </Sheet>
  );
}
