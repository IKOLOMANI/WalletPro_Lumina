import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { post } from '@/lib/api';
import { formatAmountInput, kes, phone } from '@/lib/format';
import { useAction, useMe, useToast } from '@/lib/hooks';
import { useWallet } from '@/lib/wallet';
import { Button, Field, Input, Sheet } from '@/components/ui';

/**
 * Withdraw from My wallet.
 * [API] Interim: to the member's own M-Pesa through today's /api/wallet/withdraw. The bank
 * option, passcode confirmation, hold and receipt follow Integrations' SCRUM-104 contract.
 */
export function WithdrawSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: me } = useMe();
  const wallet = useWallet();
  const [amount, setAmount] = useState('');
  const { busy, error, run, setError } = useAction();
  useEffect(() => {
    if (open) {
      setAmount('');
      setError(null);
    }
  }, [open, setError]);
  if (!open) return null;
  const available = wallet.data?.available ?? null;
  const value = Number(amount.replace(/,/g, ''));
  const cents = Math.round(value * 100);
  const valid = Number.isFinite(value) && value > 0 && (available === null || cents <= available);
  const payer = phone(me?.user.phone);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return setError(available !== null && cents > available ? `You can withdraw up to ${kes(available)}.` : 'Enter an amount.');
    const r = await run(() => post<{ message: string }>('/api/wallet/withdraw', { amount: value }));
    if (r) {
      toast(r.message);
      qc.invalidateQueries({ queryKey: ['wallet'] });
      qc.invalidateQueries({ queryKey: ['wallet-tx'] });
      onClose();
    }
  };
  return (
    <Sheet open onClose={onClose} title="Withdraw" caption="From my wallet">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Amount" error={error} hint={available !== null ? `Available to withdraw ${kes(available)}` : undefined}>
          {(id, aria) => <Input {...aria} id={id} prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(formatAmountInput(e.target.value))} className="!text-2xl font-extrabold" required autoFocus />}
        </Field>
        <p className="text-small text-ink-2">Goes straight to your own M-Pesa, <strong className="text-ink">{payer}</strong>.</p>
        <Button type="submit" block size="lg" loading={busy} disabled={!valid}>{valid ? `Withdraw ${kes(cents)} to M-Pesa` : 'Withdraw to M-Pesa'}</Button>
      </form>
    </Sheet>
  );
}
