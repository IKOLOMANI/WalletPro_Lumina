import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Bell, CalendarClock, ChevronRight, Clock, Hand, IdCard, Mail, Plus, ShieldCheck, TrendingUp, Users, Vote } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import DemoPanel from '@/components/DemoPanel';
import { StkSheet, type Checkout } from '@/components/Mpesa';
import { get, post } from '@/lib/api';
import { dayLabel, greeting, kes, maskPhonesIn, pct, SEAT_LABEL, time } from '@/lib/format';
import { useClock, useHealth, useMe, useToast } from '@/lib/hooks';
import { Avatar, Badge, Button, ButtonLink, Card, EmptyState, ErrorState, GroupAvatar, HeroCard, HeroSkeleton, ListIcon, ListItem, Money, NeedsYouCard, Skeleton, SkeletonList } from '@/components/ui';
import { MoveSheet, type Account } from './Savings';

export type GroupRow = { id: string; name: string; purpose: string; status: string; balance: number; my_seat: string | null; member_count: number; awaiting_me: number };
type Invite = { id: string; group_name: string; invited_by: string; expires_at: string };

export function GroupStatus({ status }: { status: string }) {
  if (status === 'active') return <Badge tone="good">Active</Badge>;
  if (status === 'pending_officials') return <Badge tone="warn">Pending officials</Badge>;
  return <Badge>{status}</Badge>;
}

export function InvitationCard({ inv }: { inv: Invite }) {
  const qc = useQueryClient();
  const toast = useToast();
  const respond = async (accept: boolean) => {
    try {
      await post('/api/invitations/respond', { invitationId: inv.id, accept });
      toast(accept ? `You joined ${inv.group_name}` : 'Invitation declined', accept ? 'good' : 'brand');
      qc.invalidateQueries();
    } catch (e: any) {
      toast(e.message, 'bad');
    }
  };
  return (
    <Card className="p-4">
      <div className="flex items-center gap-3">
        <ListIcon tone="group"><Mail aria-hidden /></ListIcon>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{inv.group_name}</p>
          <p className="text-caption text-ink-3">Invited by {inv.invited_by}</p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button size="sm" variant="secondary" onClick={() => respond(false)}>Decline</Button>
        <Button size="sm" onClick={() => respond(true)}>Join</Button>
      </div>
    </Card>
  );
}

/** Group card (home.md §4): avatar, name, role and size, wallet balance. */
export function GroupCard({ g }: { g: GroupRow }) {
  return (
    <Link to={`/groups/${g.id}`} className="block rounded-lg bg-surface p-4 shadow-e2 transition hover:shadow-e3">
      <div className="flex items-center gap-3">
        <GroupAvatar name={g.name} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold">{g.name}</p>
          <p className="text-small text-ink-3">
            {g.my_seat ? SEAT_LABEL[g.my_seat] : 'Member'} · {g.member_count} members
          </p>
        </div>
        {g.status !== 'active' && <GroupStatus status={g.status} />}
        <ChevronRight className="h-5 w-5 shrink-0 text-ink-3" aria-hidden />
      </div>
      <div className="mt-4">
        <p className="text-caption text-ink-3">Group wallet</p>
        <Money cents={g.balance} size="lg" />
      </div>
      {/* [API] "4 of 5 paid this month" needs a per-group contribution count; hidden until then. */}
    </Link>
  );
}

type Approval = { id: string; amount: number; kind: string; group_name: string; reason: string | null; description: string };
type LoanItem = { loan: { id: string; status: string; group_name: string }; schedule: { due_date: string; total_due: number; total_paid: number; past_due: boolean }[] };
type Note = { id: string; kind: string; title: string; body: string; created_at: string; read_at: string | null; link: string | null };

const shortGroup = (name: string) => name.split(' ')[0];

