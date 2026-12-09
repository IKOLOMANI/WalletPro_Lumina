import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Download, LogOut } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { get, post } from '@/lib/api';
import { date, dateTime } from '@/lib/format';
import { useMe, useToast } from '@/lib/hooks';
import { Badge, Button, ButtonAnchor, Card, Empty, ErrorState, PageLoader, SectionTitle, SkeletonList, cx } from '@/components/ui';

export function NotificationsPage() {
  const qc = useQueryClient();
  const { data, isPending, isError, error, refetch, isFetching } = useQuery<{ items: any[] }>({ queryKey: ['notifications'], queryFn: () => get('/api/me/notifications') });
  useEffect(() => {
    if (data?.items.some((n) => !n.read_at)) {
      const t = setTimeout(() => post('/api/me/notifications/read').then(() => qc.invalidateQueries({ queryKey: ['me'] })), 1500);
      return () => clearTimeout(t);
    }
  }, [data, qc]);
  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">Notifications</h1>
      <p className="mt-1 text-ink-2">Also sent to you by SMS.</p>
      <div className="mt-5">
        {isPending ? <Card><SkeletonList rows={4} /></Card> : isError ? (
          <Card><ErrorState title="We couldn't load your notifications" error={error} onRetry={() => refetch()} retrying={isFetching} /></Card>
        ) : data.items.length ? (
          <Card className="divide-y divide-line">
            {data.items.map((n) => (
              <Link key={n.id} to={n.link ?? '#'} className={cx('flex gap-3 px-4 py-3 hover:bg-sunken/50', !n.read_at && 'bg-brand-50/40')}>
                <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-brand-700')} aria-hidden />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{n.title}</span>
                  <span className="block text-sm text-ink-2">{n.body}</span>
                  <span className="block text-caption text-ink-2">{dateTime(n.created_at)}</span>
                </span>
              </Link>
            ))}
          </Card>
        ) : <Card><Empty icon={<Bell className="h-6 w-6" />} title="No notifications yet" /></Card>}
      </div>
    </div>
  );
}

export function ProfilePage() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const consents = useQuery<{ items: any[] }>({ queryKey: ['consents'], queryFn: () => get('/api/me/consents') });
  const signOut = async () => {
    await post('/api/auth/logout');
    qc.setQueryData(['me'], null);
    await qc.resetQueries();
    nav('/welcome');
  };
  const toggle = async (purpose: string, granted: boolean) => {
    await post('/api/me/consents', { purpose, granted });
    toast(granted ? 'Consent given' : 'Consent withdrawn', 'brand');
    consents.refetch();
  };
  const erasure = async () => {
    await post('/api/me/erasure-request');
    toast('Request received. Our team will respond within 30 days.', 'brand');
  };
  if (!me) return <PageLoader />;
  const u = me.user;
  const labels: Record<string, string> = { terms: 'Terms of Service', privacy: 'Privacy Notice', kyc_processing: 'Identity checks', marketing: 'Product news', credit_check: 'Credit checks' };
  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">{u.full_name}</h1>
      <p className="text-ink-2">{u.phone}</p>
      <Card className="mt-4 divide-y divide-line">
        <Row label="Identity">{u.kyc_status === 'verified' ? <Badge tone="good">Verified</Badge> : <Link to="/verify"><Badge tone="warn">{u.kyc_status.replace('_', ' ')}</Badge></Link>}</Row>
        <Row label="National ID">••••{u.national_id_last4}</Row>
        <Row label="Email">{u.email ?? '—'}</Row>
        {!!u.roles.length && <Row label="Staff roles">{u.roles.join(', ')}</Row>}
        <Row label="Session">Signs out after 15 minutes idle</Row>
      </Card>
      <SectionTitle>Your consents</SectionTitle>
      <Card className="divide-y divide-line">
        {consents.isPending && <SkeletonList rows={5} />}
        {consents.isError && <ErrorState title="We couldn't load your consents" error={consents.error} onRetry={() => consents.refetch()} retrying={consents.isFetching} />}
        {consents.data?.items.map((c) => (
          <div key={c.purpose} className="flex items-center gap-3 px-4 py-3">
            <div className="flex-1">
              <p className="text-sm font-medium">{labels[c.purpose] ?? c.purpose}</p>
              <p className="text-caption text-ink-2">{c.granted ? 'Given' : 'Not given'} {date(c.recorded_at)}</p>
            </div>
            {['marketing', 'credit_check'].includes(c.purpose) ? (
              <Button size="sm" variant="secondary" onClick={() => toggle(c.purpose, !c.granted)}>{c.granted ? 'Withdraw' : 'Give'}</Button>
            ) : <Badge tone="good">Required</Badge>}
          </div>
        ))}
      </Card>
      <SectionTitle>Your data</SectionTitle>
      <Card className="space-y-3 p-4">
        <ButtonAnchor href="/api/me/data-export" download variant="secondary" block><Download className="h-4 w-4" aria-hidden /> Download my data</ButtonAnchor>
        <Button variant="ghost" block onClick={erasure}>Ask us to erase my data</Button>
        <p className="text-caption text-ink-2">Financial records are kept for the period the law requires. Other personal details are erased where the law allows.</p>
      </Card>
      <Button className="mt-6" variant="danger-ghost" block onClick={signOut}><LogOut className="h-4 w-4" aria-hidden /> Sign out</Button>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
      <span className="text-ink-2">{label}</span>
      <span className="text-right font-medium">{children}</span>
    </div>
  );
}
