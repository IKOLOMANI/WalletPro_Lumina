import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, FlaskConical, MessageSquare, Play, UserRound } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { date, dateTime } from '@/lib/format';
import { useMe, useToast } from '@/lib/hooks';
import { Avatar, Badge, Button, Sheet, Tabs } from './ui';

type Persona = { id: string; full_name: string; phone: string; roles: string[]; kyc_status: string; seats: string | null };

export function PersonaList({ onDone }: { onDone?: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const { data: me } = useMe();
  const [busy, setBusy] = useState<string | null>(null);
  const { data } = useQuery<{ items: Persona[] }>({ queryKey: ['personas'], queryFn: () => get('/api/demo/personas') });
  const signInAs = async (p: Persona) => {
    setBusy(p.id);
    try {
      await post('/api/demo/login', { userId: p.id });
      await qc.resetQueries();
      toast(`Signed in as ${p.full_name}`, 'brand');
      onDone?.();
      nav(p.roles.length ? '/ops' : '/');
    } finally {
      setBusy(null);
    }
  };
  return (
    <ul className="divide-y divide-line">
      {data?.items.map((p) => (
        <li key={p.id}>
          <button onClick={() => signInAs(p)} disabled={!!busy} className="flex w-full items-center gap-3 py-3 text-left hover:bg-sunken/50 disabled:opacity-60">
            <Avatar name={p.full_name} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 font-semibold">
                {p.full_name}
                {me?.user.id === p.id && <Badge tone="brand">You</Badge>}
              </span>
              <span className="block truncate text-caption text-ink-2">
                {p.seats ? p.seats.replace(/\(([a-z]+)\)/g, (_, s) => `(${s[0].toUpperCase()}${s.slice(1)})`) : p.roles.length ? p.roles.join(', ') : 'Member'}
                {p.kyc_status !== 'verified' && ' · KYC in review'}
              </span>
            </span>
            {busy === p.id && <span className="text-caption text-ink-2">Signing in…</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function SmsInbox({ phone }: { phone: string }) {
  const { data } = useQuery<{ items: { body: string; created_at: string }[] }>({
    queryKey: ['sms', phone],
    queryFn: () => get(`/api/demo/sms?phone=${encodeURIComponent(phone)}`),
    refetchInterval: 2000,
    enabled: !!phone,
  });
  if (!data?.items.length) return <p className="py-4 text-center text-sm text-ink-2">No messages to {phone} yet.</p>;
  return (
    <ul className="space-y-2">
      {data.items.map((m, i) => (
        <li key={i} className="rounded-lg rounded-tl-sm bg-sunken px-3.5 py-2.5 text-sm">
          <p>{m.body}</p>
          <p className="mt-1 text-caption text-ink-2">{dateTime(m.created_at)}</p>
        </li>
      ))}
    </ul>
  );
}

/** Admin only: back to freshly seeded demo data and the real-time clock. Two taps, signs everyone out. */
function ResetDemo() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const { data: me } = useMe();
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!me?.user.roles.includes('admin')) return null;
  const reset = async () => {
    if (!armed) return setArmed(true);
    setBusy(true);
    try {
      await post('/api/demo/reset');
      qc.clear();
      toast('Demo data reset. Sign in again (passcode 1357).', 'brand');
      nav('/signin');
    } catch (e: any) {
      toast(e.message, 'bad');
    } finally {
      setBusy(false);
      setArmed(false);
    }
  };
  return (
    <div className="space-y-2 border-t border-line pt-4">
      <p className="text-sm text-ink-2">Reset puts every group, balance, vote and the clock back to the starting demo data. Use it before a demo, not during one.</p>
      <Button variant="danger" block loading={busy} onClick={reset}>{armed ? 'Tap again to wipe and re-seed' : 'Reset demo data'}</Button>
    </div>
  );
}

function ClockTools() {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const { data: clock } = useQuery<{ now: string; offset_seconds: number }>({ queryKey: ['clock'], queryFn: () => get('/api/demo/clock') });
  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await fn();
      await qc.invalidateQueries();
      toast(label, 'brand');
    } catch (e: any) {
      toast(e.message, 'bad');
    } finally {
      setBusy(null);
    }
  };
  const jump = (days: number, hours = 0) => act(`Moved forward ${days ? `${days} day${days === 1 ? '' : 's'}` : `${hours} hours`}`, () => post('/api/demo/clock/advance', { days, hours }));
  return (
    <div className="space-y-4">
      <div className="rounded-md bg-sunken p-3.5">
        <p className="text-caption font-medium uppercase tracking-wide text-ink-2">App date</p>
        <p className="text-lg font-semibold">{clock ? date(clock.now) : '…'}</p>
        {!!clock?.offset_seconds && <p className="text-caption text-ink-2">{Math.round(clock.offset_seconds / 86400)} days ahead of real time</p>}
      </div>
      <p className="text-sm text-ink-2">Fast-forward to show approval expiry (72 h), interest accrual and overdue loans. Time can only move forward.</p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" loading={busy?.includes('1 day')} onClick={() => jump(1)}>+1 day</Button>
        <Button variant="secondary" loading={busy?.includes('73 hours')} onClick={() => jump(0, 73)}>+73 hours</Button>
        <Button variant="secondary" loading={busy?.includes('31 days')} onClick={() => jump(31)}>+31 days</Button>
        <Button variant="secondary" loading={busy?.includes('65 days')} onClick={() => jump(65)}>+65 days</Button>
      </div>
      <div className="grid grid-cols-1 gap-2 border-t border-line pt-4">
        <Button variant="secondary" loading={busy === 'Scheduled jobs ran'} onClick={() => act('Scheduled jobs ran', () => post('/api/demo/jobs/run'))}>
          <Play className="h-4 w-4" aria-hidden /> Run scheduled jobs now
        </Button>
        <Button variant="secondary" loading={busy === 'Unmatched partner line added'} onClick={() => act('Unmatched partner line added', async () => { await post('/api/demo/recon/inject'); await post('/api/ops/recon/run').catch(() => post('/api/demo/jobs/run')); })}>
          Add an unmatched M-Pesa statement line
        </Button>
      </div>
      <ResetDemo />
    </div>
  );
}

/**
 * Demo tools (DEMO_MODE only). Never floats over content: a 40 px pill in the mobile header, an
 * item at the bottom of the desktop sidebar (system.md §4 Navigation).
 */
/** `compact`: a 48 px icon button, for headers that are already full (group top bar). */
export default function DemoPanel({ trigger, compact, open: controlled, onClose }: { trigger: 'header' | 'sidebar' | 'card' | 'none'; compact?: boolean; open?: boolean; onClose?: () => void }) {
  const [own, setOwn] = useState(false);
  // trigger="none": the sheet is opened from elsewhere (the group ⋮ menu) and controlled by props.
  const open = trigger === 'none' ? !!controlled : own;
  const setOpen = (v: boolean) => (trigger === 'none' ? !v && onClose?.() : setOwn(v));
  const [tab, setTab] = useState<'people' | 'sms' | 'clock'>('people');
  const { data: me } = useMe();
  return (
    <>
      {trigger === 'none' ? null : trigger === 'card' ? (
        <section className="rounded-lg border-2 border-dashed border-brand-200 bg-brand-50 p-4">
          <p className="flex items-center gap-2 font-bold text-brand-700"><FlaskConical className="h-5 w-5" aria-hidden /> Demo tools</p>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {([['people', 'Switch person'], ['sms', 'SMS inbox'], ['clock', 'Clock']] as const).map(([t, label]) => (
              <button key={t} type="button" onClick={() => { setTab(t); setOpen(true); }} className="min-h-12 rounded-md bg-surface px-2 text-small font-semibold text-ink shadow-e1 hover:bg-sunken">{label}</button>
            ))}
          </div>
        </section>
      ) : trigger === 'header' && compact ? (
        <button onClick={() => setOpen(true)} className="grid h-12 w-12 place-items-center rounded-full text-brand-700 hover:bg-brand-50" aria-label="Open demo tools">
          <FlaskConical className="h-6 w-6" strokeWidth={1.75} aria-hidden />
        </button>
      ) : trigger === 'header' ? (
        <button onClick={() => setOpen(true)} className="flex h-10 items-center gap-1.5 rounded-full bg-brand-50 px-3.5 text-small font-bold text-brand-700 hover:bg-brand-100" aria-label="Open demo tools">
          <FlaskConical className="h-4 w-4" aria-hidden /> Demo
        </button>
      ) : (
        <button onClick={() => setOpen(true)} className="flex h-12 w-full items-center gap-3 rounded-md px-3 text-body font-semibold text-gold-300 hover:bg-white/5" aria-label="Open demo tools">
          <FlaskConical className="h-5 w-5" strokeWidth={1.75} aria-hidden /> Demo tools
        </button>
      )}
      <Sheet open={open} onClose={() => setOpen(false)} title="Demo tools">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { value: 'people', label: 'Switch person' },
            { value: 'sms', label: 'SMS inbox' },
            { value: 'clock', label: 'Clock & jobs' },
          ]}
        />
        <div className="mt-4">
          {tab === 'people' && (
            <>
              <p className="mb-1 flex items-center gap-2 text-sm text-ink-2"><UserRound className="h-4 w-4" aria-hidden /> Every persona's passcode is 1357.</p>
              <PersonaList onDone={() => setOpen(false)} />
            </>
          )}
          {tab === 'sms' && (
            <>
              <p className="mb-3 flex items-center gap-2 text-sm text-ink-2"><MessageSquare className="h-4 w-4" aria-hidden /> Simulated SMS to {me?.user.phone}</p>
              <SmsInbox phone={me?.user.phone ?? ''} />
            </>
          )}
          {tab === 'clock' && (
            <>
              <p className="mb-3 flex items-center gap-2 text-sm text-ink-2"><CalendarClock className="h-4 w-4" aria-hidden /> Demo clock</p>
              <ClockTools />
            </>
          )}
        </div>
      </Sheet>
    </>
  );
}
