import { Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { onApiError } from './lib/api';
import { useMe, useToast } from './lib/hooks';
import { PageLoader } from './components/ui';
import AppShell from './components/AppShell';
import { lazyPage, prefetchMainPages } from './lib/lazy';

// Route-level code splitting: each screen is its own chunk, so first paint only waits for the
// shell and the screen being opened. Pages that share a module (Auth, Groups, Loans…) share a chunk.
const Welcome = lazyPage(() => import('./pages/Auth'), 'Welcome');
const SignUp = lazyPage(() => import('./pages/Auth'), 'SignUp');
const SignIn = lazyPage(() => import('./pages/Auth'), 'SignIn');
const ProfileStep = lazyPage(() => import('./pages/Auth'), 'ProfileStep');
const PinStep = lazyPage(() => import('./pages/Auth'), 'PinStep');
const Verify = lazyPage(() => import('./pages/Verify'), 'default');
const Home = lazyPage(() => import('./pages/Home'), 'default');
const GroupsPage = lazyPage(() => import('./pages/Groups'), 'GroupsPage');
const NewGroup = lazyPage(() => import('./pages/Groups'), 'NewGroup');
const JoinPage = lazyPage(() => import('./pages/Groups'), 'JoinPage');
const GroupPage = lazyPage(() => import('./pages/Group'), 'default');
const ApprovalsPage = lazyPage(() => import('./pages/Approvals'), 'ApprovalsPage');
const RequestPage = lazyPage(() => import('./pages/Approvals'), 'RequestPage');
const SavingsPage = lazyPage(() => import('./pages/Savings'), 'SavingsPage');
const StatementPage = lazyPage(() => import('./pages/Savings'), 'StatementPage');
const LoansPage = lazyPage(() => import('./pages/Loans'), 'LoansPage');
const LoanPage = lazyPage(() => import('./pages/Loans'), 'LoanPage');
const BorrowPage = lazyPage(() => import('./pages/Loans'), 'BorrowPage');
const NotificationsPage = lazyPage(() => import('./pages/Account'), 'NotificationsPage');
const ProfilePage = lazyPage(() => import('./pages/Account'), 'ProfilePage');
const OpsPage = lazyPage(() => import('./pages/Ops'), 'default');

function Protected({ children }: { children: React.ReactNode }) {
  const { data: me, isLoading } = useMe();
  const loc = useLocation();
  if (isLoading) return <PageLoader />;
  if (!me) return <Navigate to={`/welcome?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (me.step === 'profile') return <Navigate to="/onboarding/profile" replace />;
  if (me.step === 'pin') return <Navigate to="/onboarding/pin" replace />;
  return (
    <AppShell>
      {/* Inside the shell, so navigation and header stay put while a screen's chunk loads. */}
      <Suspense fallback={<PageLoader />}>{children}</Suspense>
    </AppShell>
  );
}

function OpsOnly({ children }: { children: React.ReactNode }) {
  const { data: me } = useMe();
  if (!me?.user.roles.some((r) => r === 'ops' || r === 'admin')) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function GroupTabRedirect() {
  const { id, tab } = useParams();
  return <Navigate to={`/groups/${id}?tab=${tab}`} replace />;
}

export default function App() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();

  // Session expiry (15 minutes idle) sends the user back to sign-in.
  useEffect(
    () =>
      onApiError((e) => {
        if (e.code === 'SESSION_EXPIRED') {
          qc.setQueryData(['me'], null);
          toast(e.message, 'brand');
          nav('/signin');
        }
      }),
    [qc, nav, toast],
  );

  // Once signed in, fetch the main screens' chunks while the browser is idle so taps on the
  // bottom navigation don't wait on the network.
  const { data: me } = useMe();
  const signedIn = !!me && me.step !== 'profile' && me.step !== 'pin';
  useEffect(() => {
    if (signedIn) return prefetchMainPages();
  }, [signedIn]);

  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/welcome" element={<Welcome />} />
        <Route path="/signup" element={<SignUp />} />
        <Route path="/signin" element={<SignIn />} />
        <Route path="/onboarding/profile" element={<ProfileStep />} />
        <Route path="/onboarding/pin" element={<PinStep />} />
        <Route path="/" element={<Protected><Home /></Protected>} />
        <Route path="/verify" element={<Protected><Verify /></Protected>} />
        <Route path="/groups" element={<Protected><GroupsPage /></Protected>} />
        <Route path="/groups/new" element={<Protected><NewGroup /></Protected>} />
        <Route path="/join" element={<Protected><JoinPage /></Protected>} />
        <Route path="/groups/:id" element={<Protected><GroupPage /></Protected>} />
        <Route path="/groups/:id/borrow" element={<Protected><BorrowPage /></Protected>} />
        <Route path="/groups/:id/:tab" element={<GroupTabRedirect />} />
        <Route path="/approvals" element={<Protected><ApprovalsPage /></Protected>} />
        <Route path="/requests/:id" element={<Protected><RequestPage /></Protected>} />
        <Route path="/savings" element={<Protected><SavingsPage /></Protected>} />
        <Route path="/money" element={<Navigate to="/savings" replace />} />
        <Route path="/savings/:id/statement" element={<Protected><StatementPage /></Protected>} />
        <Route path="/loans" element={<Protected><LoansPage /></Protected>} />
        <Route path="/loans/:id" element={<Protected><LoanPage /></Protected>} />
        <Route path="/notifications" element={<Protected><NotificationsPage /></Protected>} />
        <Route path="/profile" element={<Protected><ProfilePage /></Protected>} />
        <Route path="/ops/*" element={<Protected><OpsOnly><OpsPage /></OpsOnly></Protected>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
