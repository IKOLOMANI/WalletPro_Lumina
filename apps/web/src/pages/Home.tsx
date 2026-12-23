import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useP2pEnabled, useP2pLoans, useP2pOffers } from '@/lib/p2p';
import { ArrowDownLeft, Bell, CalendarClock, ChevronRight, Clock, Hand, HandCoins, IdCard, Mail, Plus, Send, Users, Vote, WalletCards } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import DemoPanel from '@/components/DemoPanel';
import { get, post } from '@/lib/api';
import { dayLabel, greeting, kes, maskPhonesIn, SEAT_LABEL, time } from '@/lib/format';
import { useClock, useHealth, useMe, useToast } from '@/lib/hooks';
import { Avatar, Badge, Button, ButtonLink, Card, EmptyState, ErrorState, GroupAvatar, ListIcon, ListItem, Money, NeedsYouCard, Progress, Skeleton, SkeletonList } from '@/components/ui';
import { AddMoneySheet, WithdrawSheet } from '@/components/WalletSheets';
import { WalletHero } from '@/components/WalletCard';
import { SendSheet } from '@/components/SendSheet';
import { GroupNumber } from '@/components/GroupNumber';
import { LendSheet } from '@/components/LendSheet';
import type { Contributions } from './Contributions';

export type GroupRow = { id: string; name: string; purpose: string; status: string; balance: number; my_seat: string | null; member_count: number; awaiting_me: number; account_number?: string };
type Invite = { id: string; group_name: string; invited_by: string; expires_at: string };

export function GroupStatus({ status }: { status: string }) {
  if (status === 'active') return <Badge tone="good">Active</Badge>;
  if (status === 'pending_officials') return <Badge tone="warn">Setting up</Badge>;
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
    <div className="rounded-lg bg-surface p-4 shadow-e2 transition hover:shadow-e3">
      <Link to={`/groups/${g.id}`} className="block rounded-md">
        <div className="flex items-center gap-3">
          <GroupAvatar name={g.name} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold">{g.name}</p>
            <p className="text-small text-ink-3">
              {g.my_seat ? SEAT_LABEL[g.my_seat] : 'Member'} · {g.member_count} members
            </p>
            {/* Phones: the status chip sits under the caption so the name keeps the full width. */}
            {g.status !== 'active' && <span className="mt-1 block sm:hidden"><GroupStatus status={g.status} /></span>}
          </div>
          {g.status !== 'active' && <span className="hidden shrink-0 sm:block"><GroupStatus status={g.status} /></span>}
          <ChevronRight className="h-5 w-5 shrink-0 text-ink-3" aria-hidden />
        </div>
        <div className="mt-4">
          <p className="text-caption text-ink-3">Group wallet</p>
          <Money cents={g.balance} size="lg" />
        </div>
      </Link>
      {/* The Copy button sits outside the link: a button inside a link is not valid. */}
      {g.account_number && <div className="mt-3 border-t border-line pt-3"><GroupNumber number={g.account_number} groupName={g.name} compact /></div>}
    </div>
  );
}

type Approval = { id: string; amount: number; kind: string; group_name: string; reason: string | null; description: string };
type LoanItem = { loan: { id: string; status: string; group_name: string }; schedule: { due_date: string; total_due: number; total_paid: number; past_due: boolean }[] };
type Note = { id: string; kind: string; title: string; body: string; created_at: string; read_at: string | null; link: string | null };

const shortGroup = (name: string) => name.split(' ')[0];

