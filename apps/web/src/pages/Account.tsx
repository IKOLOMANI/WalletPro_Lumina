import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, ChevronRight, Download, FileText, IdCard, LifeBuoy, LogOut, ShieldCheck, UserCog } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { date, dayLabel, maskPhonesIn, phone, time } from '@/lib/format';
import { useClock, useHealth, useMe, useToast } from '@/lib/hooks';
import DemoPanel from '@/components/DemoPanel';
import { Avatar, Badge, Button, ButtonAnchor, Card, EmptyState, ErrorState, ListIcon, ListItem, Sheet, SkeletonList, cx } from '@/components/ui';

type Note = { id: string; kind: string; title: string; body: string; created_at: string; read_at: string | null; link: string | null };

export function NotificationsPage() {
  const qc = useQueryClient();
  const { now } = useClock();
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<{ items: Note[] }>({ queryKey: ['notifications'], queryFn: () => get('/api/me/notifications') });
  useEffect(() => {
    if (data?.items.some((n) => !n.read_at)) {
      const t = setTimeout(() => post('/api/me/notifications/read').then(() => qc.invalidateQueries({ queryKey: ['me'] })), 1500);
      return () => clearTimeout(t);
    }
  }, [data, qc]);
  const days: [string, Note[]][] = [];
  for (const n of data?.items ?? []) {
    const d = dayLabel(n.created_at, now);
    const last = days[days.length - 1];
    if (last && last[0] === d) last[1].push(n);
    else days.push([d, [n]]);
  }
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-title">Notifications</h1>
      <p className="mt-1 text-small text-ink-2">Also sent to you by SMS.</p>
      <div className="mt-5">
        {isPending ? <Card><SkeletonList rows={4} /></Card> : isError ? (
          <Card><ErrorState title="We couldn't load your notifications" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>
        ) : data.items.length ? (
          <Card className="pb-1">
            {days.map(([d, list]) => (
              <div key={d}>
                <p className="px-4 pt-4 text-caption text-ink-3">{d}</p>
                <ul className="divide-y divide-line">
                  {list.map((n) => (
                    <li key={n.id} className={cx(!n.read_at && 'bg-brand-50/60')}>
                      <ListItem
                        to={n.link ?? '/notifications'}
                        leading={<span className="relative"><ListIcon tone={n.read_at ? 'neutral' : 'group'}><Bell aria-hidden /></ListIcon>{!n.read_at && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-gold-400 ring-2 ring-surface" aria-label="Unread" role="img" />}</span>}
                        title={n.title}
                        meta={<span className="flex min-w-0 gap-1"><span className="truncate">{maskPhonesIn(n.body)}</span><span className="shrink-0">· {time(n.created_at)}</span></span>}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </Card>
        ) : (
          <Card><EmptyState icon={<Bell />} title="No notifications yet">Contributions, approvals and votes in your groups appear here.</EmptyState></Card>
        )}
      </div>
    </div>
  );
}

const CONSENT_LABEL: Record<string, string> = { terms: 'Terms of Service', privacy: 'Privacy Notice', kyc_processing: 'Identity checks', marketing: 'Product news', credit_check: 'Credit checks' };

/** Consents and data rights (BL-072). The list reserves its height while loading. */
function PrivacySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const consents = useQuery<{ items: { purpose: string; granted: boolean; recorded_at: string }[] }>({ queryKey: ['consents'], queryFn: () => get('/api/me/consents'), enabled: open });
  const toggle = async (purpose: string, granted: boolean) => {
    await post('/api/me/consents', { purpose, granted });
    toast(granted ? 'Consent given' : 'Consent withdrawn', 'brand');
    consents.refetch();
  };
  const erasure = async () => {
    await post('/api/me/erasure-request');
    toast('Request received. Our team will respond within 30 days.', 'brand');
  };
  return (
    <Sheet open={open} onClose={onClose} title="Consents and privacy">
      <Card className="-mx-1 shadow-none">
        <ul className="divide-y divide-line rounded-md bg-sunken">
          {consents.isPending && <li><SkeletonList rows={5} /></li>}
          {consents.isError && <li><ErrorState title="We couldn't load your consents" error={consents.error} onRetry={() => consents.refetch()} home={false} /></li>}
          {consents.data?.items.map((c) => (
            <li key={c.purpose} className="flex min-h-14 items-center gap-3 px-4 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-small font-semibold">{CONSENT_LABEL[c.purpose] ?? c.purpose}</p>
                <p className="text-caption text-ink-3">{c.granted ? 'Given' : 'Not given'} {date(c.recorded_at)}</p>
              </div>
              {['marketing', 'credit_check'].includes(c.purpose) ? (
                <Button size="sm" variant="secondary" onClick={() => toggle(c.purpose, !c.granted)}>{c.granted ? 'Withdraw' : 'Give'}</Button>
              ) : <Badge tone="good">Required</Badge>}
            </li>
          ))}
        </ul>
      </Card>
      <div className="mt-5 grid gap-2">
        <ButtonAnchor href="/api/me/data-export" download variant="secondary" block><Download className="h-5 w-5" aria-hidden /> Download my data</ButtonAnchor>
        <Button variant="ghost" block onClick={erasure}>Ask us to erase my data</Button>
      </div>
      <p className="mt-2 text-caption text-ink-3">Financial records are kept for the period the law requires. Other personal details are erased where the law allows.</p>
    </Sheet>
  );
}

export function ProfilePage() {
  const { data: me } = useMe();
  const { data: health } = useHealth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [privacy, setPrivacy] = useState(false);
  const signOut = async () => {
    await post('/api/auth/logout');
    qc.setQueryData(['me'], null);
    await qc.resetQueries();
    nav('/welcome');
  };
  if (!me) return <Card className="mx-auto max-w-xl"><SkeletonList rows={4} /></Card>;
  const u = me.user;
  const verified = u.kyc_status === 'verified';
  return (
    <div className="mx-auto max-w-xl">
      <div className="flex flex-col items-center pt-4 text-center">
        <Avatar name={u.full_name} size={80} />
        <h1 className="mt-3 text-title">{u.full_name}</h1>
        <p className="mt-1 flex flex-wrap items-center justify-center gap-x-2 text-small text-ink-3">
          {phone(u.phone)}
          {verified ? <span className="inline-flex items-center gap-1 font-semibold text-pos-700"><ShieldCheck className="h-4 w-4" aria-hidden />Verified</span> : <Badge tone="warn">{u.kyc_status.replace('_', ' ')}</Badge>}
        </p>
      </div>

      <Card className="mt-6">
        <ul className="divide-y divide-line">
          {!verified && <li><ListItem to="/verify" leading={<ListIcon tone="pending"><IdCard aria-hidden /></ListIcon>} title="Verify your identity" meta="Needed before you can join a group or move money" /></li>}
          <li><ListItem to="/notifications" leading={<ListIcon><Bell aria-hidden /></ListIcon>} title="SMS and notifications" meta={me.unreadNotifications ? `${me.unreadNotifications} unread` : 'Everything is also sent by SMS'} /></li>
          <li><ListItem onClick={() => setPrivacy(true)} leading={<ListIcon><FileText aria-hidden /></ListIcon>} title="Consents and privacy" meta="Your consents, download or erase your data" /></li>
          <li>
            <a href="tel:+254718209018" className="flex min-h-[72px] items-center gap-3 px-4 py-3.5 hover:bg-sunken/60">
              <ListIcon><LifeBuoy aria-hidden /></ListIcon>
              <span className="min-w-0 flex-1"><span className="block font-semibold">Help</span><span className="block text-caption text-ink-3">+254 718 209 018</span></span>
              <ChevronRight className="h-5 w-5 text-ink-3" aria-hidden />
            </a>
          </li>
          {!!u.roles.length && <li><ListItem leading={<ListIcon><UserCog aria-hidden /></ListIcon>} title="Staff roles" meta={u.roles.join(', ')} /></li>}
        </ul>
      </Card>
      <p className="mt-2 text-center text-caption text-ink-3">{u.email ?? 'No email on file'} · ID ••••{u.national_id_last4} · signs out after 15 minutes idle</p>

      {health?.demoMode && <div className="mt-5"><DemoPanel trigger="card" /></div>}

      <Button className="mt-6" variant="danger-ghost" block onClick={signOut}><LogOut className="h-5 w-5" aria-hidden /> Sign out</Button>
      <PrivacySheet open={privacy} onClose={() => setPrivacy(false)} />
    </div>
  );
}
