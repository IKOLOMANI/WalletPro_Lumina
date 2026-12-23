import { useQuery } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import { ApiError, get } from '@/lib/api';
import { copyText } from '@/components/GroupNumber';
import { useHealth, useToast } from '@/lib/hooks';
import { CopyRow, type BankDetails } from '@/components/WalletSheets';
import { Button, Card, Sheet } from '@/components/ui';

// accountNumber is the BANK's account; the group's own number is groupAccountNumber and is the reference to type.
type GroupBankDetails = BankDetails & { groupName: string; groupAccountNumber?: string };

/** Pay into the group by bank transfer, with the group account number as the reference (SCRUM-105). */
export function GroupPayInSheet({ open, groupId, groupName, groupNumber, onClose }: { open: boolean; groupId: string; groupName: string; groupNumber?: string; onClose: () => void }) {
  const toast = useToast();
  const { data: health } = useHealth();
  const q = useQuery<BankDetails & { groupName: string }>({ queryKey: ['group-payin', groupId], queryFn: () => get(`/api/groups/${groupId}/payin`), enabled: open, retry: false });
  return (
    <Sheet open={open} onClose={onClose} title="Pay in by bank" caption={groupName}>
      {q.isPending ? (
        <p className="py-6 text-center text-small text-ink-2" role="status">Loading bank details…</p>
      ) : q.error instanceof ApiError && q.error.code === 'bank_deposits_unavailable' ? (
        <p className="rounded-md bg-sunken px-4 py-6 text-center text-small text-ink-2" role="status">Bank deposits aren't available yet. Pay with M-Pesa or from your wallet for now.</p>
      ) : q.isError ? (
        <div className="py-4 text-center" role="alert">
          <p className="text-small text-neg-700">We couldn't load the bank details. {q.error.message}</p>
          <Button variant="ghost" className="mt-2" onClick={() => q.refetch()}>Try again</Button>
        </div>
      ) : (
        <Details d={q.data as GroupBankDetails} demo={!!health?.demoMode} onCopyAll={async (text) => toast((await copyText(text)) ? 'Bank details copied' : "Couldn't copy. The details are on screen.", 'brand')} fallbackNumber={groupNumber} />
      )}
    </Sheet>
  );
}

function Details({ d, demo, onCopyAll, fallbackNumber }: { d: GroupBankDetails; demo: boolean; onCopyAll: (text: string) => void; fallbackNumber?: string }) {
  const ref = d.reference || d.groupAccountNumber || fallbackNumber || '';
  const all = [`Bank: ${d.bankName}${d.branch ? `, ${d.branch}` : ''}`, `Account name: ${d.accountName}`, `Account number: ${d.accountNumber}`, d.swift && `SWIFT: ${d.swift}`, `Reference: ${ref}`].filter(Boolean).join('\n');
  return (
    <div className="space-y-4">
      {demo && <p role="note" className="rounded-md bg-gold-50 p-3 text-small font-semibold text-gold-800 ring-1 ring-gold-300">Demo details: don't send real money.</p>}
      <p className="text-small font-semibold">Pay from your bank app, internet banking or a branch to:</p>
      <Card className="divide-y divide-line overflow-hidden">
        <CopyRow label="Bank" value={d.bankName + (d.branch ? `, ${d.branch}` : '')} />
        <CopyRow label="Account name" value={d.accountName} />
        <CopyRow label="Account number" value={d.accountNumber} />
        {d.swift && <CopyRow label="SWIFT" value={d.swift} />}
        <CopyRow label="Reference" value={ref} reference />
      </Card>
      <p className="text-small text-ink-2"><strong className="text-ink">Always use the group account number as the reference</strong>, or we can't match your money to the group. {(d.note ?? '').split(/(?<=\.)\s+/).filter((x) => x && !/reference/i.test(x)).join(' ') || "Members are told when it lands."}</p>
      <Button block onClick={() => onCopyAll(all)}><Copy className="h-5 w-5" aria-hidden /> Copy all details</Button>
    </div>
  );
}
