import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { onApiError } from './lib/api';
import { useMe, useToast } from './lib/hooks';
import { PageLoader } from './components/ui';
import AppShell from './components/AppShell';
import { Welcome, SignUp, SignIn, ProfileStep, PinStep, EmailStep, BiometricsStep, DoneStep } from './pages/Auth';
import Verify from './pages/Verify';
import Home from './pages/Home';
import { GroupsPage, NewGroup, JoinPage } from './pages/Groups';
import GroupPage from './pages/Group';
import { ApprovalsPage, RequestPage } from './pages/Approvals';
import { StatementPage } from './pages/Savings';
import MoneyPage from './pages/Money';
import { LoanPage, BorrowPage } from './pages/Loans';
import { NotificationsPage, ProfilePage } from './pages/Account';
import OpsPage from './pages/Ops';

function Protected({ children }: { children: React.ReactNode }) {
  const { data: me, isLoading } = useMe();
  const loc = useLocation();
  if (isLoading) return <PageLoader />;
  if (!me) return <Navigate to={`/welcome?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (me.step === 'profile') return <Navigate to="/onboarding/profile" replace />;
  if (me.step === 'pin') return <Navigate to="/onboarding/pin" replace />;
  return <AppShell>{children}</AppShell>;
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

  return (
    <Routes>
      <Route path="/welcome" element={<Welcome />} />
      <Route path="/signup" element={<SignUp />} />
      <Route path="/signin" element={<SignIn />} />
      <Route path="/onboarding/profile" element={<ProfileStep />} />
      <Route path="/onboarding/pin" element={<PinStep />} />
      <Route path="/onboarding/email" element={<EmailStep />} />
      <Route path="/onboarding/biometrics" element={<BiometricsStep />} />
      <Route path="/onboarding/done" element={<DoneStep />} />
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
      <Route path="/money" element={<Protected><MoneyPage /></Protected>} />
      <Route path="/savings" element={<Navigate to="/money" replace />} />
      <Route path="/savings/:id/statement" element={<Protected><StatementPage /></Protected>} />
      <Route path="/loans" element={<Navigate to="/money?tab=loans" replace />} />
      <Route path="/loans/:id" element={<Protected><LoanPage /></Protected>} />
      <Route path="/notifications" element={<Protected><NotificationsPage /></Protected>} />
      <Route path="/profile" element={<Protected><ProfilePage /></Protected>} />
      <Route path="/ops/*" element={<Protected><OpsOnly><OpsPage /></OpsOnly></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
