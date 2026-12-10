import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, Circle, Clock, X, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { dateTime, kes, SEAT_LABEL, timeLeft } from '@/lib/format';
import { useClock, useMe, useToast } from '@/lib/hooks';
import { Alert, Badge, Button, Card, Empty, ErrorState, Input, PageLoader, SkeletonList } from '@/components/ui';

const STATUS: Record<string, { label: string; tone: any }> = {
  pending: { label: 'Awaiting approvals', tone: 'warn' },
  approved: { label: 'Approved', tone: 'good' },
  processing: { label: 'Sending…', tone: 'brand' },
  paid: { label: 'Completed', tone: 'good' },
  rejected: { label: 'Rejected', tone: 'bad' },
  expired: { label: 'Expired', tone: 'neutral' },
  failed: { label: 'Failed — funds returned', tone: 'bad' },
};

export function SeatTrail({ approvals }: { approvals: any[] }) {
  return (
    <ol className="grid grid-cols-3 gap-2">
      {approvals.map((a) => (
        <li key={a.seat} className="rounded-md bg-sunken p-2.5 text-center">
          <span className="mx-auto flex h-6 w-6 items-center justify-center">
            {a.decision === 'approve' ? <CheckCircle2 className="h-6 w-6 text-pos-700" aria-label="Approved" /> : a.decision === 'reject' ? <XCircle className="h-6 w-6 text-neg-700" aria-label="Rejected" /> : <Circle className="h-6 w-6 text-line" aria-label="Waiting" />}
          </span>
          <p className="mt-1 text-caption font-semibold uppercase tracking-wide text-ink-2">{SEAT_LABEL[a.seat]}</p>
          <p className="truncate text-caption">{a.official ?? 'Vacant'}</p>
        </li>
      ))}
    </ol>
  );
}

/** BL-082: approve in one tap, reject with a reason in two. */
export function DecisionButtons({ r, onDone }: { r: any; onDone?: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const decide = async (decision: 'approve' | 'reject') => {
    setBusy(decision);
    try {
      const res = await post(`/api/outflows/${r.id}/decide`, { decision, reason: decision === 'reject' ? reason : undefined });
      toast(
        decision === 'reject' ? 'Rejected — the request is closed.'
          : res.approvals === 3 ? 'Third approval — the money is on its way.'
          : `Approved (${res.approvals} of 3).`,
        decision === 'reject' ? 'brand' : 'good',
      );
      qc.invalidateQueries();
      onDone?.();
    } catch (e: any) {
      toast(e.message, 'bad');
      qc.invalidateQueries();
    } finally {
      setBusy(null);
    }
  };
  if (rejecting) {
    return (
      <div className="space-y-2">
        <Input aria-label="Reason for rejecting" placeholder="Why are you rejecting this?" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => setRejecting(false)}>Back</Button>
          <Button variant="danger" disabled={reason.trim().length < 3} loading={busy === 'reject'} onClick={() => decide('reject')}>Confirm reject</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-2">
      <Button variant="danger-ghost" onClick={() => setRejecting(true)}><X className="h-4 w-4" aria-hidden /> Reject</Button>
      <Button variant="primary" loading={busy === 'approve'} onClick={() => decide('approve')}><Check className="h-4 w-4" aria-hidden /> Approve</Button>
    </div>
  );
}

export function RequestCard({ r, actionable }: { r: any; actionable?: boolean }) {
  const { now } = useClock();
  const s = STATUS[r.status] ?? { label: r.status, tone: 'neutral' };
  return (
    <Card className="p-4">
      <Link to={`/requests/${r.id}`} className="block">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-caption font-medium text-ink-2">{r.group_name}</p>
            <p className="font-semibold">{r.description}</p>
            <p className="text-sm text-ink-2">“{r.reason}”</p>
          </div>
          <p className="whitespace-nowrap text-lg font-bold tabular">{kes(r.amount)}</p>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-caption text-ink-2">
          <Badge tone={s.tone}>{s.label}</Badge>
          {r.status === 'pending' && <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" aria-hidden /> {timeLeft(r.expires_at, now)}</span>}
          <span>by {r.created_by_name} · {dateTime(r.created_at)}</span>
        </div>
        {r.status === 'failed' && r.failure_reason && <div className="mt-2"><Alert>{r.failure_reason}. The money is back in the group wallet.</Alert></div>}
        <div className="mt-3"><SeatTrail approvals={r.approvals} /></div>
      </Link>
      {actionable && <div className="mt-3"><DecisionButtons r={r} /></div>}
    </Card>
  );
}

export function ApprovalsPage() {
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<{ items: any[] }>({ queryKey: ['approvals'], queryFn: () => get('/api/approvals') });
  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">Approvals</h1>
      <p className="mt-1 text-ink-2">Money leaves a group only when all three officials approve. Requests expire after 72 hours.</p>
      <div className="mt-5 space-y-3">
        {isPending ? <Card><SkeletonList rows={2} /></Card> : isError ? (
          <Card><ErrorState title="We couldn't check for approvals" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>
        ) : data.items.length ? data.items.map((r) => <RequestCard key={r.id} r={r} actionable />) : (
          <Card><Empty icon={<CheckCircle2 className="h-6 w-6" />} title="Nothing waiting for you">When you're an official, payout and loan requests appear here.</Empty></Card>
        )}
      </div>
    </div>
  );
}

export function RequestPage() {
  const { id } = useParams();
  const { data: me } = useMe();
  const { data, isLoading, error } = useQuery<{ request: any }, Error>({ queryKey: ['request', id], queryFn: () => get(`/api/outflows/${id}`), refetchInterval: (q) => (q.state.data?.request.status === 'processing' ? 2000 : false) });
  if (isLoading) return <PageLoader />;
  if (error || !data) return <Alert>{error?.message ?? 'Not found'}</Alert>;
  const r = data.request;
  const mySeat = r.approvals.find((a: any) => a.official_id === me?.user.id);
  return (
    <div className="space-y-4">
      <Link to={`/groups/${r.group_id}?tab=requests`} className="text-sm font-semibold text-brand-600">← {r.group_name}</Link>
      <RequestCard r={r} actionable={r.status === 'pending' && !!mySeat && !mySeat.decision} />
      <Card className="p-4">
        <p className="mb-2 font-semibold">Decisions</p>
        <ul className="space-y-2 text-sm">
          {r.approvals.map((a: any) => (
            <li key={a.seat} className="flex gap-2">
              <span className="w-28 shrink-0 text-ink-2">{SEAT_LABEL[a.seat]}</span>
              <span>{a.decision ? <>{a.official} {a.decision === 'approve' ? 'approved' : 'rejected'} · {dateTime(a.at)}{a.reason && <> — “{a.reason}”</>}</> : <span className="text-ink-2">Waiting for {a.official ?? 'a vacant seat'}</span>}</span>
            </li>
          ))}
        </ul>
        {r.partner_ref && <p className="mt-3 text-caption text-ink-2">Payment reference {r.partner_ref}</p>}
      </Card>
    </div>
  );
}
