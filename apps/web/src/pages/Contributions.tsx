import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { date, kes } from '@/lib/format';
import { useToast } from '@/lib/hooks';
import { Avatar, Badge, Button, Card, EmptyState, ErrorState, Progress, Skeleton, cx } from '@/components/ui';

// payment-status.md: who has paid this period's contribution, and officials' reminders (SCRUM-101).
// API: docs/api/payment-status.md. Amounts per member are only returned when the group lets members see them.

type Member = { userId: string; name: string; initials: string; status: 'paid' | 'partial' | 'unpaid'; badge: string; overdueDays: number; paid?: number; due?: number; paidAt?: string | null; extra?: number; remindedToday?: boolean };
export type Contributions = {
  group: { id: string; name: string };
  period: { key: string; label: string; isCurrent: boolean };
  summary: { memberCount: number; paidCount: number; partialCount: number; unpaidCount: number; collected: number; expected: number; dueDate: string; overdue: boolean };
  me: { status: 'paid' | 'partial' | 'unpaid'; paid: number; paidAt: string | null; due: number; overdueDays: number };
  members: Member[];
  canRemind: boolean;
  amountsVisible: boolean;
};

export const useContributions = (groupId: string, period?: string | null) =>
  useQuery<Contributions>({ queryKey: ['contributions', groupId, period ?? 'current'], queryFn: () => get(`/api/groups/${groupId}/contributions${period ? `?period=${encodeURIComponent(period)}` : ''}`), retry: false });

/** Group screen card: "December contributions · 4 of 5 paid", a bar and the people. Opens the full screen. */
export function ContributionsCard({ groupId }: { groupId: string }) {
  const { data } = useContributions(groupId);
  if (!data) return null;
  const { summary: s, period } = data;
  return (
    <Link to={`/groups/${groupId}/contributions`} className="block rounded-xl bg-surface p-4 shadow-e1">
      <div className="flex items-center justify-between gap-3">
        <p className="font-bold">{period.label} contributions</p>
        <ChevronRight className="h-5 w-5 text-ink-3" aria-hidden />
      </div>
      <p className="mt-1 text-small text-ink-2"><strong className="text-ink">{s.paidCount} of {s.memberCount} paid</strong> · due {date(s.dueDate)}</p>
      <div className="mt-3"><Progress value={s.paidCount} max={s.memberCount} tone="good" label={`${s.paidCount} of ${s.memberCount} paid`} /></div>
      <div className="mt-3 flex -space-x-2" aria-hidden>
        {data.members.slice(0, 8).map((m) => (
          <span key={m.userId} className={cx('relative rounded-full ring-2', m.status === 'paid' ? 'ring-pos-600' : 'ring-line')}>
            <Avatar name={m.name} size={32} />
            {m.status === 'paid' && <span className="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full bg-pos-600 text-white"><Check className="h-3 w-3" strokeWidth={3} /></span>}
          </span>
        ))}
      </div>
    </Link>
  );
}

const STATUS_TITLE = { unpaid: 'Not paid yet', partial: 'Partly paid', paid: 'Paid' } as const;

