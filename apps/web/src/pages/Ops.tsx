import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, BookOpen, CheckCircle2, GitCompareArrows, IdCard, LayoutGrid, MessageSquare, Package, RefreshCw, Scale, ScrollText, Settings2, Siren, XCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { get, post, put } from '@/lib/api';
import { date, dateTime, kes, KIND_LABEL, pct } from '@/lib/format';
import { useAction, useMe, useToast } from '@/lib/hooks';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Input, Sheet, Skeleton, SkeletonList, Stat, Tabs, cx } from '@/components/ui';

type Tab = 'overview' | 'kyc' | 'transactions' | 'recon' | 'alerts' | 'products' | 'settings' | 'audit' | 'messages';

const SECTIONS: { value: Tab; label: string; icon: typeof LayoutGrid; count?: 'kyc_queue' | 'recon_open' | 'alerts_open' }[] = [
  { value: 'overview', label: 'Overview', icon: LayoutGrid },
  { value: 'kyc', label: 'KYC review', icon: IdCard, count: 'kyc_queue' },
  { value: 'transactions', label: 'Ledger', icon: BookOpen },
  { value: 'recon', label: 'Reconciliation', icon: GitCompareArrows, count: 'recon_open' },
  { value: 'alerts', label: 'Monitoring', icon: Siren, count: 'alerts_open' },
  { value: 'products', label: 'Savings products', icon: Package },
  { value: 'settings', label: 'Settings', icon: Settings2 },
  { value: 'audit', label: 'Audit log', icon: ScrollText },
  { value: 'messages', label: 'SMS/email', icon: MessageSquare },
];

