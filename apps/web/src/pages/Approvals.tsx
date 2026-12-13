import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CheckCircle2, Clock, Info, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError, get, post } from '@/lib/api';
import { dateTime, expiresIn, kes, maskedPhone } from '@/lib/format';
import { useClock, useMe, useToast } from '@/lib/hooks';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Money, SeatDots, SeatTrail, Sheet, Skeleton, SkeletonList, cx, type SeatApproval, type Tone } from '@/components/ui';
import type { GroupRow } from './Home';

export type OutflowRequest = {
  id: string;
  group_id: string;
  group_name: string;
  kind: string;
  amount: number;
  status: string;
  reason: string | null;
  description: string;
  recipient_phone: string | null;
  recipient_name: string | null;
  bank_details: { bankName?: string; accountNumber?: string; accountName?: string } | null;
  source_name: string | null;
  created_by_name: string;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  failure_reason: string | null;
  partner_ref: string | null;
  approvals: SeatApproval[];
};

const STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Awaiting approvals', tone: 'warn' },
  approved: { label: 'Approved', tone: 'good' },
  processing: { label: 'Sending…', tone: 'brand' },
  paid: { label: 'Completed', tone: 'good' },
  rejected: { label: 'Rejected', tone: 'bad' },
  expired: { label: 'Expired', tone: 'neutral' },
  failed: { label: 'Failed — funds returned', tone: 'bad' },
};

const KIND: Record<string, string> = {
  payout_mpesa: 'M-Pesa payout',
  payout_bank: 'Bank payout',
  member_transfer: 'Transfer to a member',
  loan_disbursement: 'Loan release',
};

function kindLabel(r: OutflowRequest) {
  if (r.source_name && /pot/i.test(r.source_name) && !/wallet$/i.test(r.source_name)) return 'Pot withdrawal';
  return KIND[r.kind] ?? 'Payout';
}

function recipient(r: OutflowRequest) {
  if (r.kind === 'payout_mpesa') return `to ${maskedPhone(r.recipient_phone)}`;
  if (r.kind === 'payout_bank' && r.bank_details) return `to ${r.bank_details.bankName ?? 'bank'} ••• ${(r.bank_details.accountNumber ?? '').slice(-4)}`;
  if (r.kind === 'loan_disbursement') return `to ${r.recipient_name ?? 'the borrower'} (loan)`;
  return r.recipient_name ? `to ${r.recipient_name}` : '';
}

function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, tone: 'neutral' as Tone };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

/** Gold expiry banner; red text under 12 hours (A4). */
function ExpiryBanner({ r }: { r: OutflowRequest }) {
  const { now } = useClock();
  const e = expiresIn(r.expires_at, now);
  return (
    <div className="-mx-5 -mt-5 mb-4 flex items-center justify-between gap-3 rounded-t-xl bg-gold-50 px-5 py-3">
      <span className={cx('flex shrink-0 items-center gap-2 whitespace-nowrap text-small font-semibold', e.urgent ? 'text-neg-700' : 'text-gold-800')}>
        <Clock className="h-4 w-4" aria-hidden />
        {e.text}
      </span>
      <span className="min-w-0 truncate text-small text-ink-2">{r.group_name}</span>
    </div>
  );
}

/** Kind, amount, recipient, purpose quote and who asked: the top of every request card. */
function RequestSummary({ r }: { r: OutflowRequest }) {
  return (
    <>
      <p className="text-small text-ink-3">{kindLabel(r)}</p>
      <Money cents={r.amount} size="lg" className="block" />
      <p className="text-small text-ink-2">{recipient(r)}</p>
      {r.reason && <p className="mt-3 rounded-md bg-sunken px-4 py-3 text-small text-ink">“{r.reason}”</p>}
      <p className="mt-2 text-caption text-ink-3">Requested by {r.created_by_name} · {dateTime(r.created_at)}</p>
    </>
  );
}