/** The one thing that needs me, highest priority first (home.md §3). */
function NeedsYou({ approvals, loans, kyc }: { approvals: Approval[]; loans: LoanItem[]; kyc: string | undefined }) {
  const { now } = useClock();
  if (approvals.length) {
    const a = approvals[0]!;
    const more = approvals.length - 1;
    const what = a.kind.startsWith('loan') ? 'loan release' : 'payout';
    return (
      <NeedsYouCard
        to={more ? '/approvals' : `/requests/${a.id}`}
        icon={<Hand aria-hidden />}
        title="Approval needed"
        caption={`${kes(a.amount)} ${what} · ${shortGroup(a.group_name)}${more ? ` · and ${more} more` : ''}`}
      />
    );
  }
  const soon = now.getTime() + 7 * 86400000;
  for (const l of loans) {
    if (l.loan.status !== 'active') continue;
    const next = l.schedule.find((s) => s.total_paid < s.total_due);
    if (next && (next.past_due || new Date(`${next.due_date}T12:00:00Z`).getTime() <= soon)) {
      const d = new Date(`${next.due_date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      return <NeedsYouCard to={`/loans/${l.loan.id}`} icon={<CalendarClock aria-hidden />} title={next.past_due ? 'Repayment overdue' : `Repayment due ${d}`} caption={`${kes(next.total_due - next.total_paid)} · ${l.loan.group_name}`} />;
    }
  }
  if (kyc && kyc !== 'verified' && kyc !== 'in_review') return <NeedsYouCard to="/verify" icon={<IdCard aria-hidden />} title="Verify your identity to start" caption="Needed before you can join a group or move money" />;
  return null;
}

const noteIcon = (kind: string) =>
  kind.includes('approval') || kind.includes('vote') ? (
    <ListIcon tone="pending"><Clock aria-hidden /></ListIcon>
  ) : kind.includes('contribution') || kind.includes('deposit') || kind.includes('credited') ? (
    <ListIcon tone="in"><ArrowDownLeft aria-hidden /></ListIcon>
  ) : kind.includes('payout') || kind.includes('loan') ? (
    <ListIcon tone="group"><Users aria-hidden /></ListIcon>
  ) : (
    <ListIcon><Bell aria-hidden /></ListIcon>
  );

/** Recent activity, grouped by day (home.md §5). */
function Activity({ notes }: { notes: Note[] }) {
  const days: [string, Note[]][] = [];
  for (const n of notes.slice(0, 5)) {
    const d = dayLabel(n.created_at);
    const last = days[days.length - 1];
    if (last && last[0] === d) last[1].push(n);
    else days.push([d, [n]]);
  }
  return (
    <Card className="pb-1">
      {days.map(([d, items]) => (
        <div key={d}>
          <p className="px-4 pt-4 text-caption text-ink-3">{d}</p>
          <ul className="divide-y divide-line">
            {items.map((n) => (
              <li key={n.id}>
                <ListItem to={n.link ?? '/notifications'} leading={noteIcon(n.kind)} title={n.title} meta={<span className="flex min-w-0 gap-1"><span className="truncate">{maskPhonesIn(n.body)}</span><span className="shrink-0">· {time(n.created_at)}</span></span>} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Card>
  );
}

export default function Home() {
  const { data: me } = useMe();
  const { data: health } = useHealth();
  const groups = useQuery<{ groups: GroupRow[]; invitations: Invite[] }>({ queryKey: ['groups'], queryFn: () => get('/api/groups') });
  const savings = useQuery<{ accounts: Account[]; products: { name: string; annual_rate_bps: number }[]; wallet: { balance: number } }>({ queryKey: ['savings'], queryFn: () => get('/api/savings') });
  const approvals = useQuery<{ items: Approval[] }>({ queryKey: ['approvals'], queryFn: () => get('/api/approvals') });
  const loans = useQuery<{ items: LoanItem[] }>({ queryKey: ['loans'], queryFn: () => get('/api/loans') });
  const notes = useQuery<{ items: Note[] }>({ queryKey: ['notifications'], queryFn: () => get('/api/me/notifications') });
  const [sheet, setSheet] = useState<{ kind: 'deposit' | 'wallet'; account?: Account } | null>(null);
  const [checkout, setCheckout] = useState<Checkout | null>(null);

  const first = me?.user.full_name?.split(' ')[0];
  const kyc = me?.user.kyc_status;
  const unread = me?.unreadNotifications ?? 0;
  const accounts = savings.data?.accounts ?? [];
  const total = accounts.reduce((s, a) => s + a.balance, 0);
  const best = [...accounts].sort((a, b) => b.annual_rate_bps - a.annual_rate_bps)[0];
  const bestRate = Math.max(0, ...(savings.data?.products ?? []).map((p) => p.annual_rate_bps));
  const wallet = savings.data?.wallet.balance ?? 0;
  const groupList = groups.data?.groups ?? [];

  return (
    <div>
      {/* Page header: avatar, greeting, demo pill, bell (home.md §1). Desktop keeps the sidebar avatar. */}
      <header className="flex items-center justify-between gap-3 pb-5 pt-3 lg:pt-8">
        <div className="flex min-w-0 items-center gap-3">
          <NavLink to="/profile" className="shrink-0 rounded-full lg:hidden">
            <Avatar name={me?.user.full_name} size={44} />
            <span className="sr-only">Profile</span>
          </NavLink>
          <div className="min-w-0">
            <p className="text-small text-ink-3">{greeting()}</p>
            <h1 className="truncate text-heading lg:text-title">{first ?? ''}</h1>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {health?.demoMode && (
            <span className="lg:hidden">
              <DemoPanel trigger="header" />
            </span>
          )}
          <NavLink to="/notifications" className="relative grid h-12 w-12 place-items-center rounded-full bg-surface text-ink-2 shadow-e1 hover:text-ink" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
            <Bell className="h-[22px] w-[22px]" strokeWidth={1.75} />
            {!!unread && <span className="absolute right-3 top-3 h-2.5 w-2.5 rounded-full bg-neg-500 ring-2 ring-surface" />}
          </NavLink>
        </div>
      </header>

      <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr] lg:gap-8">
        <div className="min-w-0 space-y-5">
          {/* Hero: my savings, or the verify prompt for an unverified user */}
          {kyc && kyc !== 'verified' ? (
            <Card className="border border-gold-300 bg-gold-50 p-5">
              <div className="flex items-start gap-4">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-gold-400 text-brand-950"><ShieldCheck className="h-6 w-6" aria-hidden /></span>
                <div>
                  <p className="text-heading">{kyc === 'in_review' ? 'Your identity is being reviewed' : 'Verify your identity'}</p>
                  <p className="mt-1 text-small text-ink-2">{kyc === 'in_review' ? 'We will let you know within 1 business day.' : 'Needed before you can join a group, save or move money.'}</p>
                </div>
              </div>
              {kyc !== 'in_review' && <ButtonLink to="/verify" block className="mt-4">Verify now</ButtonLink>}
            </Card>
          ) : savings.isPending ? (
            <HeroSkeleton />
          ) : savings.isError ? (
            <Card><ErrorState title="We couldn't load your savings" error={savings.error} onRetry={() => savings.refetch()} retrying={savings.isFetching} home={false} /></Card>
          ) : (
            <HeroCard label="My savings">
              <Money cents={total} size="xl" className="mt-1 block" />
              <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-caption text-gold-300">
                <TrendingUp className="h-4 w-4" aria-hidden />
                {best ? `Earning ${pct(best.annual_rate_bps)} a year · ${best.product}` : `Start saving and earn ${pct(bestRate)} a year`}
              </p>
              {wallet > 0 && (
                <button type="button" onClick={() => setSheet({ kind: 'wallet' })} className="mt-3 flex min-h-12 items-center gap-1 text-small text-brand-200 hover:text-white">
                  Wallet {kes(wallet)} · Withdraw to M-Pesa <ChevronRight className="h-4 w-4" aria-hidden />
                </button>
              )}
              <div className="mt-6 grid grid-cols-2 gap-3">
                {best ? (
                  <Button variant="accent" onClick={() => setSheet({ kind: 'deposit', account: best })}><Plus className="h-5 w-5" aria-hidden /> Save</Button>
                ) : (
                  <ButtonLink to="/money" variant="accent"><Plus className="h-5 w-5" aria-hidden /> Save</ButtonLink>
                )}
                <ButtonLink to="/money" variant="on-dark"><ArrowUpRight className="h-5 w-5" aria-hidden /> Withdraw</ButtonLink>
              </div>
            </HeroCard>
          )}

          <NeedsYou approvals={approvals.data?.items ?? []} loans={loans.data?.items ?? []} kyc={kyc} />

          {!!groups.data?.invitations.length && (
            <section>
              <h2 className="mb-3 text-heading">Invitations</h2>
              <div className="space-y-3">{groups.data.invitations.map((i) => <InvitationCard key={i.id} inv={i} />)}</div>
            </section>
          )}

          <section>
            <div className="mb-1 flex items-center justify-between">
              <h2 className="text-heading">My groups</h2>
              <ButtonLink to="/groups/new" variant="ghost" className="-mr-3"><Plus className="h-4 w-4" aria-hidden /> New group</ButtonLink>
            </div>
            {groups.isPending ? (
              <Card className="p-4" role="status" aria-label="Loading">
                <div className="flex items-center gap-3"><Skeleton className="h-12 w-12 rounded-md" /><span className="flex-1 space-y-2"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-3 w-1/3" /></span></div>
                <Skeleton className="mt-4 h-3 w-20" /><Skeleton className="mt-2 h-7 w-40" />
              </Card>
            ) : groups.isError ? (
              <Card><ErrorState title="We couldn't load your groups" error={groups.error} onRetry={() => groups.refetch()} retrying={groups.isFetching} home={false} /></Card>
            ) : groupList.length ? (
              <div className="space-y-3">
                {groupList.slice(0, 3).map((g) => <GroupCard key={g.id} g={g} />)}
                {groupList.length > 3 && <ButtonLink to="/groups" variant="ghost" block>See all groups</ButtonLink>}
              </div>
            ) : (
              <Card>
                <EmptyState icon={<Users />} title="You're not in a group yet" action={<div className="flex flex-wrap justify-center gap-2"><ButtonLink to="/groups/new">Create a group</ButtonLink><ButtonLink to="/groups" variant="secondary">Join with a code</ButtonLink></div>}>
                  Create a group for your chama, or ask a member to invite you.
                </EmptyState>
              </Card>
            )}
          </section>
        </div>

        <section className="min-w-0">
          <div className="mb-1 flex items-center justify-between lg:mt-0">
            <h2 className="text-heading">Recent activity</h2>
            <ButtonLink to="/notifications" variant="ghost" className="-mr-3">See all</ButtonLink>
          </div>
          {notes.isPending ? (
            <Card><SkeletonList rows={3} /></Card>
          ) : notes.isError ? (
            <Card><ErrorState title="We couldn't load your activity" error={notes.error} onRetry={() => notes.refetch()} retrying={notes.isFetching} home={false} /></Card>
          ) : notes.data.items.length ? (
            <Activity notes={notes.data.items} />
          ) : (
            <Card><EmptyState icon={<Vote />} title="Nothing yet">Contributions, approvals and payouts will show up here.</EmptyState></Card>
          )}
        </section>
      </div>

      {sheet && <MoveSheet sheet={sheet} onClose={() => setSheet(null)} onCheckout={(c) => { setSheet(null); setCheckout(c); }} />}
      <StkSheet checkout={checkout} onClose={() => setCheckout(null)} title="Save with M-Pesa" />
    </div>
  );
}