/** Section nav: scrolling tabs on phones, a vertical list on desktop (ops is desktop-first). */
function SectionNav({ tab, onChange, ov }: { tab: Tab; onChange: (t: Tab) => void; ov: any }) {
  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(e.key in keys)) return;
    e.preventDefault();
    const next = SECTIONS[(i + keys[e.key]! + SECTIONS.length) % SECTIONS.length]!;
    onChange(next.value);
    (document.getElementById(`ops-tab-${next.value}`) as HTMLElement | null)?.focus();
  };
  return (
    <div className="-mx-4 overflow-x-auto px-4 lg:mx-0 lg:overflow-visible lg:px-0">
      <div role="tablist" aria-label="Operations" aria-orientation="vertical" className="flex min-w-max gap-1 border-b border-line lg:min-w-0 lg:flex-col lg:border-0">
        {SECTIONS.map((s, i) => {
          const selected = tab === s.value;
          const n = s.count ? ov?.[s.count] : 0;
          return (
            <button
              key={s.value}
              id={`ops-tab-${s.value}`}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(s.value)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={cx(
                'flex h-12 items-center gap-3 whitespace-nowrap px-3 text-small transition lg:rounded-md lg:text-body',
                selected ? 'border-b-[3px] border-brand-600 font-bold text-brand-700 lg:border-0 lg:bg-brand-50' : 'border-b-[3px] border-transparent font-medium text-ink-3 hover:text-ink lg:border-0 lg:hover:bg-sunken',
              )}
            >
              <s.icon className="hidden h-5 w-5 lg:block" strokeWidth={1.75} aria-hidden />
              {s.label}
              {!!n && <span className={cx('min-w-[20px] rounded-full px-1.5 text-center text-xs font-bold leading-5 lg:ml-auto', s.value === 'alerts' ? 'bg-neg-500 text-white' : 'bg-gold-400 text-brand-950')}>{n}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function OpsPage() {
  const [params, setParams] = useSearchParams();
  const { data: me } = useMe();
  const tab = (params.get('tab') as Tab) || (location.pathname.endsWith('/recon') ? 'recon' : 'overview');
  const { data: ov, dataUpdatedAt, isError: ovError, error: ovErr, refetch: ovRefetch, isFetching: ovFetching } = useQuery<any>({ queryKey: ['ops-overview'], queryFn: () => get('/api/ops/overview'), refetchInterval: 15000 });
  const go = (t: Tab) => setParams({ tab: t }, { replace: true });
  const section = SECTIONS.find((s) => s.value === tab);
  return (
    <div className="pt-2 lg:pt-0">
      <div className="lg:grid lg:grid-cols-[224px_1fr] lg:gap-8">
        <div className="lg:sticky lg:top-6 lg:self-start">
          <p className="mb-2 hidden text-caption font-semibold text-ink-3 lg:block">Operations</p>
          <SectionNav tab={tab} onChange={go} ov={ov} />
        </div>
        <div className="mt-5 min-w-0 lg:mt-0">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h1 className="text-title">{section?.label ?? 'Operations'}</h1>
              <p className="mt-1 text-small text-ink-2">Every action here is restricted by role and written to the audit log.</p>
            </div>
            {dataUpdatedAt > 0 && <p className="text-caption text-ink-3">Updated {new Date(dataUpdatedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · {me?.user.full_name}</p>}
          </div>
          <div role="tabpanel" aria-labelledby={`ops-tab-${tab}`}>
            {tab === 'overview' && (ovError && !ov ? <Card><ErrorState title="We couldn't load the overview" error={ovErr} onRetry={() => ovRefetch()} retrying={ovFetching} home={false} /></Card> : <Overview ov={ov} onGo={go} />)}
            {tab === 'kyc' && <Kyc />}
            {tab === 'transactions' && <Ledger />}
            {tab === 'recon' && <Recon />}
            {tab === 'alerts' && <Alerts />}
            {tab === 'products' && <Products />}
            {tab === 'settings' && <Settings />}
            {tab === 'audit' && <Audit />}
            {tab === 'messages' && <Messages />}
          </div>
        </div>
      </div>
    </div>
  );
}

function Attention({ tone, icon, title, body, action, onClick }: { tone: 'gold' | 'neg' | 'plain'; icon: ReactNode; title: string; body: string; action: string; onClick: () => void }) {
  const card = { gold: 'border border-gold-300 bg-gold-50', neg: 'border border-neg-500/30 bg-neg-50', plain: 'bg-surface shadow-e1' }[tone];
  const circle = { gold: 'bg-gold-400 text-brand-950', neg: 'bg-neg-500 text-white', plain: 'bg-pos-50 text-pos-700' }[tone];
  return (
    <div className={cx('flex flex-col rounded-lg p-5', card)}>
      <div className="flex items-center gap-3">
        <span className={cx('grid h-10 w-10 shrink-0 place-items-center rounded-full [&_svg]:h-5 [&_svg]:w-5', circle)}>{icon}</span>
        <p className="text-heading">{title}</p>
      </div>
      <p className="mt-3 flex-1 text-small text-ink-2">{body}</p>
      <Button variant="ghost" className="-ml-3 mt-2 self-start" onClick={onClick}>{action} <ArrowRight className="h-4 w-4" aria-hidden /></Button>
    </div>
  );
}

function Overview({ ov, onGo }: { ov: any; onGo: (t: Tab) => void }) {
  if (!ov) return <div role="status" aria-label="Loading" className="space-y-4"><Skeleton className="h-24 w-full rounded-xl" /><div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-32 rounded-lg" />)}</div></div>;
  return (
    <div className="space-y-6">
      <div className={cx('flex flex-col gap-4 rounded-xl p-5 text-white shadow-e2 sm:flex-row sm:items-center', ov.ledgerBalanced ? 'bg-pos-700' : 'bg-neg-700')} role="status">
        <div className="flex min-w-0 flex-1 items-center gap-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white/15">{ov.ledgerBalanced ? <Scale className="h-6 w-6" aria-hidden /> : <XCircle className="h-6 w-6" aria-hidden />}</span>
        <div className="min-w-0 flex-1">
          <p className="text-heading">{ov.ledgerBalanced ? 'Ledger balanced' : 'Ledger imbalance — investigate'}</p>
          <p className="text-small text-white">All entries sum to {kes(ov.ledger_sum)} · {ov.balance_mismatches} wallet balance mismatches</p>
        </div>
        </div>
        <Button variant="secondary" className="w-full sm:w-auto" onClick={() => onGo('transactions')}>View ledger</Button>
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[
          ['Group funds', kes(ov.group_funds), 'wallets + pots'],
          ['Member funds', kes(ov.member_funds), 'savings + wallets'],
          ['Loans out', ov.active_loans, `${ov.overdue_loans} overdue 30+ days`],
          ['Users', ov.users, `${ov.verified} verified · ${ov.groups} groups (${ov.active_groups} active)`],
        ].map(([label, value, sub]) => (
          <Card key={label as string} className="p-5">
            <p className="text-small text-ink-3">{label}</p>
            <p className="mt-1 whitespace-nowrap text-[1.375rem] font-extrabold leading-tight tabular xl:text-[1.5rem]">{value}</p>
            <p className="mt-1 text-caption text-ink-3">{sub}</p>
          </Card>
        ))}
      </div>
      <section>
        <h2 className="mb-3 text-heading">Needs attention</h2>
        <div className="grid gap-3 lg:grid-cols-3">
          <Attention tone={ov.kyc_queue ? 'gold' : 'plain'} icon={<IdCard aria-hidden />} title={ov.kyc_queue ? `${ov.kyc_queue} KYC to review` : 'KYC queue clear'} body="People land here after 3 failed automatic checks." action="Review" onClick={() => onGo('kyc')} />
          <Attention tone={ov.alerts_open ? 'neg' : 'plain'} icon={<Siren aria-hidden />} title={ov.alerts_open ? `${ov.alerts_open} open alert${ov.alerts_open === 1 ? '' : 's'}` : 'No open alerts'} body="Monitoring rules flag unusual activity for review or an STR." action="Investigate" onClick={() => onGo('alerts')} />
          <Attention tone={ov.recon_open ? 'gold' : 'plain'} icon={<GitCompareArrows aria-hidden />} title={ov.recon_open ? `${ov.recon_open} reconciliation item${ov.recon_open === 1 ? '' : 's'}` : 'Reconciliation clear'} body={`${ov.recon_open} unmatched lines · ${ov.pending_requests} payout${ov.pending_requests === 1 ? '' : 's'} awaiting approval`} action="Open" onClick={() => onGo('recon')} />
        </div>
      </section>
      <p className="text-caption text-ink-3">App clock: {dateTime(ov.clock.now)}{ov.clock.offset_seconds ? ` (demo: ${Math.round(ov.clock.offset_seconds / 86400)} days ahead)` : ''}. Metrics for Prometheus at <code>/metrics</code>.</p>
    </div>
  );
}

function Kyc() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading, isError, error: loadError, refetch, isFetching } = useQuery<{ items: any[]; recent: any[] }>({ queryKey: ['ops-kyc'], queryFn: () => get('/api/ops/kyc') });
  const failed = isError && !data;
  const errorCard = <Card><ErrorState title="We couldn't load the KYC queue" error={loadError} onRetry={() => refetch()} retrying={isFetching} home={false} /></Card>;
  const [deciding, setDeciding] = useState<{ user: any; decision: 'approve' | 'reject' } | null>(null);
  const [reason, setReason] = useState('');
  const [ids, setIds] = useState<Record<string, string>>({});
  const { busy, error, run } = useAction();
  const reveal = async (userId: string) => {
    const r = await get(`/api/ops/kyc/${userId}/national-id`);
    setIds({ ...ids, [userId]: r.nationalId });
  };
  const decide = async () => {
    if (await run(() => post(`/api/ops/kyc/${deciding!.user.id}/decision`, { decision: deciding!.decision, reason }))) {
      toast(`${deciding!.user.full_name} ${deciding!.decision === 'approve' ? 'verified' : 'declined'} — the user has been notified.`);
      setDeciding(null);
      setReason('');
      qc.invalidateQueries();
    }
  };
  if (failed) return errorCard;
  if (isLoading) return <Card><SkeletonList rows={4} /></Card>;
  return (
    <div className="space-y-3">
      {!data?.items.length && <Card><EmptyState title="No KYC to review">Users land here after 3 failed automatic checks.</EmptyState></Card>}
      {data?.items.map((u) => (
        <Card key={u.id} className="p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold">{u.full_name}</p>
              <p className="text-sm text-ink-2">{u.phone} · born {date(u.date_of_birth)} · ID {ids[u.id] ?? `••••${u.national_id_last4}`}</p>
              {!ids[u.id] && <button className="text-caption font-semibold text-brand-600" onClick={() => reveal(u.id)}>Show full ID (logged)</button>}
            </div>
            {u.decide_by && <Badge tone="warn">Decide by {date(u.decide_by)}</Badge>}
          </div>
          <ul className="mt-2 space-y-1 text-caption text-ink-2">
            {u.checks.map((c: any) => <li key={c.attempt}>Attempt {c.attempt}: {c.status}{c.failure_reason && ` — ${c.failure_reason}`} ({dateTime(c.decided_at ?? c.created_at)})</li>)}
          </ul>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button variant="danger-ghost" onClick={() => setDeciding({ user: u, decision: 'reject' })}>Reject</Button>
            <Button variant="primary" onClick={() => setDeciding({ user: u, decision: 'approve' })}>Approve</Button>
          </div>
        </Card>
      ))}
      {!!data?.recent.length && (
        <Card className="p-4">
          <p className="mb-2 font-semibold">Recent decisions</p>
          <ul className="space-y-1.5 text-sm">{data.recent.map((r, i) => <li key={i}><Badge tone={r.decision === 'approve' ? 'good' : 'bad'}>{r.decision}</Badge> {r.full_name} by {r.reviewer} — “{r.reason}” <span className="text-caption text-ink-2">{dateTime(r.created_at)}</span></li>)}</ul>
        </Card>
      )}
      <Sheet open={!!deciding} onClose={() => setDeciding(null)} title={`${deciding?.decision === 'approve' ? 'Approve' : 'Reject'} ${deciding?.user.full_name ?? ''}`}>
        <Field label="Reason (recorded in the audit log)" error={error}>{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />}</Field>
        <Button className="mt-4" block variant={deciding?.decision === 'approve' ? 'primary' : 'danger'} loading={busy} disabled={reason.trim().length < 5} onClick={decide}>Confirm</Button>
      </Sheet>
    </div>
  );
}

function Ledger() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: me } = useMe();
  const [search, setSearch] = useState('');
  const { data, isLoading, isError, error: loadError, refetch, isFetching } = useQuery<{ items: any[] }>({ queryKey: ['ops-tx', search], queryFn: () => get(`/api/ops/transactions?search=${encodeURIComponent(search)}`) });
  const failed = isError && !data;
  const errorCard = <Card><ErrorState title="We couldn't load the ledger" error={loadError} onRetry={() => refetch()} retrying={isFetching} home={false} /></Card>;
  const [rev, setRev] = useState<any>(null);
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const isAdmin = me?.user.roles.includes('admin');
  const reverse = async () => {
    if (await run(() => post(`/api/ops/transactions/${rev.id}/reverse`, { reason }))) {
      toast('Reversed. The reversal is linked to the original and visible to group members.');
      setRev(null);
      setReason('');
      qc.invalidateQueries();
    }
  };
  return (
    <div className="space-y-3">
      <Input placeholder="Search description, M-Pesa ref or group" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search ledger" />
      {failed ? errorCard : isLoading ? <Card><SkeletonList rows={4} /></Card> : (
        <Card className="divide-y divide-line">
          {data?.items.map((t) => (
            <div key={t.id} className="flex items-center gap-3 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className={cx('font-medium', t.reversed_by && 'line-through')}>{t.description}</p>
                <p className="text-caption text-ink-2">{KIND_LABEL[t.kind] ?? t.kind} · {t.group_name ?? 'personal'} · {t.external_ref ?? '—'} · {dateTime(t.created_at)}</p>
              </div>
              <p className="font-semibold tabular">{kes(t.amount)}</p>
              {isAdmin && !t.reversed_by && ['contribution', 'savings_deposit', 'member_transfer', 'loan_repayment'].includes(t.kind) && <Button size="sm" variant="ghost" onClick={() => setRev(t)}>Reverse</Button>}
              {t.reversed_by && <Badge>Reversed</Badge>}
            </div>
          ))}
        </Card>
      )}
      <Sheet open={!!rev} onClose={() => setRev(null)} title="Reverse transaction">
        <p className="text-sm">{rev?.description} · {kes(rev?.amount)}</p>
        <p className="mt-1 text-caption text-ink-2">A reversal posts equal and opposite entries linked to this one. Nothing is deleted.</p>
        <div className="mt-4"><Field label="Reason" error={error}>{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />}</Field></div>
        <Button className="mt-4" block variant="danger" loading={busy} disabled={reason.trim().length < 5} onClick={reverse}>Reverse</Button>
      </Sheet>
    </div>
  );
}

function Recon() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading, isError, error: loadError, refetch, isFetching } = useQuery<any>({ queryKey: ['ops-recon'], queryFn: () => get('/api/ops/recon') });
  const failed = isError && !data;
  const errorCard = <Card><ErrorState title="We couldn't load reconciliation" error={loadError} onRetry={() => refetch()} retrying={isFetching} home={false} /></Card>;
  const [busy, setBusy] = useState(false);
  const [resolving, setResolving] = useState<any>(null);
  const [text, setText] = useState('');
  const runNow = async () => {
    setBusy(true);
    try {
      const r = await post('/api/ops/recon/run');
      toast(`${r.matched} matched · ${r.newExceptions} new exception(s)`, r.newExceptions ? 'bad' : 'good');
      qc.invalidateQueries();
    } finally {
      setBusy(false);
    }
  };
  const [importing, setImporting] = useState(false);
  // SCRUM-51: CSV exported from the M-Pesa org portal (Organisation statement).
  const importStatement = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    try {
      const r = await post('/api/ops/statements/mpesa', { csv: await file.text(), fileName: file.name });
      toast(`${r.inserted} new line(s) · ${r.duplicates} already imported · ${r.unmatched} not in ledger`, r.unmatched ? 'bad' : 'good');
      await post('/api/ops/recon/run');
      qc.invalidateQueries();
    } catch (e) {
      toast((e as Error).message || 'Could not import the statement', 'bad');
    } finally {
      setImporting(false);
    }
  };
  const resolve = async () => {
    await post(`/api/ops/recon/exceptions/${resolving.id}/resolve`, { resolution: text });
    toast('Marked resolved');
    setResolving(null);
    setText('');
    qc.invalidateQueries();
  };
  if (failed) return errorCard;
  if (isLoading) return <Card><SkeletonList rows={4} /></Card>;
  const last = data.runs[0];
  const label: Record<string, string> = { missing_in_ledger: 'On partner statement, not in ledger', missing_at_partner: 'In ledger, not on partner statement', amount_mismatch: 'Amounts differ' };
  return (
    <div className="space-y-3">
      <Card className="flex flex-wrap items-center gap-4 p-4">
        <Stat label="Last run" value={last ? dateTime(last.created_at) : 'Never'} />
        <Stat label="Matched" value={last?.matched ?? 0} />
        <Stat label="Open exceptions" value={data.exceptions.filter((e: any) => e.status === 'open').length} tone={data.exceptions.some((e: any) => e.status === 'open') ? 'bad' : 'good'} />
        <label className={cx('ml-auto inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm font-medium focus-within:ring-2', importing && 'opacity-60')}>
          <input type="file" accept=".csv,text/csv" className="sr-only" disabled={importing} onChange={(e) => { void importStatement(e.target.files?.[0]); e.target.value = ''; }} />
          {importing ? 'Importing…' : 'Import M-Pesa statement'}
        </label>
        <Button variant="secondary" loading={busy} onClick={runNow}><RefreshCw className="h-4 w-4" aria-hidden /> Run now</Button>
      </Card>
      <p className="text-caption text-ink-2">Runs automatically every few minutes, comparing M-Pesa and bank statements with the ledger. New mismatches notify the operations team immediately.</p>
      {data.exceptions.length ? (
        <Card className="divide-y divide-line">
          {data.exceptions.map((e: any) => (
            <div key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{e.receipt} — {label[e.kind]}</p>
                <p className="text-caption text-ink-2">Ledger {e.ledger_amount === null ? '—' : kes(e.ledger_amount)} · Partner {e.partner_amount === null ? '—' : kes(e.partner_amount)} · {dateTime(e.created_at)}</p>
                {e.resolution && <p className="text-caption text-ink-2">Resolved by {e.resolved_by_name}: {e.resolution}</p>}
              </div>
              {e.status === 'open' ? <Button size="sm" variant="secondary" onClick={() => setResolving(e)}>Resolve</Button> : <Badge tone="good">Resolved</Badge>}
            </div>
          ))}
        </Card>
      ) : <Card><EmptyState title="Nothing to reconcile">Ledger and partner statements agree.</EmptyState></Card>}
      <Sheet open={!!resolving} onClose={() => setResolving(null)} title={`Resolve ${resolving?.receipt ?? ''}`}>
        <Field label="What was done">{(id) => <Input id={id} value={text} onChange={(e) => setText(e.target.value)} placeholder="Confirmed with Safaricom; credited manually" autoFocus />}</Field>
        <Button className="mt-4" block disabled={text.trim().length < 5} onClick={resolve}>Mark resolved</Button>
      </Sheet>
    </div>
  );
}