/** Approve (one tap) and Reject… (always a confirm sheet with a reason). */
export function DecisionButtons({ r }: { r: OutflowRequest }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const decide = async (decision: 'approve' | 'reject') => {
    setBusy(decision);
    try {
      const res = await post(`/api/outflows/${r.id}/decide`, { decision, reason: decision === 'reject' ? reason.trim() : undefined });
      toast(
        decision === 'reject' ? 'Rejected — the request is closed.' : res.approvals === 3 ? 'Third approval — the money is on its way.' : `Approved (${res.approvals} of 3).`,
        decision === 'reject' ? 'brand' : 'good',
      );
      setRejecting(false);
      qc.invalidateQueries();
    } catch (e: any) {
      toast(e.message, 'bad');
      qc.invalidateQueries();
    } finally {
      setBusy(null);
    }
  };
  const what = r.kind === 'loan_disbursement' ? 'loan release' : 'payout';
  return (
    <div className="mt-5 space-y-1">
      <Button size="lg" block loading={busy === 'approve'} onClick={() => decide('approve')}>
        <Check className="h-5 w-5" aria-hidden /> Approve {kes(r.amount)}
      </Button>
      <Button variant="danger-ghost" block onClick={() => setRejecting(true)}>Reject…</Button>
      <Sheet open={rejecting} onClose={() => setRejecting(false)} title={`Reject this ${what}?`} caption={`${kes(r.amount)} · ${r.group_name}`}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim().length >= 5) decide('reject');
          }}
          className="space-y-4"
        >
          <Field label="Why are you rejecting it?" hint="At least 5 characters. Every member sees your reason.">
            {(id, aria) => (
              <textarea
                {...aria}
                id={id}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                className="w-full rounded-md border-[1.5px] border-line bg-surface px-4 py-3 text-body text-ink placeholder:text-ink-3 focus:border-brand-600 focus:outline-none focus:ring-4 focus:ring-brand-500/15"
                placeholder="The receipts don't match the amount…"
                autoFocus
              />
            )}
          </Field>
          <p className="text-small text-ink-2">The {kes(r.amount)} hold is released straight away.</p>
          <div className="grid grid-cols-2 gap-3">
            <Button type="button" variant="ghost" onClick={() => setRejecting(false)}>Keep it</Button>
            <Button type="submit" variant="danger" disabled={reason.trim().length < 5} loading={busy === 'reject'}>Reject {what}</Button>
          </div>
        </form>
      </Sheet>
    </div>
  );
}

/** What I can do here: decide, see my decision, or a note for non-officials. */
function MyPart({ r }: { r: OutflowRequest }) {
  const { data: me } = useMe();
  const mine = r.approvals.find((a) => a.official_id === me?.user.id);
  if (r.status === 'pending' && mine && !mine.decision) return <DecisionButtons r={r} />;
  if (mine?.decision === 'approve') {
    const waiting = r.approvals.filter((a) => !a.decision && a.official).map((a) => a.official!.split(' ')[0]);
    return (
      <p className="mt-5 rounded-md bg-pos-50 px-4 py-3 text-small font-semibold text-pos-700">
        You approved{mine.at ? ` · ${dateTime(mine.at)}` : ''}.{r.status === 'pending' && waiting.length ? ` Waiting for ${waiting.join(' and ')}.` : ''}
      </p>
    );
  }
  if (mine?.decision === 'reject') return <p className="mt-5 rounded-md bg-neg-50 px-4 py-3 text-small font-semibold text-neg-700">You rejected this request{mine.at ? ` · ${dateTime(mine.at)}` : ''}.</p>;
  if (!mine && r.status === 'pending') return <p className="mt-5 rounded-md bg-sunken px-4 py-3 text-small text-ink-2">Only the group's officials can approve.</p>;
  return null;
}

function Outcome({ r }: { r: OutflowRequest }) {
  if (r.status === 'failed') return <div className="mt-4"><Alert>{r.failure_reason ?? 'The payout failed'}. The money is back in the group wallet.</Alert></div>;
  if (r.status === 'paid') return <p className="mt-4 rounded-md bg-pos-50 px-4 py-3 text-small font-semibold text-pos-700">Completed{r.partner_ref ? ` · reference ${r.partner_ref}` : ''}</p>;
  if (r.status === 'processing') return <p className="mt-4 rounded-md bg-brand-50 px-4 py-3 text-small font-semibold text-brand-700" aria-live="polite">Sending… the money is on its way.</p>;
  return null;
}