export default function ContributionsPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const period = params.get('period');
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isPending, isError, error, refetch, isFetching } = useContributions(id, period);
  const [busy, setBusy] = useState<string | null>(null);
  const remind = async (who: string) => {
    setBusy(who);
    try {
      const r = await post(`/api/groups/${id}/contributions/remind`, { userId: who });
      toast(r.sent?.length ? (r.sent.length === 1 ? 'Reminder sent' : `Reminders sent to ${r.sent.length} members`) : 'No reminder sent: they have already been reminded today or have paid.', r.sent?.length ? 'good' : 'brand');
      qc.invalidateQueries({ queryKey: ['contributions', id] });
    } catch (e: any) {
      toast(e.message, 'bad');
    } finally {
      setBusy(null);
    }
  };

  const groups = (['unpaid', 'partial', 'paid'] as const).map((st) => ({ st, rows: data?.members.filter((m) => m.status === st) ?? [] }));
  const unpaidRows = data?.members.filter((m) => m.status !== 'paid') ?? [];
  return (
    <div>
      <header className="-mx-4 mb-3 flex items-center gap-1 px-2 lg:mx-0 lg:px-0">
        <button type="button" onClick={() => (history.length > 1 ? nav(-1) : nav(`/groups/${id}`))} className="grid h-12 w-12 place-items-center rounded-full hover:bg-sunken" aria-label="Back"><ArrowLeft className="h-6 w-6" strokeWidth={1.75} /></button>
        <div className="min-w-0">
          <h1 className="truncate text-heading">{data ? `${data.period.label} contributions` : 'Contributions'}</h1>
          {data && <p className="truncate text-caption text-ink-2">{data.group.name}</p>}
        </div>
      </header>

      {isPending ? (
        <Card className="p-5" role="status" aria-label="Loading"><Skeleton className="h-8 w-40" /><Skeleton className="mt-4 h-3 w-full" /><Skeleton className="mt-6 h-40 w-full" /></Card>
      ) : isError ? (
        (error as any)?.status === 404 ? (
          <Card>
            {period ? (
              <EmptyState title="Nothing to show for that month" action={<Button variant="secondary" onClick={() => setParams({}, { replace: true })}>Back to this month</Button>}>The group didn't exist yet in that month.</EmptyState>
            ) : (
              <EmptyState title="This group doesn't have a regular contribution">Officials can set one in Group settings.</EmptyState>
            )}
          </Card>
        ) : (
          <Card><ErrorState title="We couldn't load these contributions" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>
        )
      ) : (
        <div className="space-y-4">
          {!data.period.isCurrent && <button type="button" onClick={() => setParams({}, { replace: true })} className="min-h-11 text-small font-bold text-brand-600">Back to this period</button>}
          <Card className="p-5">
            <p className="text-money-lg font-extrabold">{data.summary.paidCount} of {data.summary.memberCount} paid</p>
            <div className="mt-3"><Progress value={data.summary.paidCount} max={data.summary.memberCount} tone="good" label={`${data.summary.paidCount} of ${data.summary.memberCount} paid`} /></div>
            <p className="mt-3 text-small text-ink-2"><strong className="text-ink">{kes(data.summary.collected)}</strong> of {kes(data.summary.expected)} collected · due <strong className="text-ink">{date(data.summary.dueDate)}</strong></p>
            <div className="mt-4">
              {data.me.status === 'paid' ? (
                <p className="rounded-md bg-pos-50 px-4 py-3 text-small font-semibold text-pos-700">You paid {kes(data.me.paid)}{data.me.paidAt ? ` on ${date(data.me.paidAt)}` : ''} ✓</p>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-gold-50 px-4 py-3">
                  <p className="text-small font-semibold text-gold-800">{data.me.status === 'partial' ? `You've paid part · ${kes(data.me.due - data.me.paid)} to go` : `You haven't paid · ${kes(data.me.due)} due`}{data.me.overdueDays > 0 ? ` · ${data.me.overdueDays} ${data.me.overdueDays === 1 ? 'day' : 'days'} late` : ''}</p>
                  {data.period.isCurrent && <Button size="md" onClick={() => nav(`/groups/${id}?contribute=1`)}>Pay now</Button>}
                </div>
              )}
            </div>
          </Card>

          {groups.map(({ st, rows }) =>
            rows.length ? (
              <section key={st} aria-label={STATUS_TITLE[st]}>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h2 className="text-heading">{STATUS_TITLE[st]} ({rows.length})</h2>
                  {st === 'unpaid' && data.canRemind && data.period.isCurrent && unpaidRows.length > 1 && <Button size="sm" variant="secondary" loading={busy === 'all_unpaid'} onClick={() => remind('all_unpaid')}>Remind all unpaid</Button>}
                </div>
                <ul className="space-y-2">
                  {rows.map((m) => (
                    <li key={m.userId} className="flex min-h-14 items-center gap-3 rounded-md bg-surface px-3 py-2 shadow-e1">
                      <Avatar name={m.name} />
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold">{m.name}</p>
                        <p className={cx('text-caption', m.overdueDays > 0 && m.status !== 'paid' ? 'text-neg-700' : 'text-ink-2')}>
                          {m.status === 'paid'
                            ? `${m.paidAt ? `Paid ${date(m.paidAt)}` : 'Paid'}${data.amountsVisible && m.paid != null ? ` · ${kes(m.paid)}${m.extra ? ` (${kes(m.extra)} extra)` : ''}` : ''}`
                            : m.overdueDays > 0
                              ? `Overdue by ${m.overdueDays} ${m.overdueDays === 1 ? 'day' : 'days'}`
                              : data.amountsVisible && m.due != null ? (m.status === 'partial' ? `${kes(m.paid ?? 0)} of ${kes(m.due)}` : `${kes(m.due)} due`) : m.badge}
                        </p>
                      </div>
                      {m.status === 'paid' ? <Badge tone="good">Paid</Badge> : data.canRemind && data.period.isCurrent ? (
                        <Button size="sm" variant="secondary" disabled={m.remindedToday} loading={busy === m.userId} onClick={() => remind(m.userId)} aria-label={m.remindedToday ? `Reminded today: ${m.name}` : `Remind ${m.name}`}>{m.remindedToday ? 'Reminded today' : 'Remind'}</Button>
                      ) : <Badge tone={m.status === 'partial' ? 'warn' : 'neutral'}>{m.badge}</Badge>}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null,
          )}
        </div>
      )}
    </div>
  );
}