function Alerts() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading, isError, error: loadError, refetch, isFetching } = useQuery<{ items: any[] }>({ queryKey: ['ops-alerts'], queryFn: () => get('/api/ops/alerts') });
  const failed = isError && !data;
  const errorCard = <Card><ErrorState title="We couldn't load alerts" error={loadError} onRetry={() => refetch()} retrying={isFetching} home={false} /></Card>;
  const [acting, setActing] = useState<{ alert: any; kind: 'str' | 'dismiss' } | null>(null);
  const [text, setText] = useState('');
  const { busy, error, run } = useAction();
  const submit = async () => {
    const r = await run(() => post(`/api/ops/alerts/${acting!.alert.id}/${acting!.kind}`, acting!.kind === 'str' ? { narrative: text } : { reason: text }));
    if (r) {
      toast(acting!.kind === 'str' ? `STR filed: ${r.reference}` : 'Alert dismissed');
      setActing(null);
      setText('');
      qc.invalidateQueries();
    }
  };
  const ruleLabel: Record<string, string> = { LARGE_TRANSACTION: 'Large transaction', NEW_ACCOUNT_LARGE: 'Large amount, new account', RAPID_CONTRIBUTIONS: 'Many contributions in an hour' };
  if (failed) return errorCard;
  if (isLoading) return <Card><SkeletonList rows={4} /></Card>;
  return (
    <div className="space-y-3">
      {!data?.items.length && <Card><EmptyState title="No open alerts">Rules flag unusual activity here for review.</EmptyState></Card>}
      {data?.items.map((a) => (
        <Card key={a.id} className="p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-semibold">{ruleLabel[a.rule] ?? a.rule}</p>
              <p className="text-sm text-ink-2">{a.details}</p>
              <p className="mt-1 text-caption text-ink-2">{a.full_name ?? '—'}{a.group_name && ` · ${a.group_name}`} · {a.txn_description} · {dateTime(a.created_at)}</p>
            </div>
            <Badge tone={a.status === 'open' ? 'warn' : a.status === 'reported' ? 'bad' : 'neutral'}>{a.status === 'reported' ? `STR ${a.str_reference}` : a.status}</Badge>
          </div>
          {a.status === 'open' && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={() => setActing({ alert: a, kind: 'dismiss' })}>Dismiss</Button>
              <Button variant="danger-ghost" onClick={() => setActing({ alert: a, kind: 'str' })}>File STR</Button>
            </div>
          )}
        </Card>
      ))}
      <Sheet open={!!acting} onClose={() => setActing(null)} title={acting?.kind === 'str' ? 'File a suspicious transaction report' : 'Dismiss alert'}>
        <Field label={acting?.kind === 'str' ? 'Narrative for the Financial Reporting Centre' : 'Why is this not suspicious?'} error={error}>
          {(id) => <textarea id={id} rows={4} className="w-full rounded-md border border-line bg-surface p-3 text-base focus:border-brand-600 focus:outline-none" value={text} onChange={(e) => setText(e.target.value)} />}
        </Field>
        <Button className="mt-4" block variant={acting?.kind === 'str' ? 'danger' : 'primary'} loading={busy} onClick={submit}>{acting?.kind === 'str' ? 'File report' : 'Dismiss'}</Button>
      </Sheet>
    </div>
  );
}

