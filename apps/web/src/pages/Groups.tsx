import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2, Plus, Users } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { date, kes } from '@/lib/format';
import { useAction, useMe, useToast } from '@/lib/hooks';
import { Alert, Button, ButtonLink, Card, Empty, ErrorState, Field, Input, PageLoader, SectionTitle, Select, SkeletonList } from '@/components/ui';
import { GroupCard, InvitationCard, type GroupRow } from './Home';

export function GroupsPage() {
  const nav = useNavigate();
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<{ groups: GroupRow[]; invitations: any[] }>({ queryKey: ['groups'], queryFn: () => get('/api/groups') });
  const [link, setLink] = useState('');
  const join = (e: FormEvent) => {
    e.preventDefault();
    const token = link.includes('token=') ? new URL(link, location.origin).searchParams.get('token') : link.trim();
    if (token) nav(`/join?token=${encodeURIComponent(token)}`);
  };
  return (
    <div>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Groups</h1>
        <ButtonLink to="/groups/new" size="sm"><Plus className="h-4 w-4" aria-hidden /> New group</ButtonLink>
      </div>
      {!!data?.invitations.length && (
        <>
          <SectionTitle>Invitations</SectionTitle>
          <div className="space-y-2">{data.invitations.map((i) => <InvitationCard key={i.id} inv={i} />)}</div>
        </>
      )}
      <SectionTitle>My groups</SectionTitle>
      {isPending ? (
        <Card><SkeletonList rows={2} /></Card>
      ) : isError ? (
        <Card><ErrorState title="We couldn't load your groups" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>
      ) : data.groups.length ? (
        <div className="space-y-2">{data.groups.map((g) => <GroupCard key={g.id} g={g} />)}</div>
      ) : (
        <Card><Empty icon={<Users className="h-6 w-6" />} title="You're not in any groups yet">Create one, or paste an invite link below.</Empty></Card>
      )}
      <SectionTitle>Have an invite link?</SectionTitle>
      <Card className="p-4">
        <form onSubmit={join} className="flex gap-2">
          <Input aria-label="Invite link or code" placeholder="Paste the link or code" value={link} onChange={(e) => setLink(e.target.value)} />
          <Button type="submit" variant="secondary"><Link2 className="h-4 w-4" aria-hidden /> Open</Button>
        </form>
      </Card>
    </div>
  );
}

export function NewGroup() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [f, setF] = useState({ name: '', purpose: '', contributionAmount: '', contributionFrequency: 'monthly' });
  const { busy, error, run } = useAction();
  if (me && me.user.kyc_status !== 'verified') return <Navigate to="/verify" replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run(() => post('/api/groups', { ...f, contributionAmount: Number(f.contributionAmount) }));
    if (r) {
      qc.invalidateQueries();
      nav(`/groups/${r.id}?tab=members`);
    }
  };
  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">Create a group</h1>
      <p className="mt-1 text-ink-2">The group starts as <strong>Pending officials</strong>. It becomes active once a Chairperson, Treasurer and Secretary have all accepted.</p>
      <form onSubmit={submit} className="mt-6 space-y-5">
        <Field label="Group name">{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Umoja Women Chama" required />}</Field>
        <Field label="What is it for?">{(id) => <Input id={id} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} placeholder="Monthly savings and welfare" required />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Contribution">{(id) => <Input id={id} prefix="KES" inputMode="decimal" value={f.contributionAmount} onChange={(e) => setF({ ...f, contributionAmount: e.target.value })} required />}</Field>
          <Field label="How often">
            {(id) => (
              <Select id={id} value={f.contributionFrequency} onChange={(e) => setF({ ...f, contributionFrequency: e.target.value })}>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </Select>
            )}
          </Field>
        </div>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" block size="lg" loading={busy}>Create group</Button>
      </form>
    </div>
  );
}

export function JoinPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: me } = useMe();
  const { data, error, isLoading } = useQuery<any, Error>({ queryKey: ['invite', token], queryFn: () => get(`/api/invitations/preview?token=${encodeURIComponent(token)}`), retry: false });
  const { busy, error: actionError, run } = useAction();
  const accept = async () => {
    const r = await run(() => post('/api/invitations/respond', { token, accept: true }));
    if (r) {
      toast(`Welcome to ${data.group.name}`);
      qc.invalidateQueries();
      nav(`/groups/${r.groupId}`);
    }
  };
  if (isLoading) return <PageLoader />;
  if (error) return <Card className="p-6"><Alert>{error.message}</Alert></Card>;
  return (
    <Card className="p-6">
      <p className="text-sm text-ink-2">{data.group.invited_by} invited you to join</p>
      <h1 className="mt-1 text-2xl font-bold">{data.group.name}</h1>
      <p className="mt-2 text-ink-2">{data.group.purpose}</p>
      <p className="mt-4 text-sm">Contribution: <strong>{kes(data.group.contribution_amount)}</strong> {data.group.contribution_frequency}</p>
      <p className="text-sm text-ink-2">Invitation expires {date(data.invitation.expires_at)}</p>
      {me?.user.kyc_status !== 'verified' && <div className="mt-4"><Alert tone="warn">Verify your identity first, then come back to this link.</Alert></div>}
      {actionError && <div className="mt-4"><Alert>{actionError}</Alert></div>}
      <Button className="mt-6" block size="lg" loading={busy} onClick={accept} disabled={me?.user.kyc_status !== 'verified'}>Join group</Button>
    </Card>
  );
}
