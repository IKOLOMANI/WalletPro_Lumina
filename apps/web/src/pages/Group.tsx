import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, CalendarDays, Check, ChevronDown, Copy, Download, FileText, FlaskConical, HandCoins, Landmark, LogOut, MoreVertical, Plus, Send, ShieldCheck, Smartphone, Target, UserPlus, Vote } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError, get, post, put } from '@/lib/api';
import { date, dateTime, dayLabel, formatAmountInput, kes, KIND_LABEL, maskedPhone, pct, phone, SEAT_LABEL, time, timeLeft } from '@/lib/format';
import { useAction, useClock, useHealth, useMe, useToast } from '@/lib/hooks';
import DemoPanel from '@/components/DemoPanel';
import { StkSheet, type Checkout } from '@/components/Mpesa';
import { PasscodeField } from '@/components/WalletSheets';
import { colourHex, useSelectedWalletId, useWallets, type WalletsData } from '@/lib/wallet';
import { Alert, Avatar, Badge, Button, ButtonAnchor, ButtonLink, Card, EmptyState, ErrorState, Field, GroupAvatar, HeroCard, HeroSkeleton, Input, ListIcon, ListItem, Money, Progress, SectionTitle, Select, Sheet, Skeleton, SkeletonList, Stat, Tabs, cx } from '@/components/ui';
import { GroupStatus } from './Home';
import { LOAN_STATUS } from '@/lib/labels';
import { RequestCard } from './Approvals';
import { FormationCard, type Formation } from '@/components/Formation';
import { ContributionsCard } from './Contributions';
import { GroupNumber } from '@/components/GroupNumber';
import { GroupPayInSheet } from '@/components/GroupPayIn';

type Summary = {
  group: { id: string; name: string; purpose: string; status: string; contribution_amount: number; contribution_frequency: string; per_txn_limit: number; created_by: string; due_day?: number | null; account_number?: string };
  wallet: { balance: number; reserved: number; available: number; loans_outstanding: number };
  members: { id: string; full_name: string; phone: string; seat: string | null; seat_status: string | null; joined_at: string; founder?: boolean }[];
  seats: { seat: string; status: string; user_id: string | null; full_name: string | null }[];
  pots: { id: string; name: string; target_amount: number; deadline: string; balance: number }[];
  pending: { requests: number; proposals: number };
  loanRules: { annual_rate_bps: number; method: string; max_term_months: number; penalty_monthly_bps: number };
  mySeat: string | null;
  allSeatsFilled: boolean;
  formation: Formation;
};

type Tab = 'activity' | 'requests' | 'votes' | 'members' | 'loans' | 'pots';

type MenuPanel = 'loans' | 'pots' | 'leave' | null;