function Products() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: me } = useMe();
  const { data, isLoading, isError, error: loadError, refetch, isFetching } = useQuery<{ products: any[] }>({ queryKey: ['ops-products'], queryFn: () => get('/api/admin/products') });
  const failed = isError && !data;
  const errorCard = <Card><ErrorState title="We couldn't load products" error={loadError} onRetry={() => refetch()} retrying={isFetching} home={false} /></Card>;
  const [rateFor, setRateFor] = useState<any>(null);
  const [newProduct, setNewProduct] = useState(false);
  const [f, setF] = useState({ rate: '', from: '' });
  const [p, setP] = useState({ name: '', description: '', minBalance: '0', lockDays: '0', rate: '' });
  const { busy, error, run } = useAction();
  const isAdmin = me?.user.roles.includes('admin');
  const saveRate = async () => {
    if (await run(() => post(`/api/admin/products/${rateFor.id}/rates`, { annualRatePct: Number(f.rate), effectiveFrom: f.from }))) {
      toast(`Rate change scheduled from ${date(f.from)}`);
      setRateFor(null);
      qc.invalidateQueries();
    }
  };
  const create = async () => {
    if (await run(() => post('/api/admin/products', { name: p.name, description: p.description, minBalance: Number(p.minBalance), lockDays: Number(p.lockDays), annualRatePct: p.rate ? Number(p.rate) : undefined }))) {
      toast('Product created');
      setNewProduct(false);
      qc.invalidateQueries();
    }
  };
  if (failed) return errorCard;
  if (isLoading) return <Card><SkeletonList rows={4} /></Card>;
  return (
    <div className="space-y-3">
      {isAdmin && <div className="flex justify-end"><Button size="sm" onClick={() => setNewProduct(true)}>New product</Button></div>}
      {data?.products.map((pr) => (
        <Card key={pr.id} className="p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-semibold">{pr.name} {!pr.active && <Badge>Inactive</Badge>}</p>
              <p className="text-sm text-ink-2">{pr.description}</p>
            </div>
            <p className="text-xl font-bold">{pct(pr.current_rate_bps)}</p>
          </div>
          <div className="mt-2 flex flex-wrap gap-4 text-sm text-ink-2">
            <span>Min balance {kes(pr.min_balance)}</span><span>Lock {pr.lock_days} days</span><span>{pr.accounts} accounts</span>
          </div>
          <p className="mt-3 text-caption font-semibold uppercase tracking-wide text-ink-2">Rate history</p>
          <ul className="mt-1 space-y-0.5 text-sm">
            {pr.rates.map((r: any, i: number) => <li key={i}>{pct(r.annual_rate_bps)} from {date(r.effective_from)} <span className="text-caption text-ink-2">— set by {r.created_by ?? 'system'} {dateTime(r.created_at)}</span></li>)}
          </ul>
          {isAdmin && <Button className="mt-3" size="sm" variant="secondary" onClick={() => { setRateFor(pr); setF({ rate: String(pr.current_rate_bps / 100), from: '' }); }}>Schedule a rate change</Button>}
        </Card>
      ))}
      <Sheet open={!!rateFor} onClose={() => setRateFor(null)} title={`Change rate: ${rateFor?.name ?? ''}`}>
        <div className="space-y-4">
          <Field label="New rate (% a year)">{(id) => <Input id={id} inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />}</Field>
          <Field label="Effective from" hint="Applies from this date only; earlier interest is unchanged. Cannot be backdated.">{(id) => <Input id={id} type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />}</Field>
          {error && <Alert>{error}</Alert>}
          <Button block loading={busy} onClick={saveRate} disabled={!f.rate || !f.from}>Schedule change</Button>
        </div>
      </Sheet>
      <Sheet open={newProduct} onClose={() => setNewProduct(false)} title="New savings product">
        <div className="space-y-4">
          <Field label="Name">{(id) => <Input id={id} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />}</Field>
          <Field label="Description">{(id) => <Input id={id} value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} />}</Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Min balance">{(id) => <Input id={id} inputMode="decimal" value={p.minBalance} onChange={(e) => setP({ ...p, minBalance: e.target.value })} />}</Field>
            <Field label="Lock days">{(id) => <Input id={id} inputMode="numeric" value={p.lockDays} onChange={(e) => setP({ ...p, lockDays: e.target.value })} />}</Field>
            <Field label="Rate %" hint="Default 7%">{(id) => <Input id={id} inputMode="decimal" value={p.rate} onChange={(e) => setP({ ...p, rate: e.target.value })} placeholder="7" />}</Field>
          </div>
          {error && <Alert>{error}</Alert>}
          <Button block loading={busy} onClick={create} disabled={!p.name}>Create</Button>
        </div>
      </Sheet>
    </div>
  );
}