/** The one thing that needs me, highest priority first (home.md §3). */
type Unpaid = { groupId: string; group: string; due: number };
function NeedsYou({ approvals, loans, kyc, unpaid }: { approvals: Approval[]; loans: LoanItem[]; kyc: string | undefined; unpaid: Unpaid | null }) {
  const { now } = useClock();
  const p2p = useP2pEnabled();
  const offers = useP2pOffers('borrower', 'offered', p2p).data?.offers ?? [];
  const p2pTaken = useP2pLoans('taken', p2p).data?.loans ?? [];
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
  if (offers.length) {
    const o = offers[0]!;
    return <NeedsYouCard to={`/p2p/offers/${o.id}`} icon={<HandCoins aria-hidden />} title="Loan offer" caption={`${o.lender.name} offered you ${kes(o.amount)}${offers.length > 1 ? ` · and ${offers.length - 1} more` : ''}`} />;
  }
  if (unpaid) return <NeedsYouCard to={`/groups/${unpaid.groupId}/contributions`} icon={<CalendarClock aria-hidden />} title="You haven't paid this period" caption={`${kes(unpaid.due)} · ${shortGroup(unpaid.group)}`} />;
  const soon = now.getTime() + 7 * 86400000;
  const owed = p2pTaken.find((l) => l.status !== 'repaid' && l.nextPayment && new Date(`${l.nextPayment.dueDate}T12:00:00Z`).getTime() <= soon);
  if (owed?.nextPayment) return <NeedsYouCard to={`/p2p/loans/${owed.id}`} icon={<HandCoins aria-hidden />} title={owed.overdueSince ? 'Loan repayment overdue' : 'Loan repayment due soon'} caption={`${kes(owed.nextPayment.amount)} to ${owed.counterparty.name}`} />;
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

function Tile({ icon, label, onClick, to, disabled }: { icon: React.ReactNode; label: string; onClick?: () => void; to?: string; disabled?: boolean }) {
  const cls = 'flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-lg bg-surface px-1 py-2 text-small font-semibold text-ink shadow-e1 transition hover:shadow-e2 disabled:opacity-50';
  const body = (<><span className="grid h-9 w-9 place-items-center rounded-full bg-brand-50 text-brand-700 [&>svg]:h-5 [&>svg]:w-5" aria-hidden>{icon}</span>{label}</>);
  return to ? <Link to={to} className={cls}>{body}</Link> : <button type="button" className={cls} onClick={onClick} disabled={disabled}>{body}</button>;
}

/** Send · Pay a group · Lend · Wallets (home.md §3). Lend appears only when peer lending is on. */
function QuickActions({ verified, onSend, onPay, onLend, lend }: { verified: boolean; onSend: () => void; onPay: () => void; onLend: () => void; lend: boolean }) {
  return (
    <nav aria-label="Quick actions" className={`grid gap-2 ${lend ? 'grid-cols-4' : 'grid-cols-3'}`}>
      <Tile icon={<Send />} label="Send" onClick={onSend} disabled={!verified} />
      <Tile icon={<Users />} label="Pay a group" onClick={onPay} disabled={!verified} />
      {lend && <Tile icon={<HandCoins />} label="Lend" onClick={onLend} disabled={!verified} />}
      <Tile icon={<WalletCards />} label="Wallets" to="/wallets" />
    </nav>
  );
}

/** One row per active group: the period, "X of Y paid" and my own status; unpaid first (payment-status.md). */
function ContributionsThisPeriod({ rows }: { rows: { g: GroupRow; c: Contributions }[] }) {
  if (!rows.length) return null;
  return (
    <section aria-label="Contributions this period">
      <h2 className="mb-2 text-heading">Contributions this period</h2>
      <Card className="divide-y divide-line">
        {rows.map(({ g, c }) => (
          <Link key={g.id} to={`/groups/${g.id}/contributions`} className="block px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 break-words font-semibold">{g.name}</p>
              <ChevronRight className="h-5 w-5 shrink-0 text-ink-3" aria-hidden />
            </div>
            <p className="text-small text-ink-2">{c.period.label} · <strong className="text-ink">{c.summary.paidCount} of {c.summary.memberCount} paid</strong> · {c.me.status === 'paid' ? <span className="font-semibold text-pos-700">You ✓ paid</span> : <span className="font-semibold text-gold-800">You haven't paid</span>}</p>
            <div className="mt-2"><Progress value={c.summary.paidCount} max={c.summary.memberCount} tone="good" label={`${g.name}: ${c.summary.paidCount} of ${c.summary.memberCount} paid`} /></div>
          </Link>
        ))}
      </Card>
    </section>
  );
}

export default function Home() {
  const { data: me } = useMe();
  const { data: health } = useHealth();
  const groups = useQuery<{ groups: GroupRow[]; invitations: Invite[] }>({ queryKey: ['groups'], queryFn: () => get('/api/groups') });
  const approvals = useQuery<{ items: Approval[] }>({ queryKey: ['approvals'], queryFn: () => get('/api/approvals') });
  const loans = useQuery<{ items: LoanItem[] }>({ queryKey: ['loans'], queryFn: () => get('/api/loans') });
  const notes = useQuery<{ items: Note[] }>({ queryKey: ['notifications'], queryFn: () => get('/api/me/notifications') });
  const [sheet, setSheet] = useState<'add' | 'withdraw' | 'send' | 'pay' | 'lend' | null>(null);
  const p2pOn = useP2pEnabled();
  const activeGroups = (groups.data?.groups ?? []).filter((g) => g.status === 'active');
  const contribQ = useQueries({ queries: activeGroups.map((g) => ({ queryKey: ['contributions', g.id, 'current'], queryFn: () => get<Contributions>(`/api/groups/${g.id}/contributions`), retry: false })) });
  const contribRows = activeGroups.flatMap((g, i) => (contribQ[i]?.data ? [{ g, c: contribQ[i]!.data! }] : []));
  contribRows.sort((a, b) => Number(a.c.me.status === 'paid') - Number(b.c.me.status === 'paid'));
  const firstUnpaid = contribRows.find((r) => r.c.me.status !== 'paid');
  const unpaid = firstUnpaid ? { groupId: firstUnpaid.g.id, group: firstUnpaid.g.name, due: Math.max(0, firstUnpaid.c.me.due - firstUnpaid.c.me.paid) } : null;

  const first = me?.user.full_name?.split(' ')[0];
  const kyc = me?.user.kyc_status;
  const unread = me?.unreadNotifications ?? 0;
  // Groups that need me first (an approval or an unpaid contribution), then the rest in the API's order (most recent activity).
  const needsMe = (g: GroupRow) => g.awaiting_me > 0 || contribRows.some((r) => r.g.id === g.id && r.c.me.status !== 'paid');
  const groupList = [...(groups.data?.groups ?? [])].sort((a, b) => Number(needsMe(b)) - Number(needsMe(a)));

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
          {/* Hero: my wallet as a card (SCRUM-104). Unverified: the card shows, its actions wait for KYC. */}
          <WalletHero onAdd={() => setSheet('add')} onWithdraw={() => setSheet('withdraw')} showSend={false} />

          <QuickActions verified={kyc === 'verified'} onSend={() => setSheet('send')} onPay={() => setSheet('pay')} onLend={() => setSheet('lend')} lend={p2pOn} />

          <NeedsYou approvals={approvals.data?.items ?? []} loans={loans.data?.items ?? []} kyc={kyc} unpaid={unpaid} />

          <ContributionsThisPeriod rows={contribRows} />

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

      <AddMoneySheet open={sheet === 'add'} onClose={() => setSheet(null)} />
      <WithdrawSheet open={sheet === 'withdraw'} onClose={() => setSheet(null)} />
      <SendSheet open={sheet === 'send'} onClose={() => setSheet(null)} />
      <SendSheet open={sheet === 'pay'} onClose={() => setSheet(null)} initialTab="group" />
      <LendSheet open={sheet === 'lend'} onClose={() => setSheet(null)} />
    </div>
  );
}