/** Full approval card (Approvals list and request detail). */
export function ApprovalCard({ r, link = true }: { r: OutflowRequest; link?: boolean }) {
  const { data: me } = useMe();
  const body = (
    <>
      <RequestSummary r={r} />
      <div className="mt-5"><SeatTrail approvals={r.approvals} meId={me?.user.id} waitingOn={r.status === 'pending'} /></div>
    </>
  );
  return (
    <article aria-label={`${kindLabel(r)} ${kes(r.amount)}, ${r.group_name}`}>
    <Card className="overflow-hidden rounded-xl p-5 shadow-e2">
      {r.status === 'pending' ? <ExpiryBanner r={r} /> : <div className="mb-3 flex items-center justify-between gap-3"><StatusBadge status={r.status} /><span className="truncate text-small text-ink-2">{r.group_name}</span></div>}
      {link ? <Link to={`/requests/${r.id}`} className="block rounded-md">{body}</Link> : body}
      <Outcome r={r} />
      <MyPart r={r} />
    </Card>
    </article>
  );
}

/** Compact card for a group's Requests tab: amount, purpose, three dots, status, expiry. */
export function RequestCard({ r }: { r: OutflowRequest }) {
  const { now } = useClock();
  const e = expiresIn(r.expires_at, now);
  return (
    <Card className="p-4">
      <Link to={`/requests/${r.id}`} className="block">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-caption text-ink-3">{kindLabel(r)} {recipient(r)}</p>
            <p className="truncate font-semibold">{r.reason ?? r.description}</p>
          </div>
          <Money cents={r.amount} size="md" />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <StatusBadge status={r.status} />
          <SeatDots approvals={r.approvals} />
          {r.status === 'pending' && <span className={cx('flex items-center gap-1 text-caption', e.urgent ? 'text-neg-700' : 'text-ink-3')}><Clock className="h-3.5 w-3.5" aria-hidden /> {e.text}</span>}
        </div>
        {r.status === 'failed' && <div className="mt-3"><Alert>{r.failure_reason ?? 'The payout failed'}. The money is back in the group wallet.</Alert></div>}
      </Link>
    </Card>
  );
}

/** Three numbered steps for the request's current state. */
function NextSteps({ r }: { r: OutflowRequest }) {
  const { data: me } = useMe();
  const mine = r.approvals.find((a) => a.official_id === me?.user.id);
  const approved = r.approvals.filter((a) => a.decision === 'approve').length;
  const others = r.approvals.filter((a) => !a.decision && a.official_id !== me?.user.id).map((a) => a.official?.split(' ')[0] ?? 'the vacant seat');
  const sent = r.kind === 'loan_disbursement' ? 'the loan is sent to the borrower and the schedule starts' : `${kes(r.amount)} is sent ${recipient(r)} and every member gets an SMS`;
  const more = (n: number) => (n === 1 ? 'one more official' : `${n} more officials`);
  const steps =
    r.status === 'pending'
      ? mine && !mine.decision
        ? [
            approved ? `${approved} of 3 officials ${approved === 1 ? 'has' : 'have'} approved.` : 'All three officials must approve. You can be first.',
            others.length ? `When you approve, it still needs ${more(others.length)}: ${others.join(' and ')}.` : 'Yours is the last approval needed.',
            `Then ${sent}. If you reject, the hold is released straight away.`,
          ]
        : mine?.decision === 'approve'
          ? ['You approved.', others.length ? `It still needs ${more(others.length)}: ${others.join(' and ')}.` : 'The last approval is being recorded.', `Then ${sent}.`]
          : [`${approved} of 3 officials ${approved === 1 ? 'has' : 'have'} approved.`, others.length ? `Waiting for ${others.join(' and ')}. One rejection closes the request.` : 'The last approval is being recorded.', `Then ${sent}.`]
      : r.status === 'processing'
        ? ['All three officials approved.', 'The payment partner is sending the money now.', 'You will see Completed, or Failed with the money returned.']
        : r.status === 'paid'
          ? ['All three officials approved.', 'The money was sent.', 'Every member was told by SMS.']
          : r.status === 'failed'
            ? ['All three officials approved.', `The payment failed: ${r.failure_reason ?? 'no reason given'}.`, `${kes(r.amount)} is back in the group wallet.`]
            : r.status === 'rejected'
              ? ['An official rejected the request.', 'The hold was released straight away.', 'An official can create a new request if needed.']
              : ['The request expired after 72 hours.', 'The hold was released.', 'An official can create it again.'];
  return (
    <ol className="space-y-3">
      {steps.map((s, i) => (
        <li key={i} className="flex gap-3 text-small text-ink-2">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-100 text-caption font-bold text-brand-800">{i + 1}</span>
          <span className="pt-1">{s}</span>
        </li>
      ))}
    </ol>
  );
}

