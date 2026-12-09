import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Smartphone, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { get, post } from '@/lib/api';
import { kes } from '@/lib/format';
import { useHealth, useToast } from '@/lib/hooks';
import { Button, Sheet, Spinner } from './ui';

export type Checkout = { checkout_request_id: string; amount: number; phone: string };

/**
 * Shows the STK push state. In demo mode it also shows a simulated handset so the presenter
 * can "enter the M-Pesa PIN" — the app only credits money when the callback confirms it.
 */
export function StkSheet({ checkout, onClose, title = 'Pay with M-Pesa' }: { checkout: Checkout | null; onClose: () => void; title?: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: health } = useHealth();
  const [pin, setPin] = useState('');
  const [sending, setSending] = useState(false);
  const id = checkout?.checkout_request_id;
  const { data } = useQuery<{ stk: { status: string; result_desc: string | null; receipt: string | null } }>({
    queryKey: ['stk', id],
    queryFn: () => get(`/api/mpesa/stk/${id}`),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data?.stk.status === 'pending' ? 1500 : false),
  });
  const status = data?.stk.status ?? 'pending';
  useEffect(() => {
    setPin('');
  }, [id]);
  useEffect(() => {
    if (status === 'succeeded') {
      qc.invalidateQueries();
      toast(`${kes(checkout?.amount)} confirmed by M-Pesa`);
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

  return (
    <Sheet open={!!checkout} onClose={onClose} title={title}>
      {status === 'pending' && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-md bg-brand-50 p-3.5 text-sm text-brand-600">
            <Spinner className="text-brand-600" />
            <span>
              Waiting for M-Pesa. We sent a prompt to <strong>{checkout?.phone}</strong>. Nothing is added until M-Pesa confirms.
            </span>
          </div>
          {health?.demoMode && (
            <div className="mx-auto w-full max-w-[280px] rounded-[2rem] border-[6px] border-ink/80 bg-[#f4f6f4] p-4 text-[#1b1b1b] shadow-e3">
              <div className="mb-3 flex items-center justify-between text-caption font-semibold text-[#555]">
                <span className="flex items-center gap-1"><Smartphone className="h-3 w-3" aria-hidden /> Simulated phone</span>
                <span>Safaricom</span>
              </div>
              <div className="rounded-md bg-white p-3.5 shadow-e1">
                <p className="text-sm font-bold text-mpesa">M-PESA</p>
                <p className="mt-2 text-sm leading-snug">
                  Do you want to pay <strong>{kes(checkout?.amount, { decimals: true })}</strong> to <strong>WALLETPRO LUMINA</strong>?
                </p>
                <label className="mt-3 block text-caption text-[#555]" htmlFor="mpesa-pin">Enter M-PESA PIN</label>
                <input
                  id="mpesa-pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                  className="mt-1 h-10 w-full rounded-sm border border-[#ccc] bg-white px-3 text-center text-lg tracking-[0.5em] text-[#111]"
                  autoFocus
                />
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button className="h-9 rounded-sm border border-[#ccc] text-sm font-semibold text-[#333]" onClick={() => respond('cancelled')} disabled={sending}>
                    Cancel
                  </button>
                  <button className="h-9 rounded-sm bg-mpesa text-sm font-semibold text-white disabled:opacity-50" onClick={() => respond('success')} disabled={sending || pin.length !== 4}>
                    Send
                  </button>
                </div>
              </div>
              <button className="mt-2 w-full text-center text-caption text-[#666] underline" onClick={() => respond('insufficient')} disabled={sending}>
                Simulate “insufficient balance”
              </button>
            </div>
          )}
        </div>
      )}
      {status === 'succeeded' && (
        <div className="flex flex-col items-center gap-2 py-6 text-center">
          <CheckCircle2 className="h-12 w-12 text-pos-700" aria-hidden />
          <p className="text-lg font-semibold">Payment confirmed</p>
          <p className="text-sm text-ink-2">{kes(checkout?.amount)} · M-Pesa ref {data?.stk.receipt}</p>
          <Button className="mt-4" block onClick={onClose}>Done</Button>
        </div>
      )}
      {status === 'failed' && (
        <div className="flex flex-col items-center gap-2 py-6 text-center">
          <XCircle className="h-12 w-12 text-neg-700" aria-hidden />
          <p className="text-lg font-semibold">Payment not completed</p>
          <p className="text-sm text-ink-2">{data?.stk.result_desc}. No money was taken.</p>
          <Button className="mt-4" block variant="secondary" onClick={onClose}>Close</Button>
        </div>
      )}
    </Sheet>
  );
}
