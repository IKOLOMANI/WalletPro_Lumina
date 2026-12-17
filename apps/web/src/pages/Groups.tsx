import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Link2, Plus, Users, Vote } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { date, formatAmountInput, kes } from '@/lib/format';
import { useAction, useMe, useToast } from '@/lib/hooks';
import { Alert, Button, ButtonLink, Card, EmptyState, ErrorState, Field, GroupAvatar, Input, Select, Skeleton, SkeletonList, cx } from '@/components/ui';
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
    <div className="mx-auto max-w-2xl">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-title">Groups</h1>
        <ButtonLink to="/groups/new" variant="ghost" className="-mr-3"><Plus className="h-4 w-4" aria-hidden /> New group</ButtonLink>
      </div>
      {!!data?.invitations.length && (
        <section className="mt-5">
          <h2 className="mb-2 text-heading">Invitations</h2>
          <div className="space-y-3">{data.invitations.map((i) => <InvitationCard key={i.id} inv={i} />)}</div>
        </section>
      )}
      <section className="mt-5">
        {isPending ? (
          <Card><SkeletonList rows={2} /></Card>
        ) : isError ? (
          <Card><ErrorState title="We couldn't load your groups" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>
        ) : data.groups.length ? (
          <div className="space-y-3">{data.groups.map((g) => <GroupCard key={g.id} g={g} />)}</div>
        ) : (
          <Card><EmptyState icon={<Users />} title="You're not in any groups yet" action={<ButtonLink to="/groups/new">Start a chama</ButtonLink>}>Start one, or paste an invite link below.</EmptyState></Card>
        )}
      </section>
      <section className="mt-6">
        <h2 className="mb-2 text-heading">Have an invite link?</h2>
        <Card className="p-4">
          <form onSubmit={join} className="flex gap-2">
            <div className="min-w-0 flex-1"><Input aria-label="Invite link or code" placeholder="Paste invite link" value={link} onChange={(e) => setLink(e.target.value)} /></div>
            <Button type="submit" variant="secondary" className="h-control-lg"><Link2 className="h-5 w-5" aria-hidden /> Open</Button>
          </form>
        </Card>
      </section>
    </div>
  );
}

/** 1 → "1st", 2 → "2nd", 11 → "11th", 22 → "22nd". */
function ordinal(n: number) {
  const v = n % 100;
  const suffix = v >= 11 && v <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

export function NewGroup() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [f, setF] = useState({ name: '', purpose: '', contributionAmount: '', contributionFrequency: 'monthly', dueDay: '' });
  const { busy, error, run } = useAction();
  if (me && me.user.kyc_status !== 'verified') return <Navigate to="/verify" replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const { dueDay, ...rest } = f;
    const r = await run(() => post('/api/groups', { ...rest, contributionAmount: Number(f.contributionAmount.replace(/,/g, '')), ...(dueDay ? { dueDay: Number(dueDay) } : {}) }));
    if (r) {
      qc.invalidateQueries();
      nav(`/groups/${r.id}?invite=1`); // next: invite members (the Invite sheet opens)
    }
  };
  return (
    <div className="mx-auto max-w-xl">
      <BackBar to="/groups" />
      <h1 className="text-title">Start a chama</h1>
      <p className="mt-1 text-small text-ink-2">You'll be the <strong className="text-ink">Founder</strong>: you invite members and start the election.</p>
      <form onSubmit={submit} className="mt-6 space-y-5">
        <Field label="Group name">{(id, aria) => <Input {...aria} id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Umoja Women Chama" required />}</Field>
        <Field label="What is it for?">{(id, aria) => <Input {...aria} id={id} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} placeholder="Monthly savings and welfare" required />}</Field>
        <Field label="Agreed contribution">{(id, aria) => <Input {...aria} id={id} prefix="KES" inputMode="decimal" value={f.contributionAmount} onChange={(e) => setF({ ...f, contributionAmount: formatAmountInput(e.target.value) })} required />}</Field>
        <div>
          <p className="mb-1.5 text-small font-semibold" id="freq-label">How often</p>
          <div className="flex gap-1 rounded-md bg-sunken p-1" role="radiogroup" aria-labelledby="freq-label">
            {(['weekly', 'monthly'] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={f.contributionFrequency === v} onClick={() => setF({ ...f, contributionFrequency: v })} className={cx('min-h-11 flex-1 rounded-[10px] text-small font-semibold capitalize', f.contributionFrequency === v ? 'bg-surface text-ink shadow-e1' : 'text-ink-2')}>
                {v}
              </button>
            ))}
          </div>
        </div>
        <Field label={f.contributionFrequency === 'weekly' ? 'Due day' : 'Due day of the month'} hint="When each contribution is due. It drives who has paid.">
          {(id, aria) => (
            <Select {...aria} id={id} value={f.dueDay} onChange={(e) => setF({ ...f, dueDay: e.target.value })}>
              <option value="">Choose later</option>
              {f.contributionFrequency === 'weekly'
                ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((d, i) => <option key={d} value={i + 1}>{d}</option>)
                : Array.from({ length: 28 }, (_, i) => <option key={i + 1} value={i + 1}>{ordinal(i + 1)}</option>)}
            </Select>
          )}
        </Field>
        <div className="flex items-start gap-3 rounded-md bg-brand-50 p-4 text-small text-brand-900">
          <Vote className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" aria-hidden />
          <p><strong>Your members will vote for a Chairperson.</strong> The Chair then chooses a Treasurer and a Secretary. Money can move once all three have accepted.</p>
        </div>
        {error && <ErrorState title="We couldn't create the group" error={error} home={false} />}
        <Button type="submit" block size="lg" loading={busy}>Create group</Button>
      </form>
    </div>
  );
}