function Settings() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: me } = useMe();
  const { data, isLoading, isError, error: loadError, refetch, isFetching } = useQuery<{ items: { key: string; value: any; updated_at: string }[] }>({ queryKey: ['ops-settings'], queryFn: () => get('/api/admin/settings') });
  const failed = isError && !data;
  const errorCard = <Card><ErrorState title="We couldn't load settings" error={loadError} onRetry={() => refetch()} retrying={isFetching} home={false} /></Card>;
  const isAdmin = me?.user.roles.includes('admin');
  if (failed) return errorCard;
  if (isLoading || !data) return <Card><SkeletonList rows={4} /></Card>;
  const v = Object.fromEntries(data.items.map((i) => [i.key, i.value]));
  const save = async (key: string, value: unknown) => {
    try {
      await put(`/api/admin/settings/${key}`, { value });
      toast('Saved');
      qc.invalidateQueries();
    } catch (e: any) {
      toast(e.message, 'bad');
    }
  };
  return (
    <div className="space-y-3">
      <Card className="p-4">
        <p className="font-semibold">Interest crediting</p>
        <p className="text-sm text-ink-2">Interest accrues daily either way. It is only credited to real balances once finance has signed off how the interest pool is funded (BL-094).</p>
        <div className="mt-3 flex items-center gap-3">
          <Badge tone={v.interest_crediting_enabled ? 'good' : 'warn'}>{v.interest_crediting_enabled ? 'On' : 'Off — awaiting finance sign-off'}</Badge>
          {isAdmin && <Button size="sm" variant="secondary" onClick={() => save('interest_crediting_enabled', !v.interest_crediting_enabled)}>Turn {v.interest_crediting_enabled ? 'off' : 'on'}</Button>}
        </div>
      </Card>
      <Card className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
        <Stat label="Default savings rate" value={pct(Number(v.default_savings_rate_bps))} />
        <Stat label="Withholding tax" value={pct(Number(v.wht_rate_bps))} sub="confirm with tax adviser" />
        <Stat label="Approval window" value={`${v.approval_ttl_hours} h`} />
        <Stat label="Vote window" value={`${v.vote_ttl_hours} h`} />
      </Card>
      <Card className="p-4">
        <p className="font-semibold">Platform loan caps</p>
        <div className="mt-2 grid grid-cols-3 gap-4">
          <Stat label="Max interest" value={`${pct(v.loan_caps.max_annual_rate_bps)} p.a.`} />
          <Stat label="Max term" value={`${v.loan_caps.max_term_months} months`} />
          <Stat label="Max penalty" value={`${pct(v.loan_caps.max_penalty_monthly_bps)}/mo`} />
        </div>
      </Card>
    </div>
  );
}