type Filter = 'needs' | 'waiting' | 'done';

/** Requests in my groups that I already approved (waiting) or that finished in the last 30 days (done). */
function useMyRequests(enabled: boolean) {
  const { data: me } = useMe();
  const { now } = useClock();
  const groups = useQuery<{ groups: GroupRow[] }>({ queryKey: ['groups'], queryFn: () => get('/api/groups'), enabled });
  const officialGroups = (groups.data?.groups ?? []).filter((g) => g.my_seat);
  const lists = useQueries({
    queries: officialGroups.map((g) => ({ queryKey: ['outflows', g.id], queryFn: () => get<{ items: OutflowRequest[] }>(`/api/groups/${g.id}/outflows`), enabled })),
  });
  const all = lists.flatMap((l) => l.data?.items ?? []);
  const since = now.getTime() - 30 * 86400000;
  return {
    isPending: groups.isPending || lists.some((l) => l.isPending),
    isError: groups.isError || lists.some((l) => l.isError),
    error: groups.error ?? lists.find((l) => l.error)?.error,
    refetch: () => {
      groups.refetch();
      lists.forEach((l) => l.refetch());
    },
    waiting: all.filter((r) => r.status === 'pending' && r.approvals.some((a) => a.official_id === me?.user.id && a.decision === 'approve')),
    done: all.filter((r) => r.status !== 'pending' && new Date(r.decided_at ?? r.created_at).getTime() >= since),
    isOfficial: officialGroups.length > 0,
    groupsLoaded: !groups.isPending,
  };
}