function BackBar({ to }: { to: string }) {
  const nav = useNavigate();
  return (
    <div className="-mx-4 mb-2 flex px-2 lg:mx-0 lg:px-0">
      <button type="button" onClick={() => (history.length > 1 ? nav(-1) : nav(to))} className="grid h-12 w-12 place-items-center rounded-full hover:bg-sunken" aria-label="Back">
        <ArrowLeft className="h-6 w-6" strokeWidth={1.75} />
      </button>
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
  const { data, error, isPending, isError, refetch } = useQuery<any, Error>({ queryKey: ['invite', token], queryFn: () => get(`/api/invitations/preview?token=${encodeURIComponent(token)}`), retry: false });
  const { busy, error: actionError, run } = useAction();
  const accept = async () => {
    const r = await run(() => post('/api/invitations/respond', { token, accept: true }));
    if (r) {
      toast(`Welcome to ${data.group.name}`);
      qc.invalidateQueries();
      nav(`/groups/${r.groupId}`);
    }
  };
  const verified = me?.user.kyc_status === 'verified';
  return (
    <div className="mx-auto max-w-xl">
      <BackBar to="/groups" />
      {isPending ? (
        <Card className="p-6" role="status" aria-label="Loading"><Skeleton className="h-14 w-14 rounded-md" /><Skeleton className="mt-4 h-6 w-2/3" /><Skeleton className="mt-3 h-4 w-full" /></Card>
      ) : isError ? (
        <Card><ErrorState title="This invitation can't be opened" error={error} onRetry={() => refetch()} /></Card>
      ) : (
        <Card className="p-6">
          <GroupAvatar name={data.group.name} size={56} />
          <p className="mt-4 text-small text-ink-3">{data.group.invited_by} invited you to join</p>
          <h1 className="mt-1 text-title">{data.group.name}</h1>
          <p className="mt-2 text-body text-ink-2">{data.group.purpose}</p>
          <dl className="mt-4 divide-y divide-line rounded-md bg-sunken text-small">
            <div className="flex justify-between gap-3 px-4 py-3"><dt className="text-ink-2">Agreed contribution</dt><dd className="font-semibold">{kes(data.group.contribution_amount)} {data.group.contribution_frequency}</dd></div>
            <div className="flex justify-between gap-3 px-4 py-3"><dt className="text-ink-2">Invitation expires</dt><dd className="font-semibold">{date(data.invitation.expires_at)}</dd></div>
          </dl>
          {!verified && <div className="mt-4"><Alert tone="warn">Verify your identity first, then come back to this link.</Alert></div>}
          {actionError && <div className="mt-4"><Alert>{actionError}</Alert></div>}
          {verified ? (
            <Button className="mt-6" block size="lg" loading={busy} onClick={accept}>Join group</Button>
          ) : (
            <ButtonLink to="/verify" className="mt-6" block size="lg">Verify now</ButtonLink>
          )}
        </Card>
      )}
    </div>
  );
}