function Audit() {
  const [entity, setEntity] = useState('');
  const { data, isLoading, isError, error: loadError, refetch, isFetching } = useQuery<{ items: any[] }>({ queryKey: ['ops-audit', entity], queryFn: () => get(`/api/ops/audit${entity ? `?entity=${entity}` : ''}`) });
  const failed = isError && !data;
  const errorCard = <Card><ErrorState title="We couldn't load the audit log" error={loadError} onRetry={() => refetch()} retrying={isFetching} home={false} /></Card>;
  const entities = ['', 'ledger_transactions', 'outflow_requests', 'approvals', 'group_members', 'official_seats', 'groups', 'loans', 'kyc_reviews', 'savings_product_rates', 'platform_settings', 'users'];
  return (
    <div className="space-y-3">
      <select aria-label="Filter by entity" className="h-11 rounded-md border-[1.5px] border-line bg-surface px-3 text-small" value={entity} onChange={(e) => setEntity(e.target.value)}>
        {entities.map((e) => <option key={e} value={e}>{e || 'All entities'}</option>)}
      </select>
      <p className="text-caption text-ink-2">Append-only: the database rejects any update or delete on this log.</p>
      {failed ? errorCard : isLoading ? <Card><SkeletonList rows={4} /></Card> : (
        <Card className="divide-y divide-line">
          {data?.items.map((a) => (
            <details key={a.id} className="px-4 py-2.5 text-sm">
              <summary className="cursor-pointer list-none">
                <span className="font-medium">{a.action}</span> <span className="text-ink-2">{a.entity_type}</span>
                <span className="float-right text-caption text-ink-2">{a.actor ?? 'system'} · {dateTime(a.occurred_at)}</span>
              </summary>
              <pre className="mt-2 max-h-60 overflow-auto rounded-sm bg-sunken p-2 text-caption">{JSON.stringify(a.details, null, 2)}</pre>
            </details>
          ))}
        </Card>
      )}
    </div>
  );
}

function Messages() {
  const { data, isLoading, isError, error: loadError, refetch, isFetching } = useQuery<{ items: any[] }>({ queryKey: ['ops-messages'], queryFn: () => get('/api/ops/messages'), refetchInterval: 5000 });
  const failed = isError && !data;
  const errorCard = <Card><ErrorState title="We couldn't load messages" error={loadError} onRetry={() => refetch()} retrying={isFetching} home={false} /></Card>;
  if (failed) return errorCard;
  if (isLoading) return <Card><SkeletonList rows={4} /></Card>;
  return (
    <div className="space-y-2">
      <p className="text-caption text-ink-2">Outgoing SMS and email (simulated until the SMS provider contract is signed). Codes are masked here.</p>
      <Card className="divide-y divide-line">
        {data?.items.map((m, i) => (
          <div key={i} className="px-4 py-2.5 text-sm">
            <p className="text-caption text-ink-2"><Badge>{m.channel}</Badge> {m.recipient} · {dateTime(m.created_at)}</p>
            <p className="mt-1">{m.body}</p>
          </div>
        ))}
      </Card>
    </div>
  );
}
