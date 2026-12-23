import { Copy } from 'lucide-react';
import { useToast } from '@/lib/hooks';
import { Button } from '@/components/ui';

/** Copy text; falls back for browsers without the async clipboard (and non-secure origins). */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const t = document.createElement('textarea');
      t.value = text;
      t.setAttribute('readonly', '');
      t.style.position = 'fixed';
      t.style.opacity = '0';
      document.body.appendChild(t);
      t.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(t);
      return ok;
    } catch {
      return false;
    }
  }
}

/** The group's permanent account number with a Copy button (SCRUM-105). Members only: the API returns it only to them. */
export function GroupNumber({ number, groupName, compact }: { number: string; groupName: string; compact?: boolean }) {
  const toast = useToast();
  const copy = async () => {
    const ok = await copyText(number);
    toast(ok ? 'Group account number copied' : `Couldn't copy. The number is ${number}`, ok ? 'good' : 'bad');
  };
  return (
    <div className={compact ? 'flex items-center justify-between gap-2' : 'flex items-center justify-between gap-3 rounded-lg bg-surface p-4 shadow-e1'}>
      <div className="min-w-0">
        <p className="text-caption text-ink-3">Group account number</p>
        <p className="font-mono text-body font-semibold tracking-wide text-ink" data-testid="group-account-number">{number}</p>
      </div>
      <Button size={compact ? 'sm' : 'md'} variant="secondary" onClick={copy} aria-label={`Copy ${groupName} account number`}><Copy className="h-4 w-4" aria-hidden /> Copy</Button>
    </div>
  );
}
