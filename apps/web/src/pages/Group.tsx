import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Copy, Download, HandCoins, LogOut, Plus, Send, Target, UserPlus, Vote } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { get, post, put } from '@/lib/api';
import { date, dateTime, kes, KIND_LABEL, pct, SEAT_LABEL, timeLeft } from '@/lib/format';
import { useAction, useClock, useMe, useToast } from '@/lib/hooks';
import { StkSheet, type Checkout } from '@/components/Mpesa';
import { Alert, Avatar, Badge, Button, ButtonAnchor, Card, Empty, Field, Input, PageLoader, Progress, SectionTitle, Select, Sheet, Stat, Tabs, cx } from '@/components/ui';
import { GroupStatus } from './Home';
import { RequestCard } from './Approvals';

type Summary = {
  group: { id: string; name: string; purpose: string; status: string; contribution_amount: number; contribution_frequency: string; per_txn_limit: number; created_by: string };
  wallet: { balance: number; reserved: number; available: number; loans_outstanding: number };
  members: { id: string; full_name: string; phone: string; seat: string | null; seat_status: string | null; joined_at: string }[];
  seats: { seat: string; status: string; user_id: string | null; full_name: string | null }[];
  pots: { id: string; name: string; target_amount: number; deadline: string; balance: number }[];
  pending: { requests: number; proposals: number };
  loanRules: { annual_rate_bps: number; method: string; max_term_months: number; penalty_monthly_bps: number };
  mySeat: string | null;
  allSeatsFilled: boolean;
};

type Tab = 'activity' | 'requests' | 'votes' | 'members' | 'loans' | 'pots';

export default function GroupPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'activity';
  const { data, isLoading, error } = useQuery<Summary, Error>({ queryKey: ['group', id], queryFn: () => get(`/api/groups/${id}`), retry: false });
  const [sheet, setSheet] = useState<null | 'contribute' | 'payout' | 'invite'>(null);
  const [checkout, setCheckout] = useState<Checkout | null>(null);

  if (isLoading) return <PageLoader />;
  if (error || !data) return <Card className="p-6"><Alert>{error?.message ?? 'Group not found'}</Alert></Card>;
  const g = data.group;
  const active = g.status === 'active';
  const isOfficial = !!data.mySeat;

  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold tracking-tight">{g.name}</h1>
          <p className="text-ink-2">{g.purpose}</p>
        </div>
        <GroupStatus status={g.status} />
      </div>

      <Card className="mt-4 overflow-hidden">
        <div className="bg-brand-700 p-5 text-white">
          <p className="text-sm opacity-80">Group wallet</p>
          <p className="mt-1 text-3xl font-bold tabular">{kes(data.wallet.balance)}</p>
          <p className="mt-1 text-sm opacity-80">
            {kes(g.contribution_amount)} {g.contribution_frequency} · {data.members.length} members{data.mySeat && <> · you are {SEAT_LABEL[data.mySeat]}</>}
          </p>
        </div>
        <div className="grid grid-cols-3 divide-x divide-line">
          <div className="p-3.5"><Stat label="Available" value={kes(data.wallet.available)} /></div>
          <div className="p-3.5"><Stat label="On hold" value={kes(data.wallet.reserved)} sub="pending requests" /></div>
          <div className="p-3.5"><Stat label="Lent out" value={kes(data.wallet.loans_outstanding)} /></div>
        </div>
      </Card>

      {!active && <OfficialsSetup data={data} />}
      {active && !data.allSeatsFilled && <div className="mt-3"><Alert tone="warn">An official seat is vacant. Payouts are paused until members vote someone in (Votes tab).</Alert></div>}

      <div className="mt-4 grid grid-cols-4 gap-2">
        <ActionButton icon={ArrowDownLeft} label="Contribute" onClick={() => setSheet('contribute')} disabled={!active} />
        <ActionButton icon={ArrowUpRight} label="Payout" onClick={() => setSheet('payout')} disabled={!active || !isOfficial} />
        <ActionButton icon={HandCoins} label="Borrow" to={`/groups/${g.id}/borrow`} disabled={!active} />
        <ActionButton icon={UserPlus} label="Invite" onClick={() => setSheet('invite')} disabled={active && !isOfficial} />
      </div>

      <div className="mt-5">
        <Tabs
          value={tab}
          onChange={(t) => setParams({ tab: t }, { replace: true })}
          items={[
            { value: 'activity', label: 'Activity' },
            { value: 'requests', label: 'Requests', count: data.pending.requests },
            { value: 'votes', label: 'Votes', count: data.pending.proposals },
            { value: 'members', label: 'Members' },
            { value: 'loans', label: 'Loans' },
            { value: 'pots', label: 'Pots' },
          ]}
        />
      </div>
      <div className="mt-4">
        {tab === 'activity' && <Activity groupId={g.id} />}
        {tab === 'requests' && <Requests groupId={g.id} />}
        {tab === 'votes' && <Votes data={data} />}
        {tab === 'members' && <Members data={data} />}
        {tab === 'loans' && <GroupLoans data={data} />}
        {tab === 'pots' && <Pots data={data} onContribute={() => setSheet('contribute')} />}
      </div>

      <ContributeSheet open={sheet === 'contribute'} data={data} onClose={() => setSheet(null)} onCheckout={(c) => { setSheet(null); setCheckout(c); }} />
      <PayoutSheet open={sheet === 'payout'} data={data} onClose={() => setSheet(null)} />
      <InviteSheet open={sheet === 'invite'} groupId={g.id} onClose={() => setSheet(null)} />
      <StkSheet checkout={checkout} onClose={() => setCheckout(null)} title="Contribute with M-Pesa" />
    </div>
  );
}

