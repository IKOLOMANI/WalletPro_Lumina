import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, BadgeAlert, CheckSquare, ChevronRight, Mail, Plus, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { dateTime, kes, SEAT_LABEL } from '@/lib/format';
import { useMe, useToast } from '@/lib/hooks';
import { Badge, Button, ButtonLink, Card, Empty, ErrorState, PageLoader, SectionTitle, SkeletonList } from '@/components/ui';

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
    <Card className="flex items-center gap-3 p-4">
      <Mail className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{inv.group_name}</p>
        <p className="text-sm text-ink-2">Invited by {inv.invited_by}</p>
      </div>
      <Button size="sm" variant="secondary" onClick={() => respond(false)}>Decline</Button>
      <Button size="sm" onClick={() => respond(true)}>Join</Button>
    </Card>
  );
}

export function GroupCard({ g }: { g: GroupRow }) {
  return (
    <Link to={`/groups/${g.id}`}>
      <Card className="flex items-center gap-3 p-4 transition hover:border-brand-600/40">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-600">
          <Users className="h-5 w-5" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate font-semibold">{g.name}</p>
          </div>
          <p className="text-sm text-ink-2">
            {g.member_count} members{g.my_seat && <> · {SEAT_LABEL[g.my_seat]}</>}
          </p>
          <div className="mt-1 flex gap-1.5">
            <GroupStatus status={g.status} />
            {!!g.awaiting_me && <Badge tone="bad">{g.awaiting_me} to approve</Badge>}
          </div>
        </div>
        <div className="text-right">
          <p className="font-semibold tabular">{kes(g.balance)}</p>
          <ChevronRight className="ml-auto mt-1 h-4 w-4 text-ink-2" aria-hidden />
        </div>
      </Card>
    </Link>
  );
}

export default function Home() {
  const { data: me } = useMe();
  const groups = useQuery<{ groups: GroupRow[]; invitations: Invite[] }>({ queryKey: ['groups'], queryFn: () => get('/api/groups') });
  const savings = useQuery<{ accounts: { balance: number }[]; wallet: { balance: number } }>({ queryKey: ['savings'], queryFn: () => get('/api/savings') });
  const approvals = useQuery<{ items: unknown[] }>({ queryKey: ['approvals'], queryFn: () => get('/api/approvals') });
  const notes = useQuery<{ items: { id: string; title: string; body: string; created_at: string; read_at: string | null; link: string | null }[] }>({ queryKey: ['notifications'], queryFn: () => get('/api/me/notifications') });
  const first = me?.user.full_name?.split(' ')[0];
  const savingsTotal = savings.data?.accounts.reduce((s, a) => s + a.balance, 0) ?? 0;
  const pending = approvals.data?.items.length ?? 0;

  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">Hello{first ? `, ${first}` : ''}</h1>

      {me && me.user.kyc_status !== 'verified' && (
        <Link to="/verify">
          <Card className="mt-4 flex items-center gap-3 border-gold-300/40 bg-gold-50 p-4">
            <BadgeAlert className="h-6 w-6 shrink-0 text-gold-800" aria-hidden />
            <div className="flex-1">
              <p className="font-semibold text-gold-800">{me.user.kyc_status === 'in_review' ? 'Your identity is being reviewed' : 'Verify your identity'}</p>
              <p className="text-sm text-ink-2">{me.user.kyc_status === 'in_review' ? 'We will notify you within 1 business day.' : 'Needed before you can join a group or move money.'}</p>
            </div>
            <ArrowRight className="h-5 w-5 text-gold-800" aria-hidden />
          </Card>
        </Link>
      )}

      <div className="mt-4 grid grid-cols-2 gap-3">
        <Link to="/savings">
          <Card className="p-4">
            <p className="text-caption font-medium uppercase tracking-wide text-ink-2">My savings</p>
            <p className="mt-1 text-xl font-bold tabular">{kes(savingsTotal)}</p>
          </Card>
        </Link>
        <Link to="/savings">
          <Card className="p-4">
            <p className="text-caption font-medium uppercase tracking-wide text-ink-2">My wallet</p>
            <p className="mt-1 text-xl font-bold tabular">{kes(savings.data?.wallet.balance)}</p>
          </Card>
        </Link>
      </div>

      {pending > 0 && (
        <Link to="/approvals">
          <Card className="mt-3 flex items-center gap-3 border-brand-600/30 bg-brand-50 p-4">
            <CheckSquare className="h-6 w-6 text-brand-600" aria-hidden />
            <div className="flex-1">
              <p className="font-semibold text-brand-600">{pending} request{pending === 1 ? '' : 's'} waiting for your approval</p>
              <p className="text-sm text-ink-2">Approve or reject in two taps.</p>
            </div>
            <ArrowRight className="h-5 w-5 text-brand-600" aria-hidden />
          </Card>
        </Link>
      )}

      {!!groups.data?.invitations.length && (
        <>
          <SectionTitle>Invitations</SectionTitle>
          <div className="space-y-2">{groups.data.invitations.map((i) => <InvitationCard key={i.id} inv={i} />)}</div>
        </>
      )}

      <SectionTitle action={<Link to="/groups/new" className="flex items-center gap-1 text-sm font-semibold text-brand-600"><Plus className="h-4 w-4" aria-hidden /> New group</Link>}>My groups</SectionTitle>
      {groups.isPending ? (
        <Card><SkeletonList rows={1} /></Card>
      ) : groups.isError ? (
        <Card><ErrorState title="We couldn't load your groups" error={groups.error} onRetry={() => groups.refetch()} retrying={groups.isFetching} /></Card>
      ) : groups.data.groups.length ? (
        <div className="space-y-2">{groups.data.groups.map((g) => <GroupCard key={g.id} g={g} />)}</div>
      ) : (
        <Card>
          <Empty icon={<Users className="h-6 w-6" />} title="No groups yet">
            Create a group for your chama, or ask a member to invite you.
            <div className="mt-4"><ButtonLink to="/groups/new" size="sm">Create a group</ButtonLink></div>
          </Empty>
        </Card>
      )}

      {!!notes.data?.items.length && (
        <>
          <SectionTitle action={<Link to="/notifications" className="text-sm font-semibold text-brand-600">See all</Link>}>Recent activity</SectionTitle>
          <Card className="divide-y divide-line">
            {notes.data.items.slice(0, 4).map((n) => (
              <Link key={n.id} to={n.link ?? '/notifications'} className="block px-4 py-3 hover:bg-sunken/50">
                <p className="text-sm font-semibold">{n.title}</p>
                <p className="line-clamp-2 text-sm text-ink-2">{n.body}</p>
                <p className="mt-0.5 text-caption text-ink-2">{dateTime(n.created_at)}</p>
              </Link>
            ))}
          </Card>
        </>
      )}
    </div>
  );
}