export default function GroupPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  // Loans and Pots moved from tabs to the group menu (group.md); old links open those panels.
  const tab: Tab = raw === 'requests' || raw === 'votes' || raw === 'members' ? raw : 'activity';
  const panel: MenuPanel = raw === 'loans' || raw === 'pots' ? raw : null;
  const { data: me } = useMe();
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<Summary, Error>({ queryKey: ['group', id], queryFn: () => get(`/api/groups/${id}`), retry: false });
  const [sheet, setSheet] = useState<null | 'contribute' | 'payout' | 'invite' | 'menu' | 'payin'>(params.get('invite') === '1' ? 'invite' : params.get('contribute') === '1' ? 'contribute' : null);
  const [menuPanel, setMenuPanel] = useState<MenuPanel>(null);
  const [demo, setDemo] = useState(false);
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const openPanel = panel ?? menuPanel;
  const closePanel = () => {
    setMenuPanel(null);
    if (panel) setParams({}, { replace: true });
  };

  if (isPending) return <GroupSkeleton />;
  if (isError)
    return (error as ApiError)?.status === 404 ? (
      <Card><ErrorState title="This group isn't available" error="You may not be a member, or the link is out of date." /></Card>
    ) : (
      <Card><ErrorState title="We couldn't open this group" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>
    );
  const g = data.group;
  const active = g.status === 'active';
  const isOfficial = !!data.mySeat;
  const iAmFounder = data.members.some((m) => m.founder && m.id === me?.user.id);
  const role = data.mySeat && data.members.find((m) => m.id === me?.user.id)?.seat_status === 'accepted' ? SEAT_LABEL[data.mySeat] : iAmFounder ? 'Founder' : 'Member';
  const canInvite = !active || isOfficial;

  return (
    <div>
      <GroupHeader name={g.name} caption={`${role} · ${data.members.length} ${data.members.length === 1 ? 'member' : 'members'}`} status={g.status} onMenu={() => setSheet('menu')} />

      <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr] lg:gap-8">
        <div className="min-w-0 space-y-4">
          {active ? <WalletHero data={data} /> : <FormationCard data={data} />}
          {active && !data.allSeatsFilled && <Alert tone="warn">An official seat is vacant. Payouts are paused until members vote someone in (Votes tab).</Alert>}
          {active && (
            <>
              <Button variant="mpesa" size="lg" block onClick={() => setSheet('contribute')}>Contribute</Button>
              <div className="flex gap-2 sm:gap-3">
                <ButtonLink to={`/groups/${g.id}/borrow`} variant="secondary" className="flex-1 !px-2"><HandCoins className="h-5 w-5" aria-hidden /> Borrow</ButtonLink>
                {isOfficial && <Button variant="secondary" className="flex-1 !px-2" onClick={() => setSheet('payout')}><ArrowUpRight className="h-5 w-5" aria-hidden /> Payout</Button>}
                {canInvite && <Button variant="secondary" className="flex-1 !px-2" onClick={() => setSheet('invite')}><UserPlus className="h-5 w-5" aria-hidden /> Invite</Button>}
              </div>
            </>
          )}
          {!active && canInvite && <Button variant="secondary" block onClick={() => setSheet('invite')}><UserPlus className="h-5 w-5" aria-hidden /> Invite members</Button>}
          {g.account_number && <GroupNumber number={g.account_number} groupName={g.name} />}
          {active && <ContributionsCard groupId={g.id} />}
        </div>

        <div className="min-w-0">
          <div className="sticky top-0 z-10 -mx-4 bg-canvas px-4 lg:mx-0 lg:px-0">
            <Tabs
              label="Group"
              value={tab}
              onChange={(t) => setParams(t === 'activity' ? {} : { tab: t }, { replace: true })}
              items={[
                { value: 'activity', label: 'Activity' },
                { value: 'requests', label: 'Requests', count: data.pending.requests },
                { value: 'votes', label: 'Votes', count: data.pending.proposals },
                { value: 'members', label: 'Members' },
              ]}
            />
          </div>
          <div className="mt-4" role="tabpanel" aria-label={tab}>
            {tab === 'activity' && <Activity groupId={g.id} />}
            {tab === 'requests' && <Requests groupId={g.id} canCreate={active && isOfficial} onNew={() => setSheet('payout')} />}
            {tab === 'votes' && <Votes data={data} />}
            {tab === 'members' && <Members data={data} />}
          </div>
        </div>
      </div>

      <GroupMenu
        open={sheet === 'menu'}
        data={data}
        canInvite={canInvite}
        onClose={() => setSheet(null)}
        onPick={(p) => {
          setSheet(p === 'invite' ? 'invite' : p === 'payin' ? 'payin' : null);
          if (p === 'demo') setDemo(true);
          else if (p !== 'invite' && p !== 'payin') setMenuPanel(p);
        }}
      />
      <GroupPayInSheet open={sheet === 'payin'} groupId={g.id} groupName={g.name} groupNumber={g.account_number} onClose={() => setSheet(null)} />
      <DemoPanel trigger="none" open={demo} onClose={() => setDemo(false)} />
      <Sheet open={openPanel === 'loans'} onClose={closePanel} title="Group loans" caption={g.name} wide>
        <GroupLoans data={data} />
      </Sheet>
      <Sheet open={openPanel === 'pots'} onClose={closePanel} title="Savings pots" caption={g.name} wide>
        <Pots data={data} onContribute={() => { closePanel(); setSheet('contribute'); }} />
      </Sheet>
      <LeaveSheet open={openPanel === 'leave'} data={data} onClose={closePanel} />
      <ContributeSheet open={sheet === 'contribute'} data={data} onClose={() => setSheet(null)} onCheckout={(c) => { setSheet(null); setCheckout(c); }} />
      <PayoutSheet open={sheet === 'payout'} data={data} onClose={() => setSheet(null)} />
      <InviteSheet open={sheet === 'invite'} groupId={g.id} onClose={() => setSheet(null)} />
      <StkSheet
        checkout={checkout}
        onClose={() => setCheckout(null)}
        title="Contribute with M-Pesa"
        caption={g.name}
        successText={(amount) => `${kes(amount)} added to ${g.name}`}
        successNote="Every member gets an SMS."
        onRetry={() => { setCheckout(null); setSheet('contribute'); }}
      />
    </div>
  );
}

/** Top bar: back, group name + "Role · N members", menu (group.md §1). Desktop: 56 px avatar + title. */
function GroupHeader({ name, caption, status, onMenu }: { name: string; caption: string; status: string; onMenu: () => void }) {
  const nav = useNavigate();
  return (
    <header className="-mx-4 mb-4 flex items-center gap-1 px-2 pt-2 lg:mx-0 lg:mb-6 lg:gap-4 lg:px-0 lg:pt-8">
      <button type="button" onClick={() => (history.length > 1 ? nav(-1) : nav('/groups'))} className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-ink hover:bg-sunken lg:hidden" aria-label="Back">
        <ArrowLeft className="h-6 w-6" strokeWidth={1.75} />
      </button>
      <span className="hidden lg:block"><GroupAvatar name={name} size={56} /></span>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-heading lg:text-title">{name}</h1>
        <p className="flex items-center gap-2 text-caption text-ink-3 lg:text-small">
          {caption}
          {status !== 'active' && status !== 'pending_officials' && <GroupStatus status={status} />}
        </p>
      </div>
      <button type="button" onClick={onMenu} className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-ink hover:bg-sunken lg:bg-surface lg:shadow-e1" aria-label="Group menu">
        <MoreVertical className="h-6 w-6" strokeWidth={1.75} />
      </button>
    </header>
  );
}