function ActionButton({ icon: Icon, label, onClick, to, disabled }: { icon: typeof Send; label: string; onClick?: () => void; to?: string; disabled?: boolean }) {
  const inner = (
    <span className={cx('flex flex-col items-center gap-1.5 rounded-lg border border-line bg-surface py-3 text-caption font-semibold shadow-e1 transition', disabled ? 'opacity-40' : 'hover:border-brand-600/40 active:scale-[0.97]')}>
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-50 text-brand-600"><Icon className="h-[18px] w-[18px]" aria-hidden /></span>
      {label}
    </span>
  );
  if (to && !disabled) return <Link to={to}>{inner}</Link>;
  return <button onClick={onClick} disabled={disabled} aria-disabled={disabled}>{inner}</button>;
}

function OfficialsSetup({ data }: { data: Summary }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: me } = useMe();
  const [nominee, setNominee] = useState<Record<string, string>>({});
  const isCreator = me?.user.id === data.group.created_by;
  const act = async (fn: () => Promise<any>, msg: string) => {
    try {
      const r = await fn();
      toast(r?.status === 'active' ? 'All three officials accepted. The group is now active!' : msg);
      qc.invalidateQueries();
    } catch (e: any) {
      toast(e.message, 'bad');
    }
  };
  return (
    <Card className="mt-4 p-4">
      <p className="font-semibold">Officials</p>
      <p className="text-sm text-ink-2">The group becomes active once all three seats have accepted. Officials approve every payout together.</p>
      <ul className="mt-3 space-y-2">
        {data.seats.map((s) => (
          <li key={s.seat} className="flex flex-wrap items-center gap-2 rounded-md bg-sunken p-3">
            <span className="w-28 text-sm font-semibold">{SEAT_LABEL[s.seat]}</span>
            {s.status === 'accepted' && <span className="flex-1 text-sm">{s.full_name} <Badge tone="good">Accepted</Badge></span>}
            {s.status === 'nominated' && (
              <span className="flex flex-1 flex-wrap items-center gap-2 text-sm">
                {s.full_name} <Badge tone="warn">Awaiting reply</Badge>
                {s.user_id === me?.user.id && (
                  <span className="ml-auto flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => act(() => post(`/api/groups/${data.group.id}/officials/respond`, { seat: s.seat, accept: false }), 'Nomination declined')}>Decline</Button>
                    <Button size="sm" onClick={() => act(() => post(`/api/groups/${data.group.id}/officials/respond`, { seat: s.seat, accept: true }), `You are now ${SEAT_LABEL[s.seat]}`)}>Accept</Button>
                  </span>
                )}
              </span>
            )}
            {s.status !== 'accepted' && isCreator && (
              <span className="flex w-full gap-2 sm:w-auto sm:flex-1">
                <Select aria-label={`Nominate ${SEAT_LABEL[s.seat]}`} size="sm" value={nominee[s.seat] ?? ''} onChange={(e) => setNominee({ ...nominee, [s.seat]: e.target.value })}>
                  <option value="">{s.status === 'vacant' ? 'Choose a member…' : 'Nominate someone else…'}</option>
                  {data.members.filter((m) => !data.seats.some((x) => x.user_id === m.id && x.seat !== s.seat)).map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
                </Select>
                <Button size="sm" disabled={!nominee[s.seat]} onClick={() => act(() => post(`/api/groups/${data.group.id}/officials/nominate`, { seat: s.seat, userId: nominee[s.seat] }), 'Nomination sent')}>Nominate</Button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {data.members.length < 3 && <p className="mt-3 text-sm text-ink-2">You need at least three members. Use <strong>Invite</strong> to add people.</p>}
    </Card>
  );
}

// ---------------- Activity (BL-032, BL-034) ----------------
function Activity({ groupId }: { groupId: string }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const qs = `${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`;
  const q = useInfiniteQuery<{ items: any[]; nextCursor: number | null }>({
    queryKey: ['history', groupId, from, to],
    queryFn: ({ pageParam }) => get(`/api/groups/${groupId}/transactions?${pageParam ? `before=${pageParam}` : ''}${qs}`),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <label className="text-caption text-ink-2">From<Input type="date" size="sm" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-caption text-ink-2">To<Input type="date" size="sm" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <div className="ml-auto flex gap-2">
          <ButtonAnchor href={`/api/groups/${groupId}/transactions/export?format=csv${qs}`} size="sm" variant="secondary"><Download className="h-4 w-4" aria-hidden /> CSV</ButtonAnchor>
          <ButtonAnchor href={`/api/groups/${groupId}/transactions/export?format=pdf${qs}`} size="sm" variant="secondary"><Download className="h-4 w-4" aria-hidden /> PDF</ButtonAnchor>
        </div>
      </div>
      {q.isLoading ? (
        <PageLoader />
      ) : items.length ? (
        <Card className="divide-y divide-line">
          {items.map((t) => (
            <div key={t.cursor} className="flex items-start gap-3 px-4 py-3">
              <span className={cx('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full', t.amount > 0 ? 'bg-pos-50 text-pos-700' : 'bg-sunken text-ink-2')}>
                {t.amount > 0 ? <ArrowDownLeft className="h-4 w-4" aria-hidden /> : <ArrowUpRight className="h-4 w-4" aria-hidden />}
              </span>
              <div className="min-w-0 flex-1">
                <p className={cx('text-sm font-medium', t.reversed_by && 'line-through decoration-ink-2/60')}>{t.description}</p>
                <p className="text-caption text-ink-2">
                  {KIND_LABEL[t.kind] ?? t.kind} · {dateTime(t.created_at)}
                  {t.external_ref && <> · {t.external_ref}</>}
                  {t.account_kind === 'group_pot' && <> · {t.account_name.split(': ')[1]}</>}
                </p>
                {t.reverses_id && <Badge tone="warn" className="mt-1">Reverses an earlier entry</Badge>}
                {t.reversed_by && <Badge tone="neutral" className="mt-1">Reversed</Badge>}
              </div>
              <p className={cx('whitespace-nowrap font-semibold tabular', t.amount > 0 ? 'text-pos-700' : 'text-ink')}>{kes(t.amount, { sign: true })}</p>
            </div>
          ))}
          {q.hasNextPage && (
            <div className="p-3"><Button variant="ghost" block loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load more</Button></div>
          )}
        </Card>
      ) : (
        <Card><Empty title="No transactions yet">Contributions, payouts and loans will appear here — the same list for every member.</Empty></Card>
      )}
    </div>
  );
}

function Requests({ groupId }: { groupId: string }) {
  const qc = useQueryClient();
  // While a payout is with the partner ("Sending…"), poll until it completes or fails, then
  // refresh the wallet so the hold and balance change on screen without a reload.
  const { data, isLoading } = useQuery<{ items: any[] }>({
    queryKey: ['outflows', groupId],
    queryFn: () => get(`/api/groups/${groupId}/outflows`),
    refetchInterval: (q) => (q.state.data?.items.some((r) => r.status === 'processing') ? 2000 : false),
  });
  const sending = data?.items.filter((r) => r.status === 'processing').length ?? 0;
  const wasSending = useRef(sending);
  useEffect(() => {
    if (sending < wasSending.current) qc.invalidateQueries({ queryKey: ['group', groupId] });
    wasSending.current = sending;
  }, [sending, groupId, qc]);
  if (isLoading) return <PageLoader />;
  if (!data?.items.length) return <Card><Empty title="No payout requests">Officials create requests; all three must approve before money moves.</Empty></Card>;
  return <div className="space-y-3">{data.items.map((r) => <RequestCard key={r.id} r={r} />)}</div>;
}

// ---------------- Votes (BL-026, BL-062) ----------------
function Votes({ data }: { data: Summary }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: me } = useMe();
  const { now } = useClock();
  const [open, setOpen] = useState(false);
  const { data: list, isLoading } = useQuery<{ items: any[] }>({ queryKey: ['proposals', data.group.id], queryFn: () => get(`/api/groups/${data.group.id}/proposals`) });
  const vote = async (pid: string, inFavour: boolean) => {
    try {
      const r = await post(`/api/proposals/${pid}/vote`, { inFavour });
      toast(r.status === 'open' ? 'Vote recorded' : `Vote recorded — the proposal ${r.status}`);
      qc.invalidateQueries();
    } catch (e: any) {
      toast(e.message, 'bad');
    }
  };
  const describe = (p: any) =>
    p.kind === 'loan' ? `Loan of ${kes(p.loan_principal)} to ${p.borrower_name} over ${p.loan_term} months — “${p.loan_purpose}”`
      : p.kind === 'remove_member' ? `Remove ${p.subject_name} from the group`
      : `Make ${p.replacement_name} the ${SEAT_LABEL[p.seat]}`;
  return (
    <div className="space-y-3">
      <div className="flex justify-end"><Button size="sm" variant="secondary" onClick={() => setOpen(true)}><Vote className="h-4 w-4" aria-hidden /> Propose a change</Button></div>
      {isLoading && <PageLoader />}
      {!isLoading && !list?.items.length && <Card><Empty title="No votes yet">Loan requests and governance changes are decided here by member vote.</Empty></Card>}
      {list?.items.map((p) => {
        const t = p.tally ?? {};
        const isSubject = (p.kind !== 'replace_official' && p.subject_user_id === me?.user.id);
        return (
          <Card key={p.id} className="p-4">
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold">{describe(p)}</p>
              {p.status === 'open' ? <Badge tone="brand">{timeLeft(p.closes_at, now)}</Badge> : <Badge tone={p.status === 'passed' ? 'good' : 'bad'}>{p.status === 'passed' ? 'Passed' : 'Failed'}</Badge>}
            </div>
            <p className="mt-1 text-caption text-ink-2">Proposed by {p.created_by_name} · {dateTime(p.created_at)}</p>
            <div className="mt-3 space-y-1">
              <div className="flex justify-between text-caption text-ink-2"><span>{t.yes ?? 0} for · {t.no ?? 0} against</span><span>{t.cast ?? 0} of {t.eligible ?? 0} voted · quorum 50%</span></div>
              <Progress value={t.yes ?? 0} max={Math.max(1, t.eligible ?? 1)} tone="good" label="Votes in favour" />
            </div>
            {p.status === 'open' && (
              p.my_vote !== null && p.my_vote !== undefined ? <p className="mt-3 text-sm font-medium text-ink-2">You voted {p.my_vote ? 'for' : 'against'}.</p>
                : isSubject ? <p className="mt-3 text-sm text-ink-2">You can't vote on this one.</p>
                : <div className="mt-3 grid grid-cols-2 gap-2"><Button variant="secondary" onClick={() => vote(p.id, false)}>Against</Button><Button variant="primary" onClick={() => vote(p.id, true)}>For</Button></div>
            )}
          </Card>
        );
      })}
      <ProposalSheet open={open} onClose={() => setOpen(false)} data={data} />
    </div>
  );
}

function ProposalSheet({ open, onClose, data }: { open: boolean; onClose: () => void; data: Summary }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: me } = useMe();
  const [kind, setKind] = useState<'remove_member' | 'replace_official'>('replace_official');
  const [seat, setSeat] = useState('chairperson');
  const [who, setWho] = useState('');
  const { busy, error, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = kind === 'remove_member' ? { kind, subjectUserId: who } : { kind, seat, replacementUserId: who };
    if (await run(() => post(`/api/groups/${data.group.id}/proposals`, body))) {
      toast('Vote opened. Members have 72 hours.');
      qc.invalidateQueries();
      onClose();
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Propose a change">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Proposal">{(id) => <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as any)}><option value="replace_official">Fill or replace an official seat</option><option value="remove_member">Remove a member</option></Select>}</Field>
        {kind === 'replace_official' && <Field label="Seat">{(id) => <Select id={id} value={seat} onChange={(e) => setSeat(e.target.value)}>{data.seats.map((s) => <option key={s.seat} value={s.seat}>{SEAT_LABEL[s.seat]}{s.full_name ? ` (now ${s.full_name})` : ' (vacant)'}</option>)}</Select>}</Field>}
        <Field label={kind === 'remove_member' ? 'Member to remove' : 'New official'}>
          {(id) => <Select id={id} value={who} onChange={(e) => setWho(e.target.value)} required><option value="">Choose…</option>{data.members.filter((m) => kind === 'replace_official' || m.id !== me?.user.id).map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}</Select>}
        </Field>
        <p className="text-sm text-ink-2">Passes with a simple majority of votes cast, if at least half the members vote. Voting closes after 72 hours.</p>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" block loading={busy}>Open the vote</Button>
      </form>
    </Sheet>
  );
}

// ---------------- Members (BL-021, BL-024, BL-025) ----------------
function Members({ data }: { data: Summary }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const { data: me } = useMe();
  const leave = async () => {
    try {
      await post(`/api/groups/${data.group.id}/leave`);
      toast(`You left ${data.group.name}`, 'brand');
      qc.invalidateQueries();
      nav('/groups');
    } catch (e: any) {
      toast(e.message, 'bad');
    }
  };
  return (
    <div>
      <Card className="divide-y divide-line">
        {data.members.map((m) => (
          <div key={m.id} className="flex items-center gap-3 px-4 py-3">
            <Avatar name={m.full_name} />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{m.full_name}{m.id === me?.user.id && <span className="text-ink-2"> (you)</span>}</p>
              <p className="text-caption text-ink-2">{m.phone} · joined {date(m.joined_at)}</p>
            </div>
            {m.seat && m.seat_status === 'accepted' && <Badge tone="brand">{SEAT_LABEL[m.seat]}</Badge>}
            {m.seat && m.seat_status === 'nominated' && <Badge tone="warn">Nominated</Badge>}
          </div>
        ))}
      </Card>
      {data.group.status === 'active' && <OfficialsSummary data={data} />}
      <InvitationsList groupId={data.group.id} />
      <SectionTitle>Leave</SectionTitle>
      <Card className="p-4">
        <p className="text-sm text-ink-2">Your personal savings stay yours. Any unpaid loan from this group stays on record and must still be repaid.{data.mySeat && ' Your official seat will become vacant and payouts will pause until it is filled.'}</p>
        {!confirm ? <Button className="mt-3" variant="danger-ghost" onClick={() => setConfirm(true)}><LogOut className="h-4 w-4" aria-hidden /> Leave group</Button>
          : <div className="mt-3 flex gap-2"><Button variant="secondary" onClick={() => setConfirm(false)}>Cancel</Button><Button variant="danger" onClick={leave}>Yes, leave {data.group.name}</Button></div>}
      </Card>
    </div>
  );
}

function OfficialsSummary({ data }: { data: Summary }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: me } = useMe();
  const mine = data.seats.find((s) => s.user_id === me?.user.id && s.status === 'nominated');
  return (
    <>
      <SectionTitle>Officials</SectionTitle>
      <Card className="grid grid-cols-3 divide-x divide-line">
        {data.seats.map((s) => (
          <div key={s.seat} className="p-3 text-center">
            <p className="text-caption text-ink-2">{SEAT_LABEL[s.seat]}</p>
            <p className={cx('mt-0.5 truncate text-sm font-semibold', s.status !== 'accepted' && 'text-gold-800')}>{s.status === 'accepted' ? s.full_name : s.status === 'nominated' ? `${s.full_name}?` : 'Vacant'}</p>
          </div>
        ))}
      </Card>
      {mine && (
        <Card className="mt-2 flex items-center gap-3 p-4">
          <p className="flex-1 text-sm">Members voted you in as <strong>{SEAT_LABEL[mine.seat]}</strong>.</p>
          <Button size="sm" onClick={async () => { try { await post(`/api/groups/${data.group.id}/officials/respond`, { seat: mine.seat, accept: true }); toast('Seat accepted'); qc.invalidateQueries(); } catch (e: any) { toast(e.message, 'bad'); } }}>Accept seat</Button>
        </Card>
      )}
    </>
  );
}

function InvitationsList({ groupId }: { groupId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery<{ items: any[] }>({ queryKey: ['invitations', groupId], queryFn: () => get(`/api/groups/${groupId}/invitations`) });
  if (!data?.items.length) return null;
  return (
    <>
      <SectionTitle>Invitations</SectionTitle>
      <Card className="divide-y divide-line">
        {data.items.slice(0, 10).map((i) => (
          <div key={i.id} className="flex items-center gap-3 px-4 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{i.kind === 'phone' ? i.phone : 'Share link'}</p>
              <p className="text-caption text-ink-2">By {i.invited_by} · expires {date(i.expires_at)}</p>
            </div>
            <Badge tone={i.status === 'pending' ? 'brand' : i.status === 'accepted' ? 'good' : 'neutral'}>{i.status}</Badge>
            {i.status === 'pending' && <Button size="sm" variant="ghost" onClick={async () => { try { await post(`/api/invitations/${i.id}/revoke`); toast('Invitation revoked', 'brand'); qc.invalidateQueries(); } catch (e: any) { toast(e.message, 'bad'); } }}>Revoke</Button>}
          </div>
        ))}
      </Card>
    </>
  );
}

// ---------------- Loans (BL-060) ----------------
function GroupLoans({ data }: { data: Summary }) {
  const [edit, setEdit] = useState(false);
  const { data: list, isLoading } = useQuery<{ items: any[] }>({ queryKey: ['group-loans', data.group.id], queryFn: () => get(`/api/groups/${data.group.id}/loans`) });
  const r = data.loanRules;
  const statusTone: Record<string, any> = { active: 'brand', repaid: 'good', voting: 'warn', awaiting_release: 'warn', vote_failed: 'bad', release_rejected: 'bad', release_expired: 'bad' };
  return (
    <div className="space-y-3">
      <Card className="p-4">
        <div className="flex items-center justify-between">
          <p className="font-semibold">Loan rules</p>
          {data.mySeat && <Button size="sm" variant="ghost" onClick={() => setEdit(true)}>Edit</Button>}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Interest" value={`${pct(r.annual_rate_bps)} p.a.`} />
          <Stat label="Method" value={r.method === 'flat' ? 'Flat' : 'Reducing'} />
          <Stat label="Max term" value={`${r.max_term_months} mo`} />
          <Stat label="Penalty" value={`${pct(r.penalty_monthly_bps)}/mo`} />
        </div>
        <p className="mt-3 text-caption text-ink-2">Total lending is capped at 50% of the group's free balance. Every loan needs a member vote and all three officials to release it.</p>
        <Link to={`/groups/${data.group.id}/borrow`}><Button className="mt-3" block disabled={data.group.status !== 'active'}><HandCoins className="h-4 w-4" aria-hidden /> Apply for a loan</Button></Link>
      </Card>
      {isLoading ? <PageLoader /> : list?.items.length ? (
        <Card className="divide-y divide-line">
          {list.items.map((l) => (
            <Link key={l.id} to={`/loans/${l.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sunken/50">
              <Avatar name={l.borrower_name} />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{l.borrower_name}</p>
                <p className="truncate text-caption text-ink-2">{l.purpose} · {l.term_months} months</p>
              </div>
              <div className="text-right">
                <p className="font-semibold tabular">{kes(l.principal)}</p>
                <div className="flex justify-end gap-1">{l.overdue_flag && <Badge tone="bad">30+ days overdue</Badge>}<Badge tone={statusTone[l.status]}>{l.status.replace('_', ' ')}</Badge></div>
              </div>
            </Link>
          ))}
        </Card>
      ) : <Card><Empty title="No loans yet" /></Card>}
      <LoanRulesSheet open={edit} onClose={() => setEdit(false)} data={data} />
    </div>
  );
}

function LoanRulesSheet({ open, onClose, data }: { open: boolean; onClose: () => void; data: Summary }) {
  const qc = useQueryClient();
  const toast = useToast();
  const r = data.loanRules;
  const [f, setF] = useState({ annualRatePct: String(r.annual_rate_bps / 100), method: r.method, maxTermMonths: String(r.max_term_months), penaltyMonthlyPct: String(r.penalty_monthly_bps / 100) });
  const { busy, error, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => put(`/api/groups/${data.group.id}/loan-rules`, { annualRatePct: Number(f.annualRatePct), method: f.method, maxTermMonths: Number(f.maxTermMonths), penaltyMonthlyPct: Number(f.penaltyMonthlyPct) }))) {
      toast('Loan rules updated');
      qc.invalidateQueries();
      onClose();
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Loan rules">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Interest % a year">{(id) => <Input id={id} inputMode="decimal" value={f.annualRatePct} onChange={(e) => setF({ ...f, annualRatePct: e.target.value })} />}</Field>
          <Field label="Method">{(id) => <Select id={id} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="reducing">Reducing balance</option><option value="flat">Flat</option></Select>}</Field>
          <Field label="Max term (months)">{(id) => <Input id={id} inputMode="numeric" value={f.maxTermMonths} onChange={(e) => setF({ ...f, maxTermMonths: e.target.value })} />}</Field>
          <Field label="Penalty % a month">{(id) => <Input id={id} inputMode="decimal" value={f.penaltyMonthlyPct} onChange={(e) => setF({ ...f, penaltyMonthlyPct: e.target.value })} />}</Field>
        </div>
        <p className="text-caption text-ink-2">Platform limits: up to 36% a year, 24 months and 5% a month penalty.</p>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" block loading={busy}>Save rules</Button>
      </form>
    </Sheet>
  );
}

// ---------------- Pots (BL-054) ----------------
function Pots({ data, onContribute }: { data: Summary; onContribute: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', targetAmount: '', deadline: '' });
  const { busy, error, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => post(`/api/groups/${data.group.id}/pots`, { ...f, targetAmount: Number(f.targetAmount) }))) {
      toast('Pot created');
      qc.invalidateQueries();
      setOpen(false);
    }
  };
  return (
    <div className="space-y-3">
      {data.mySeat && data.group.status === 'active' && <div className="flex justify-end"><Button size="sm" variant="secondary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" aria-hidden /> New pot</Button></div>}
      {data.pots.length ? data.pots.map((p) => (
        <Card key={p.id} className="p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2"><Target className="h-5 w-5 text-brand-600" aria-hidden /><p className="font-semibold">{p.name}</p></div>
            <Badge>by {date(p.deadline)}</Badge>
          </div>
          <p className="mt-2 text-sm"><strong className="tabular">{kes(p.balance)}</strong> <span className="text-ink-2">of {kes(p.target_amount)}</span></p>
          <div className="mt-2"><Progress label={`${p.name} saved so far`} value={p.balance} max={p.target_amount} tone={p.balance >= p.target_amount ? 'good' : 'brand'} /></div>
          <p className="mt-2 text-caption text-ink-2">Withdrawals from a pot need all three officials, like any payout.</p>
        </Card>
      )) : <Card><Empty icon={<Target className="h-6 w-6" />} title="No savings pots">Pots let the group save towards a target, like a December party or land deposit.</Empty></Card>}
      {!!data.pots.length && <Button variant="secondary" block onClick={onContribute}>Contribute to a pot</Button>}
      <Sheet open={open} onClose={() => setOpen(false)} title="New savings pot">
        <form onSubmit={submit} className="space-y-4">
          <Field label="Name">{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="December party" required />}</Field>
          <Field label="Target">{(id) => <Input id={id} prefix="KES" inputMode="decimal" value={f.targetAmount} onChange={(e) => setF({ ...f, targetAmount: e.target.value })} required />}</Field>
          <Field label="Deadline">{(id) => <Input id={id} type="date" value={f.deadline} onChange={(e) => setF({ ...f, deadline: e.target.value })} required />}</Field>
          {error && <Alert>{error}</Alert>}
          <Button type="submit" block loading={busy}>Create pot</Button>
        </form>
      </Sheet>
    </div>
  );
}

// ---------------- Sheets ----------------
function ContributeSheet({ open, data, onClose, onCheckout }: { open: boolean; data: Summary; onClose: () => void; onCheckout: (c: Checkout) => void }) {
  const { data: me } = useMe();
  const [amount, setAmount] = useState(String(data.group.contribution_amount / 100));
  const [potId, setPotId] = useState('');
  const { busy, error, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run(() => post(`/api/groups/${data.group.id}/contributions`, { amount: Number(amount), potId: potId || undefined }));
    if (r) onCheckout(r.checkout);
  };
  return (
    <Sheet open={open} onClose={onClose} title={`Contribute to ${data.group.name}`}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Amount" hint={`The agreed contribution is ${kes(data.group.contribution_amount)} ${data.group.contribution_frequency}.`}>
          {(id) => <Input id={id} prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />}
        </Field>
        {!!data.pots.length && (
          <Field label="Into">{(id) => <Select id={id} value={potId} onChange={(e) => setPotId(e.target.value)}><option value="">Group wallet</option>{data.pots.map((p) => <option key={p.id} value={p.id}>Pot: {p.name}</option>)}</Select>}</Field>
        )}
        <p className="text-sm text-ink-2">We'll send an M-Pesa prompt to <strong>{me?.user.phone}</strong>.</p>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" block size="lg" variant="mpesa" loading={busy}>Pay with M-Pesa</Button>
      </form>
    </Sheet>
  );
}

function PayoutSheet({ open, data, onClose }: { open: boolean; data: Summary; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [kind, setKind] = useState<'payout_mpesa' | 'payout_bank' | 'member_transfer'>('payout_mpesa');
  const [f, setF] = useState({ amount: '', reason: '', recipientPhone: '', recipientUserId: '', bankName: '', accountNumber: '', accountName: '', potId: '' });
  const { busy, error, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body: any = { kind, amount: Number(f.amount), reason: f.reason, potId: f.potId || undefined };
    if (kind === 'payout_mpesa') body.recipientPhone = f.recipientPhone;
    if (kind === 'member_transfer') body.recipientUserId = f.recipientUserId;
    if (kind === 'payout_bank') body.bank = { bankName: f.bankName, accountNumber: f.accountNumber, accountName: f.accountName };
    if (await run(() => post(`/api/groups/${data.group.id}/outflows`, body))) {
      toast('Request created. All three officials must approve within 72 hours.');
      qc.invalidateQueries();
      onClose();
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Request a payout">
      <form onSubmit={submit} className="space-y-4">
        <Tabs value={kind} onChange={setKind} items={[{ value: 'payout_mpesa', label: 'M-Pesa' }, { value: 'payout_bank', label: 'Bank' }, { value: 'member_transfer', label: 'Member wallet' }]} />
        <Field label="Amount" hint={`Available: ${kes(data.wallet.available)} · limit ${kes(data.group.per_txn_limit)} per payout`}>
          {(id) => <Input id={id} prefix="KES" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required />}
        </Field>
        {kind === 'payout_mpesa' && <Field label="M-Pesa number" hint="Demo: a number ending in 999 fails, to show funds returning.">{(id) => <Input id={id} type="tel" value={f.recipientPhone} onChange={(e) => setF({ ...f, recipientPhone: e.target.value })} placeholder="0712 345 678" required />}</Field>}
        {kind === 'member_transfer' && (
          <Field label="Member">{(id) => <Select id={id} value={f.recipientUserId} onChange={(e) => setF({ ...f, recipientUserId: e.target.value })} required><option value="">Choose…</option>{data.members.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}</Select>}</Field>
        )}
        {kind === 'payout_bank' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Bank">{(id) => <Input id={id} value={f.bankName} onChange={(e) => setF({ ...f, bankName: e.target.value })} placeholder="KCB" required />}</Field>
            <Field label="Account number">{(id) => <Input id={id} inputMode="numeric" value={f.accountNumber} onChange={(e) => setF({ ...f, accountNumber: e.target.value.replace(/\D/g, '') })} required />}</Field>
            <div className="col-span-2"><Field label="Account name">{(id) => <Input id={id} value={f.accountName} onChange={(e) => setF({ ...f, accountName: e.target.value })} required />}</Field></div>
          </div>
        )}
        {!!data.pots.length && <Field label="Pay from">{(id) => <Select id={id} value={f.potId} onChange={(e) => setF({ ...f, potId: e.target.value })}><option value="">Group wallet</option>{data.pots.map((p) => <option key={p.id} value={p.id}>Pot: {p.name} ({kes(p.balance)})</option>)}</Select>}</Field>}
        <Field label="Reason (members will see this)">{(id) => <Input id={id} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Welfare support for…" required />}</Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" block size="lg" loading={busy}><Send className="h-4 w-4" aria-hidden /> Send for approval</Button>
      </form>
    </Sheet>
  );
}

function InviteSheet({ open, groupId, onClose }: { open: boolean; groupId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [phone, setPhone] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const byPhone = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => post(`/api/groups/${groupId}/invitations`, { phone }))) {
      toast(`Invitation sent to ${phone} by SMS`);
      setPhone('');
      qc.invalidateQueries();
    }
  };
  const makeLink = async () => {
    const r = await run(() => post(`/api/groups/${groupId}/invitations`, {}));
    if (r) {
      setLink(`${location.origin}/join?token=${r.invitation.token}`);
      qc.invalidateQueries();
    }
  };
  return (
    <Sheet open={open} onClose={() => { setLink(null); onClose(); }} title="Invite members">
      <form onSubmit={byPhone} className="space-y-3">
        <Field label="Invite by phone" hint="They'll get an SMS. If they're not on WalletPro yet, the invitation waits for them to sign up.">
          {(id) => <Input id={id} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0712 345 678" required />}
        </Field>
        <Button type="submit" block loading={busy}>Send invitation</Button>
      </form>
      <div className="my-5 flex items-center gap-3 text-caption text-ink-2"><span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" /></div>
      {link ? (
        <div className="space-y-2">
          <div className="break-all rounded-md bg-sunken p-3 text-sm">{link}</div>
          <Button block variant="secondary" onClick={() => { navigator.clipboard?.writeText(link); toast('Link copied'); }}><Copy className="h-4 w-4" aria-hidden /> Copy link</Button>
          <p className="text-caption text-ink-2">Anyone with this link can join until it expires in 7 days. You can revoke it from the Members tab.</p>
        </div>
      ) : (
        <Button block variant="secondary" onClick={makeLink}>Create a share link</Button>
      )}
      {error && <div className="mt-3"><Alert>{error}</Alert></div>}
    </Sheet>
  );
}