export function ApprovalsPage() {
  const [filter, setFilter] = useState<Filter>('needs');
  const needs = useQuery<{ items: OutflowRequest[] }>({ queryKey: ['approvals'], queryFn: () => get('/api/approvals') });
  const mine = useMyRequests(true);
  const counts = { needs: needs.data?.items.length ?? 0, waiting: mine.waiting.length, done: mine.done.length };
  const list = filter === 'needs' ? needs.data?.items ?? [] : filter === 'waiting' ? mine.waiting : mine.done;
  const pending = filter === 'needs' ? needs.isPending : mine.isPending;
  const failed = filter === 'needs' ? needs.isError : mine.isError;
  const err = filter === 'needs' ? needs.error : mine.error;
  const retry = () => (filter === 'needs' ? needs.refetch() : mine.refetch());

  return (
    <div>
      <h1 className="text-title">Approvals</h1>
      <p className="mt-1 text-small text-ink-2">Money leaves a group only when all three officials approve.</p>

      <div className="mt-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Show">
        {([['needs', 'Needs you'], ['waiting', 'Waiting'], ['done', 'Done']] as const).map(([v, label]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={filter === v}
            onClick={() => setFilter(v)}
            className={cx('flex h-10 items-center gap-1.5 rounded-full px-4 text-small font-semibold transition', filter === v ? 'bg-brand-800 text-white' : 'bg-surface text-ink-2 shadow-e1 hover:text-ink')}
          >
            {label}
            {v !== 'done' && counts[v] > 0 && <span className={cx('rounded-full px-1.5 text-xs font-bold', filter === v ? 'bg-gold-400 text-brand-950' : 'bg-sunken text-ink-2')}>{counts[v]}</span>}
          </button>
        ))}
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[1.1fr_1fr] lg:gap-8">
        <div className="min-w-0 space-y-4">
          {pending ? (
            <Card className="p-5" role="status" aria-label="Loading">
              <Skeleton className="h-4 w-24" /><Skeleton className="mt-3 h-8 w-40" /><Skeleton className="mt-3 h-12 w-full rounded-md" />
              <div className="mt-5"><SkeletonList rows={3} className="-mx-4" /></div>
            </Card>
          ) : failed ? (
            <Card><ErrorState title="We couldn't check for approvals" error={err} onRetry={retry} /></Card>
          ) : list.length ? (
            list.map((r) => <ApprovalCard key={r.id} r={r} />)
          ) : filter === 'needs' ? (
            mine.groupsLoaded && !mine.isOfficial ? (
              <Card><EmptyState icon={<ShieldCheck />} title="Approvals are for group officials">When you're elected Chairperson, Treasurer or Secretary, requests you need to approve appear here.</EmptyState></Card>
            ) : (
              <Card><EmptyState icon={<CheckCircle2 />} title="You're all caught up">New payout and loan requests will appear here.</EmptyState></Card>
            )
          ) : (
            <Card><EmptyState icon={<CheckCircle2 />} title={filter === 'waiting' ? 'Nothing waiting on others' : 'Nothing finished in the last 30 days'} /></Card>
          )}
        </div>
        {!!list.length && (
          <aside className="hidden lg:block">
            <Card className="sticky top-6 p-5">
              <p className="mb-4 flex items-center gap-2 text-heading"><Info className="h-5 w-5 text-brand-600" aria-hidden /> What happens next</p>
              <NextSteps r={list[0]!} />
            </Card>
          </aside>
        )}
      </div>
    </div>
  );
}

export function RequestPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<{ request: OutflowRequest }, Error>({
    queryKey: ['request', id],
    queryFn: () => get(`/api/outflows/${id}`),
    refetchInterval: (q) => (q.state.data?.request.status === 'processing' ? 2000 : false),
  });
  return (
    <div>
      <header className="-mx-4 mb-2 flex items-center gap-1 px-2 lg:mx-0 lg:px-0">
        <button type="button" onClick={() => (history.length > 1 ? nav(-1) : nav('/approvals'))} className="grid h-12 w-12 place-items-center rounded-full hover:bg-sunken" aria-label="Back">
          <ArrowLeft className="h-6 w-6" strokeWidth={1.75} />
        </button>
        <h1 className="text-heading">Request</h1>
      </header>
      {isPending ? (
        <Card className="p-5" role="status" aria-label="Loading"><Skeleton className="h-8 w-40" /><Skeleton className="mt-4 h-24 w-full" /></Card>
      ) : isError ? (
        (error as ApiError)?.status === 404 ? (
          <Card><ErrorState title="This request isn't available" error="It may belong to a group you're not in, or the link is out of date." /></Card>
        ) : (
          <Card><ErrorState title="We couldn't load this request" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>
        )
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr] lg:gap-8">
          <div className="min-w-0 space-y-3">
            <ApprovalCard r={data.request} link={false} />
            <Link to={`/groups/${data.request.group_id}?tab=requests`} className="flex min-h-12 items-center text-small font-bold text-brand-600">All requests in {data.request.group_name}</Link>
          </div>
          <details className="group rounded-lg bg-surface p-5 shadow-e1 lg:open:block" open>
            <summary className="flex cursor-pointer list-none items-center gap-2 text-heading"><Info className="h-5 w-5 text-brand-600" aria-hidden /> What happens next</summary>
            <div className="mt-4"><NextSteps r={data.request} /></div>
          </details>
        </div>
      )}
    </div>
  );
}