/** Indigo wallet hero with the balance breakdown (system.md §4 Balance breakdown). */
function WalletHero({ data }: { data: Summary }) {
  const w = data.wallet;
  const total = Math.max(1, w.available + w.reserved);
  return (
    <HeroCard label="Group wallet">
      <Money cents={w.balance} size="xl" className="mt-1 block" />
      {data.group.status !== 'active' && <p className="mt-2 text-small text-brand-200">This group starts when all three officials accept.</p>}
      <div className="mt-5 flex h-2.5 gap-1 overflow-hidden" aria-hidden>
        <span className="rounded-full bg-white" style={{ width: `${(w.available / total) * 100}%` }} />
        {w.reserved > 0 && <span className="rounded-full bg-gold-400" style={{ width: `${(w.reserved / total) * 100}%` }} />}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4">
        <div>
          <p className="flex items-center gap-1.5 text-small text-brand-200"><span className="h-2 w-2 shrink-0 rounded-full bg-white" aria-hidden />Available</p>
          <p className="text-body font-bold tabular sm:text-heading">{kes(w.available)}</p>
        </div>
        <div>
          <p className="flex items-center gap-1.5 text-small text-brand-200"><span className="h-2 w-2 shrink-0 rounded-full bg-gold-400" aria-hidden />On hold</p>
          <p className="text-body font-bold tabular sm:text-heading">{kes(w.reserved)}</p>
        </div>
      </div>
      <div className="mt-4 space-y-2 border-t border-white/10 pt-4 text-small text-brand-200">
        {w.loans_outstanding > 0 && <p>Plus {kes(w.loans_outstanding)} lent to members</p>}
        <p className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 shrink-0 text-gold-300" aria-hidden />Every payout needs all 3 officials</p>
      </div>
    </HeroCard>
  );
}

function GroupSkeleton() {
  return (
    <div className="pt-3 lg:pt-8" role="status" aria-label="Loading">
      <div className="mb-4 flex items-center gap-3"><Skeleton className="h-12 w-12 rounded-md" /><span className="flex-1 space-y-2"><Skeleton className="h-5 w-1/2" /><Skeleton className="h-3 w-1/3" /></span></div>
      <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr] lg:gap-8">
        <div className="space-y-4"><HeroSkeleton /><Skeleton className="h-14 w-full rounded-md" /></div>
        <Card><SkeletonList rows={4} /></Card>
      </div>
    </div>
  );
}

/** Group menu (⋮): loans, pots, invite, leave (group.md §Group menu). */
function GroupMenu({ open, data, canInvite, onClose, onPick }: { open: boolean; data: Summary; canInvite: boolean; onClose: () => void; onPick: (p: 'loans' | 'pots' | 'invite' | 'leave' | 'demo' | 'payin') => void }) {
  const { data: health } = useHealth();
  const items: { key: 'loans' | 'pots' | 'invite' | 'leave' | 'demo' | 'payin'; label: string; meta: string; icon: ReactNode; tone?: 'out' | 'pending' }[] = [
    ...(health?.demoMode ? [{ key: 'demo' as const, label: 'Demo tools', meta: 'Switch person, SMS inbox, clock', icon: <FlaskConical aria-hidden />, tone: 'pending' as const }] : []),
    { key: 'loans', label: 'Group loans', meta: 'Loans, loan rules and applying', icon: <HandCoins aria-hidden /> },
    { key: 'payin', label: 'Pay in by bank', meta: 'Bank details and the group account number', icon: <Landmark aria-hidden /> },
    { key: 'pots', label: 'Savings pots', meta: `${data.pots.length} pot${data.pots.length === 1 ? '' : 's'}`, icon: <Target aria-hidden /> },
    ...(canInvite ? [{ key: 'invite' as const, label: 'Invite members', meta: 'By phone or share link', icon: <UserPlus aria-hidden /> }] : []),
    { key: 'leave', label: 'Leave group', meta: 'Your wallet stays yours', icon: <LogOut aria-hidden />, tone: 'out' },
  ];
  return (
    <Sheet open={open} onClose={onClose} title="Group menu" caption={data.group.name}>
      <ul className="-mx-5 divide-y divide-line">
        {items.map((i) => (
          <li key={i.key}>
            <ListItem onClick={() => onPick(i.key)} leading={<ListIcon tone={i.tone ?? 'group'}>{i.icon}</ListIcon>} title={i.label} meta={i.meta} />
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function LeaveSheet({ open, data, onClose }: { open: boolean; data: Summary; onClose: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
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
    <Sheet open={open} onClose={onClose} title="Leave group" caption={data.group.name}>
      <p className="text-small text-ink-2">Your wallet stays yours. Any unpaid loan from this group stays on record and must still be repaid.{data.mySeat && ' Your official seat will become vacant and payouts will pause until it is filled.'}</p>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="danger" onClick={leave}><LogOut className="h-5 w-5" aria-hidden /> Leave</Button>
      </div>
    </Sheet>
  );
}

// ---------------- Activity (BL-032, BL-034) ----------------
type Txn = { cursor: number; id?: string; ledger_txn_id?: string; kind: string; description: string; amount: number; created_at: string; external_ref: string | null; account_kind: string; account_name: string; reverses_id: string | null; reversed_by: string | null };

/** The last 12 calendar months, newest first, as { value: 'YYYY-MM', from, to, label }. */
function recentMonths(now: Date) {
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
    const iso = (x: Date) => x.toISOString().slice(0, 10);
    return { value: iso(d).slice(0, 7), from: iso(d), to: iso(end), label: d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
  });
}

/** Row title: the person or counterparty ("Grace Njeri", "Loan to Grace Njeri"), not the full description. */
function counterparty(description: string) {
  const head = description.split(':')[0]!.trim();
  return head.replace(/^(Contribution|Deposit|Repayment|Payment) from /i, '');
}

function Activity({ groupId }: { groupId: string }) {
  const { now } = useClock();
  const months = recentMonths(now);
  const [month, setMonth] = useState<string>(''); // '' = all time
  const [picking, setPicking] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [detail, setDetail] = useState<Txn | null>(null);
  const m = months.find((x) => x.value === month);
  const qs = m ? `&from=${m.from}&to=${m.to}` : '';
  const q = useInfiniteQuery<{ items: Txn[]; nextCursor: number | null }>({
    queryKey: ['history', groupId, month],
    queryFn: ({ pageParam }) => get(`/api/groups/${groupId}/transactions?${pageParam ? `before=${pageParam}` : ''}${qs}`),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const days: [string, Txn[]][] = [];
  for (const t of items) {
    const d = dayLabel(t.created_at, now);
    const last = days[days.length - 1];
    if (last && last[0] === d) last[1].push(t);
    else days.push([d, [t]]);
  }
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <button type="button" onClick={() => setPicking(true)} className="flex h-10 items-center gap-2 rounded-full bg-surface px-4 text-small font-semibold text-ink-2 shadow-e1 hover:text-ink">
          <CalendarDays className="h-4 w-4 text-brand-600" aria-hidden />
          {m ? m.label : 'All time'}
          <ChevronDown className="h-4 w-4" aria-hidden />
        </button>
        <Button variant="ghost" className="-mr-3" onClick={() => setExporting(true)}><Download className="h-4 w-4" aria-hidden /> Statement</Button>
      </div>
      {q.isPending ? (
        <Card><SkeletonList rows={4} /></Card>
      ) : q.isError ? (
        <Card><ErrorState title="We couldn't load the activity" error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} home={false} /></Card>
      ) : items.length ? (
        <Card className="pb-1">
          {days.map(([d, list]) => (
            <div key={d}>
              <p className="px-4 pt-4 text-caption text-ink-3">{d}</p>
              <ul className="divide-y divide-line">
                {list.map((t) => (
                  <li key={t.cursor}>
                    <ListItem
                      onClick={() => setDetail(t)}
                      chevron={false}
                      leading={<ListIcon tone={t.amount > 0 ? 'in' : 'neutral'}>{t.amount > 0 ? <ArrowDownLeft aria-hidden /> : <ArrowUpRight aria-hidden />}</ListIcon>}
                      title={<span className={cx(t.reversed_by && 'line-through decoration-ink-3')}>{counterparty(t.description)}</span>}
                      meta={
                        <span className="flex min-w-0 gap-1">
                          <span className="truncate">{KIND_LABEL[t.kind] ?? t.kind}{t.reversed_by ? ' · Reversed' : t.reverses_id ? ' · Reversal' : ''}</span>
                          <span className="shrink-0">· {time(t.created_at)}</span>
                        </span>
                      }
                      trailing={<Money cents={t.amount} sign tone="auto" size="md" />}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {q.hasNextPage && (
            <div className="p-3"><Button variant="secondary" block loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load more</Button></div>
          )}
        </Card>
      ) : (
        <Card><EmptyState icon={<ArrowDownLeft />} title="No money has moved yet">Contributions appear here the moment M-Pesa confirms.</EmptyState></Card>
      )}

      <Sheet open={picking} onClose={() => setPicking(false)} title="Show activity for">
        <ul className="-mx-5 divide-y divide-line">
          {[{ value: '', label: 'All time' }, ...months].map((x) => (
            <li key={x.value}>
              <button type="button" onClick={() => { setMonth(x.value); setPicking(false); }} className="flex min-h-12 w-full items-center justify-between px-5 py-3 text-left text-body hover:bg-sunken/60" aria-pressed={month === x.value}>
                {x.label}
                {month === x.value && <Check className="h-5 w-5 text-brand-600" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
      <Sheet open={exporting} onClose={() => setExporting(false)} title="Download statement" caption={m ? m.label : 'All time'}>
        <p className="text-small text-ink-2">The same list every member sees, for the period you chose.</p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <ButtonAnchor href={`/api/groups/${groupId}/transactions/export?format=pdf${qs}`} variant="secondary"><FileText className="h-5 w-5" aria-hidden /> PDF</ButtonAnchor>
          <ButtonAnchor href={`/api/groups/${groupId}/transactions/export?format=csv${qs}`} variant="secondary"><Download className="h-5 w-5" aria-hidden /> CSV</ButtonAnchor>
        </div>
      </Sheet>
      <Sheet open={!!detail} onClose={() => setDetail(null)} title={detail ? KIND_LABEL[detail.kind] ?? 'Transaction' : ''} caption={detail ? dateTime(detail.created_at) : undefined}>
        {detail && (
          <div>
            <Money cents={detail.amount} sign tone="auto" size="lg" />
            <p className="mt-1 text-body">{detail.description}</p>
            <dl className="mt-4 divide-y divide-line rounded-md bg-sunken text-small">
              {detail.external_ref && <div className="flex justify-between gap-3 px-4 py-3"><dt className="text-ink-2">M-Pesa receipt</dt><dd className="font-semibold">{detail.external_ref}</dd></div>}
              <div className="flex justify-between gap-3 px-4 py-3"><dt className="text-ink-2">Account</dt><dd className="text-right font-semibold">{detail.account_name}</dd></div>
              <div className="flex justify-between gap-3 px-4 py-3"><dt className="text-ink-2">Ledger reference</dt><dd className="font-mono text-caption">#{detail.cursor}</dd></div>
            </dl>
            {detail.reverses_id && <div className="mt-3"><Badge tone="warn">Reverses an earlier entry</Badge></div>}
            {detail.reversed_by && <div className="mt-3"><Badge>Reversed by a later entry</Badge></div>}
          </div>
        )}
      </Sheet>
    </div>
  );
}

function Requests({ groupId, canCreate, onNew }: { groupId: string; canCreate: boolean; onNew: () => void }) {
  const qc = useQueryClient();
  // While a payout is with the partner ("Sending…"), poll until it completes or fails, then
  // refresh the wallet so the hold and balance change on screen without a reload.
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<{ items: any[] }>({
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
  return (
    <div className="space-y-3">
      {canCreate && <Button variant="secondary" block onClick={onNew}><Plus className="h-5 w-5" aria-hidden /> New payout</Button>}
      {isLoading ? <Card><SkeletonList rows={2} /></Card> : isError ? (
        <Card><ErrorState title="We couldn't check for requests" error={error} onRetry={() => refetch()} retrying={isFetching} home={false} /></Card>
      ) : !data?.items.length ? (
        <Card><EmptyState icon={<Send />} title="No payout requests">Officials create them; all three must approve before money moves.</EmptyState></Card>
      ) : data.items.map((r) => <RequestCard key={r.id} r={r} />)}
    </div>
  );
}

// ---------------- Votes (BL-026, BL-062) ----------------
function Votes({ data }: { data: Summary }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: me } = useMe();
  const { now } = useClock();
  const [open, setOpen] = useState(false);
  const { data: list, isLoading, isError, error, refetch, isFetching } = useQuery<{ items: any[] }>({ queryKey: ['proposals', data.group.id], queryFn: () => get(`/api/groups/${data.group.id}/proposals`) });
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
      : p.kind === 'elect_chair' ? 'Chair election'
      : `Make ${p.replacement_name} the ${SEAT_LABEL[p.seat]}`;
  return (
    <div className="space-y-3">
      <div className="flex justify-end"><Button variant="ghost" className="-mr-3" onClick={() => setOpen(true)}><Vote className="h-4 w-4" aria-hidden /> Propose a change</Button></div>
      {isLoading && <Card><SkeletonList rows={2} /></Card>}
      {isError && <Card><ErrorState title="We couldn't check for votes" error={error} onRetry={() => refetch()} retrying={isFetching} home={false} /></Card>}
      {!isLoading && !isError && !list?.items.length && <Card><EmptyState icon={<Vote />} title="No open votes">Loan requests and rule changes are decided here.</EmptyState></Card>}
      {list?.items.map((p) => {
        if (p.kind === 'elect_chair') return <ElectionRow key={p.id} p={p} groupActive={data.group.status === 'active'} />;
        const t = p.tally ?? {};
        const isSubject = (p.kind !== 'replace_official' && p.subject_user_id === me?.user.id);
        return (
          <Card key={p.id} className="p-4">
            <div className="flex items-start justify-between gap-2">
              <p className="font-bold">{describe(p)}</p>
              {p.status === 'open' ? <Badge tone="warn">{timeLeft(p.closes_at, now)}</Badge> : <Badge tone={p.status === 'passed' ? 'good' : 'bad'}>{p.status === 'passed' ? 'Passed' : 'Failed'}</Badge>}
            </div>
            <p className="mt-1 text-caption text-ink-3">Proposed by {p.created_by_name} · {dateTime(p.created_at)}</p>
            <TallyBar yes={t.yes ?? 0} no={t.no ?? 0} eligible={t.eligible ?? 0} />
            <p className="mt-2 text-caption text-ink-2">{t.yes ?? 0} for · {t.no ?? 0} against · {Math.max(0, (t.eligible ?? 0) - (t.cast ?? 0))} to vote · needs 50% turnout</p>
            {p.status === 'open' && (
              p.my_vote !== null && p.my_vote !== undefined ? <p className="mt-3 rounded-md bg-pos-50 px-4 py-3 text-small font-semibold text-pos-700">You voted {p.my_vote ? 'For' : 'Against'}.</p>
                : isSubject ? <p className="mt-3 text-small text-ink-2">You can't vote on this one.</p>
                : <div className="mt-3 grid grid-cols-2 gap-2"><Button variant="secondary" onClick={() => vote(p.id, false)}>Against</Button><Button variant="primary" onClick={() => vote(p.id, true)}>For</Button></div>
            )}
          </Card>
        );
      })}
      <ProposalSheet open={open} onClose={() => setOpen(false)} data={data} />
    </div>
  );
}

/** A chair election in the Votes list: the ballot itself lives in the setup card at the top of the group. */
function ElectionRow({ p, groupActive }: { p: any; groupActive: boolean }) {
  const open = p.status === 'open';
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="font-bold">Chair election{p.round > 1 ? ' (runoff)' : ''}</p>
        {open ? <Badge tone="warn">{p.phase === 'voting' ? 'Voting' : 'Nominations'}</Badge> : <Badge tone={p.status === 'passed' ? 'good' : 'bad'}>{p.status === 'passed' ? 'Chair elected' : 'No Chair elected'}</Badge>}
      </div>
      <p className="mt-1 text-caption text-ink-3">Started by {p.created_by_name} · {dateTime(p.created_at)}</p>
      {open && !groupActive && (
        <Button variant="secondary" block className="mt-3" onClick={() => document.getElementById('formation')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          <Vote className="h-4 w-4" aria-hidden /> {p.phase === 'voting' ? 'Go to the ballot' : 'Stand or nominate'}
        </Button>
      )}
    </Card>
  );
}

/** For (pos) / Against (neg) / not voted (sunken) as one bar. */
function TallyBar({ yes, no, eligible }: { yes: number; no: number; eligible: number }) {
  const total = Math.max(1, eligible);
  return (
    <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-sunken" role="img" aria-label={`${yes} for, ${no} against, out of ${eligible} members`}>
      {yes > 0 && <span className="bg-pos-500" style={{ width: `${(yes / total) * 100}%` }} />}
      {no > 0 && <span className="bg-neg-500" style={{ width: `${(no / total) * 100}%` }} />}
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
  const { data: me } = useMe();
  const rank = (m: Summary['members'][number]) => (m.seat && m.seat_status === 'accepted' ? ['chairperson', 'treasurer', 'secretary'].indexOf(m.seat) : 9);
  const list = [...data.members].sort((a, b) => rank(a) - rank(b) || a.full_name.localeCompare(b.full_name));
  return (
    <div>
      <Card>
        <ul className="divide-y divide-line">
          {list.map((m) => (
            <li key={m.id}>
              <ListItem
                leading={<Avatar name={m.full_name} />}
                title={<>{m.full_name}{m.id === me?.user.id && <span className="font-normal text-ink-3"> (you)</span>}</>}
                meta={
                  <>
                    {/* Below sm the role moves from the badge into the caption so names are not cut off at 360 px. */}
                    {m.seat && (m.seat_status === 'accepted' || m.seat_status === 'nominated') ? <span className="sm:hidden">{m.seat_status === 'accepted' ? SEAT_LABEL[m.seat] : 'Nominated'} · </span> : m.founder ? <span className="sm:hidden">Founder · </span> : null}
                    {maskedPhone(m.phone)}
                    <span className="hidden sm:inline"> · joined {date(m.joined_at)}</span>
                  </>
                }
                trailing={
                  m.seat && m.seat_status === 'accepted' ? <span className="hidden sm:block"><Badge tone="brand">{SEAT_LABEL[m.seat]}</Badge></span> : m.seat && m.seat_status === 'nominated' ? <span className="hidden sm:block"><Badge tone="warn">Nominated</Badge></span> : m.founder ? <span className="hidden sm:block"><Badge>Founder</Badge></span> : undefined
                }
              />
            </li>
          ))}
        </ul>
      </Card>
      {data.group.status === 'active' && <OfficialsSummary data={data} />}
      <InvitationsList groupId={data.group.id} />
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
  const pending = data.items.filter((i) => i.status === 'pending').length;
  return (
    <details className="group mt-6">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-heading">
        {pending ? `Pending invitations (${pending})` : 'Invitations'}
        <ChevronDown className="h-5 w-5 text-ink-3 transition group-open:rotate-180" aria-hidden />
      </summary>
      <Card className="mt-2 divide-y divide-line">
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
    </details>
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
        {data.group.status === 'active' && <ButtonLink to={`/groups/${data.group.id}/borrow`} className="mt-3" block><HandCoins className="h-5 w-5" aria-hidden /> Apply for a loan</ButtonLink>}
      </Card>
      {isLoading ? <Card><SkeletonList rows={2} /></Card> : list?.items.length ? (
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
                <div className="flex justify-end gap-1">{l.overdue_flag && <Badge tone="bad">30+ days overdue</Badge>}<Badge tone={LOAN_STATUS[l.status]?.tone ?? statusTone[l.status]}>{LOAN_STATUS[l.status]?.label ?? 'Loan'}</Badge></div>
              </div>
            </Link>
          ))}
        </Card>
      ) : <Card><EmptyState icon={<HandCoins />} title="No loans yet">Members apply from Borrow; the group votes, then all three officials release the money.</EmptyState></Card>}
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
      )) : <Card><EmptyState icon={<Target />} title="No savings pots">Pots let the group save towards a target, like a December party or land deposit.</EmptyState></Card>}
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
/** Contribute (contribute.md): amount, "Pay with" My wallet or M-Pesa, then passcode and receipt for a wallet payment. */
function ContributeSheet({ open, data, onClose, onCheckout }: { open: boolean; data: Summary; onClose: () => void; onCheckout: (c: Checkout) => void }) {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const nav = useNavigate();
  const { data: wl } = useWallets();
  const wallets = wl?.wallets ?? [];
  const selectedId = useSelectedWalletId();
  const agreed = data.group.contribution_amount / 100;
  const [amount, setAmount] = useState(formatAmountInput(String(agreed)));
  const [potId, setPotId] = useState('');
  const [source, setSource] = useState<'wallet' | 'mpesa' | null>(null); // null = not chosen by hand
  const [walletId, setWalletId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [step, setStep] = useState<'form' | 'passcode' | 'result'>('form');
  const [passcode, setPasscode] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const [paid, setPaid] = useState<{ wallet: string; left: number | null; at: Date } | null>(null);
  const clientRef = useRef(crypto.randomUUID());
  const { busy, error, run, setError } = useAction();
  useEffect(() => {
    if (open) {
      setAmount(formatAmountInput(String(agreed)));
      setError(null);
      setSource(null);
      setWalletId(null);
      setStep('form');
      setPasscode('');
      setFailed(null);
      setPaid(null);
      clientRef.current = crypto.randomUUID();
    }
  }, [open, agreed, setError]);
  const value = Number(amount.replace(/,/g, ''));
  const valid = Number.isFinite(value) && value > 0;
  const cents = Math.round(value * 100);
  const wallet = wallets.find((w) => w.id === (walletId ?? selectedId)) ?? wallets.find((w) => w.isMain) ?? wallets[0];
  const covers = !!wallet && valid && wallet.available >= cents;
  // Default to the wallet when it covers the amount; never override a choice made by hand.
  const pay: 'wallet' | 'mpesa' = source ?? (covers ? 'wallet' : 'mpesa');
  const short = !!wallet && valid && !covers;
  const walletLabel = wallet?.isMain ? 'My wallet' : wallet?.name ?? 'My wallet';
  const chips = [agreed, agreed * 2];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return setError('Enter an amount to contribute.');
    if (pay === 'wallet') return setStep('passcode');
    const r = await run(() => post(`/api/groups/${data.group.id}/contributions`, { amount: value, potId: potId || undefined }));
    if (r) onCheckout(r.checkout);
  };
  const [paying, setPaying] = useState(false);
  const [passErr, setPassErr] = useState<string | null>(null);
  const confirm = async (code = passcode) => {
    if (code.length !== 4 || paying) return;
    setPaying(true);
    setPassErr(null);
    try {
      const r: any = await post(`/api/groups/${data.group.id}/contributions`, { amount: value, source: 'wallet', walletId: wallet?.id, passcode: code, clientRef: clientRef.current, potId: potId || undefined });
      const fresh = await get<WalletsData>('/api/wallets').catch(() => null);
      setPaid({ wallet: wallet?.isMain ? 'Main wallet' : r.fromWallet?.name ?? walletLabel, left: fresh?.wallets.find((w) => w.id === (wallet?.id ?? r.fromWallet?.id))?.balance ?? null, at: new Date() });
      qc.invalidateQueries();
      setStep('result');
    } catch (err: any) {
      setPasscode('');
      if (err?.status === 401 || err?.status === 403 || /passcode/i.test(err?.message ?? '')) setPassErr(err.message);
      else { setFailed(err?.message ?? 'Something went wrong.'); setStep('result'); }
    } finally {
      setPaying(false);
    }
  };
  const addMoney = () => { onClose(); nav('/wallet'); };

  return (
    <Sheet open={open} onClose={onClose} title="Contribute" caption={data.group.name}>
      {step === 'form' && (
        <form onSubmit={submit} className="space-y-4">
          {!!data.pots.length && (
            <div className="flex gap-1 rounded-md bg-sunken p-1" role="radiogroup" aria-label="Pay into">
              {[{ id: '', name: 'Group wallet' }, ...data.pots].map((p) => (
                <button key={p.id} type="button" role="radio" aria-checked={potId === p.id} onClick={() => setPotId(p.id)} className={cx('min-h-11 flex-1 truncate rounded-[10px] px-3 text-small font-semibold', potId === p.id ? 'bg-surface text-ink shadow-e1' : 'text-ink-2')}>
                  {p.name}
                </button>
              ))}
            </div>
          )}
          <Field label="Amount" error={error} hint={`Agreed contribution: ${kes(data.group.contribution_amount)} ${data.group.contribution_frequency === 'monthly' ? 'a month' : data.group.contribution_frequency}`}>
            {(id, aria) => <Input {...aria} id={id} prefix="KES" inputMode="decimal" value={amount} onChange={(e) => setAmount(formatAmountInput(e.target.value))} className="!text-2xl font-extrabold" required />}
          </Field>
          <div className="flex flex-wrap gap-2">
            {chips.map((c) => (
              <button key={c} type="button" onClick={() => setAmount(formatAmountInput(String(c)))} aria-pressed={value === c} className={cx('h-11 rounded-full px-4 text-small font-semibold shadow-e1', value === c ? 'bg-brand-800 text-white' : 'bg-surface text-ink-2')}>
                {kes(c * 100)}
              </button>
            ))}
            <button type="button" onClick={() => setAmount('')} aria-pressed={!chips.includes(value)} className={cx('h-11 rounded-full px-4 text-small font-semibold shadow-e1', !chips.includes(value) ? 'bg-brand-800 text-white' : 'bg-surface text-ink-2')}>Other</button>
          </div>
          <div role="radiogroup" aria-label="Pay with" className="space-y-2">
            <p className="text-small font-semibold text-ink-2">Pay with</p>
            {wallet && (
              <div className={cx('flex min-h-14 items-center gap-3 rounded-md px-3 py-2 ring-1', short ? 'bg-sunken ring-line' : pay === 'wallet' ? 'bg-brand-50 ring-brand-600' : 'bg-surface ring-line')}>
                <button type="button" role="radio" aria-checked={pay === 'wallet'} aria-label={`${walletLabel}, ${kes(wallet.available)} available`} disabled={short} onClick={() => (pay === 'wallet' && wallets.length > 1 ? setPicking(true) : setSource('wallet'))} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-60">
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{walletLabel}</span>
                    <span className="block text-caption text-ink-2">{short ? `You have ${kes(wallet.available)}.` : `${wallet.isMain ? 'Main' : wallet.name} · ${kes(wallet.available)} available`}</span>
                  </span>
                  <span className={cx('grid h-6 w-6 shrink-0 place-items-center rounded-full border-2', pay === 'wallet' && !short ? 'border-brand-700 bg-brand-700 text-white' : 'border-n-300')} aria-hidden>{pay === 'wallet' && !short && <Check className="h-4 w-4" strokeWidth={3} />}</span>
                </button>
                {short && <button type="button" onClick={addMoney} className="min-h-11 shrink-0 px-1 text-small font-semibold text-brand-700 underline">Add money</button>}
                {!short && wallets.length > 1 && <button type="button" onClick={() => setPicking(true)} aria-label="Choose a wallet" className="grid h-11 w-11 shrink-0 place-items-center text-ink-3"><ChevronDown className="h-5 w-5" aria-hidden /></button>}
              </div>
            )}
            <button type="button" role="radio" aria-checked={pay === 'mpesa'} onClick={() => setSource('mpesa')} className={cx('flex min-h-14 w-full items-center gap-3 rounded-md px-3 text-left ring-1', pay === 'mpesa' ? 'bg-brand-50 ring-brand-600' : 'bg-surface ring-line')}>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">M-Pesa</span>
                <span className="block text-caption text-ink-2">Prompt to {phone(me?.user.phone)}</span>
              </span>
              <span className={cx('grid h-6 w-6 shrink-0 place-items-center rounded-full border-2', pay === 'mpesa' ? 'border-brand-700 bg-brand-700 text-white' : 'border-n-300')} aria-hidden>{pay === 'mpesa' && <Check className="h-4 w-4" strokeWidth={3} />}</span>
            </button>
          </div>
          {pay === 'wallet' ? (
            <Button type="submit" block size="lg" loading={busy} disabled={!valid || short}>{valid ? `Pay ${kes(cents)} from ${walletLabel}` : `Pay from ${walletLabel}`}</Button>
          ) : (
            <Button type="submit" block size="lg" variant="mpesa" loading={busy} disabled={!valid}>{valid ? `Pay ${kes(cents)} with M-Pesa` : 'Pay with M-Pesa'}</Button>
          )}
        </form>
      )}
      {step === 'passcode' && (
        <form onSubmit={(e) => { e.preventDefault(); confirm(); }} className="space-y-4">
          <p className="text-heading">Enter your passcode to pay {kes(cents)} to {data.group.name}</p>
          <PasscodeField value={passcode} onChange={(v) => { setPasscode(v); setPassErr(null); if (v.length === 4) confirm(v); }} error={passErr} />
          <Button type="submit" block size="lg" loading={paying} disabled={passcode.length !== 4}>Pay {kes(cents)}</Button>
          <Button variant="ghost" block type="button" onClick={() => { setStep('form'); setPasscode(''); setPassErr(null); }} disabled={paying}>Back</Button>
        </form>
      )}
      {step === 'result' && (
        <div className="space-y-4 text-center" role="status">
          {paid ? (
            <>
              <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-pos-50 text-pos-700"><Check className="h-7 w-7" aria-hidden /></div>
              <p className="text-heading">{kes(cents)} paid to {data.group.name}</p>
              <p className="text-small text-ink-2">From {paid.wallet}{paid.left != null && ` · new balance ${kes(paid.left)}`}<br />{time(paid.at)}</p>
              <Button block size="lg" onClick={onClose}>Done</Button>
            </>
          ) : (
            <>
              <p className="text-heading">Payment didn't go through</p>
              <p className="text-small text-ink-2">No money was taken. {failed}</p>
              <Button block size="lg" onClick={() => { clientRef.current = crypto.randomUUID(); setStep('passcode'); setFailed(null); }}>Try again</Button>
              <Button block variant="secondary" onClick={() => { setSource('mpesa'); setStep('form'); setFailed(null); }}>Pay with M-Pesa instead</Button>
            </>
          )}
        </div>
      )}
      <Sheet open={picking} onClose={() => setPicking(false)} title="Pay from">
        <ul className="space-y-2">
          {wallets.map((w) => (
            <li key={w.id}>
              <button type="button" onClick={() => { setWalletId(w.id); setSource('wallet'); setPicking(false); }} disabled={valid && w.available < cents} className={cx('flex min-h-14 w-full items-center gap-3 rounded-md px-3 text-left ring-1 disabled:opacity-50', w.id === wallet?.id ? 'bg-brand-50 ring-brand-600' : 'bg-surface ring-line')}>
                <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: colourHex(w.colour) }} aria-hidden />
                <span className="min-w-0 flex-1 truncate font-semibold">{w.isMain ? 'Main wallet' : w.name}</span>
                <span className="text-small text-ink-2">{kes(w.available)}</span>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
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
