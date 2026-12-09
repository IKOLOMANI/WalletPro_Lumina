import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Lock, ShieldCheck, Users } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { post } from '@/lib/api';
import { useAction, useHealth, useMe } from '@/lib/hooks';
import { Logo } from '@/components/AppShell';
import { PersonaList, SmsInbox } from '@/components/DemoPanel';
import { Alert, Button, Card, Field, Input } from '@/components/ui';

function AuthFrame({ children, back, title, subtitle }: { children: ReactNode; back?: string; title: string; subtitle?: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col px-5 pb-10 pt-6">
      <div className="mb-8 flex items-center justify-between">
        {back ? (
          <Link to={back} className="-ml-2 rounded-sm p-2 text-ink-2 hover:bg-sunken" aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Link>
        ) : (
          <span />
        )}
        <Logo />
        <span className="w-9" />
      </div>
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      {subtitle && <p className="mt-1.5 text-ink-2">{subtitle}</p>}
      <div className="mt-6 flex-1">{children}</div>
    </div>
  );
}

function afterAuth(step: string, next: string | null) {
  if (step === 'profile') return '/onboarding/profile';
  if (step === 'pin') return '/onboarding/pin';
  if (step === 'kyc') return '/verify';
  return next || '/';
}

export function Welcome() {
  const { data: me } = useMe();
  const { data: health } = useHealth();
  const [params] = useSearchParams();
  if (me && me.step === 'done') return <Navigate to={params.get('next') || '/'} replace />;
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col px-5 pb-10 pt-10">
      <Logo />
      <div className="mt-12">
        <h1 className="text-[2rem] font-bold leading-tight tracking-tight">Together we save,<br />together we rise.</h1>
        <p className="mt-3 text-lg text-ink-2">Group wallets, savings and loans for chamas — every shilling visible to every member, every payout approved by three officials.</p>
      </div>
      <ul className="mt-8 space-y-3 text-body">
        <li className="flex gap-3"><Users className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" aria-hidden /> Contribute by M-Pesa; the whole group sees it instantly.</li>
        <li className="flex gap-3"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" aria-hidden /> No money leaves without all three officials approving.</li>
        <li className="flex gap-3"><Lock className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" aria-hidden /> Personal savings earn interest and stay yours.</li>
      </ul>
      <div className="mt-10 grid gap-3">
        <Link to="/signup"><Button block size="lg">Create an account</Button></Link>
        <Link to={`/signin${params.get('next') ? `?next=${encodeURIComponent(params.get('next')!)}` : ''}`}><Button block size="lg" variant="secondary">Sign in</Button></Link>
      </div>
      {health?.demoMode && (
        <Card className="mt-10 p-4">
          <p className="font-semibold">Demo: sign in as someone</p>
          <p className="mb-2 text-sm text-ink-2">Pick a persona to explore. Every PIN is 1357.</p>
          <PersonaList />
        </Card>
      )}
    </div>
  );
}

export function SignUp() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { data: health } = useHealth();
  const [phone, setPhone] = useState('');
  const [challenge, setChallenge] = useState<{ challengeId: string; resendInSeconds: number } | null>(null);
  const [code, setCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const { busy, error, run, setError } = useAction();

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const request = async (e?: FormEvent) => {
    e?.preventDefault();
    const r = await run(() => post('/api/auth/otp/request', { phone }));
    if (r) {
      setChallenge(r);
      setCooldown(r.resendInSeconds);
      setCode('');
    }
  };
  const verify = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run(() => post('/api/auth/otp/verify', { challengeId: challenge!.challengeId, code }));
    if (r) {
      qc.removeQueries({ queryKey: ['me'] }); // fetch fresh onboarding step before routing
      nav(afterAuth(r.step, null));
    }
  };

  if (!challenge) {
    return (
      <AuthFrame back="/welcome" title="Create your account" subtitle="We'll text a 6-digit code to confirm your number.">
        <form onSubmit={request} className="space-y-5">
          <Field label="Phone number" hint="Kenyan mobile number, e.g. 0712 345 678" error={error}>
            {(id) => <Input id={id} type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} required autoFocus />}
          </Field>
          <Button type="submit" block size="lg" loading={busy}>Send code</Button>
          <p className="text-center text-sm text-ink-2">Already have an account? <Link className="font-semibold text-brand-600" to="/signin">Sign in</Link></p>
        </form>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title="Enter the code" subtitle={<>Sent to <strong>{phone}</strong>. It expires in 5 minutes.</>}>
      <button className="-mt-3 mb-4 text-sm font-semibold text-brand-600" onClick={() => { setChallenge(null); setError(null); }}>Change number</button>
      <form onSubmit={verify} className="space-y-5">
        <Field label="6-digit code" error={error}>
          {(id) => (
            <Input id={id} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="text-center text-2xl tracking-[0.4em]" required autoFocus />
          )}
        </Field>
        <Button type="submit" block size="lg" loading={busy} disabled={code.length !== 6}>Verify</Button>
        <Button type="button" variant="ghost" block disabled={cooldown > 0 || busy} onClick={() => request()}>
          {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
        </Button>
      </form>
      {health?.demoMode && (
        <Card className="mt-8 p-4">
          <p className="mb-2 text-sm font-semibold">Demo: this phone's SMS inbox</p>
          <SmsInbox phone={phone} />
        </Card>
      )}
    </AuthFrame>
  );
}

export function SignIn() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const { data: health } = useHealth();
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const { busy, error, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run(() => post('/api/auth/login', { phone, pin }));
    if (r) {
      await qc.resetQueries();
      nav(afterAuth(r.step, params.get('next')));
    }
  };
  return (
    <AuthFrame back="/welcome" title="Welcome back" subtitle="Sign in with your phone number and PIN.">
      <form onSubmit={submit} className="space-y-5">
        <Field label="Phone number">
          {(id) => <Input id={id} type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} required autoFocus />}
        </Field>
        <Field label="4-digit PIN" error={error}>
          {(id) => <Input id={id} type="password" inputMode="numeric" autoComplete="current-password" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} className="text-center text-2xl tracking-[0.5em]" required />}
        </Field>
        <Button type="submit" block size="lg" loading={busy} disabled={pin.length !== 4}>Sign in</Button>
        <p className="text-center text-sm text-ink-2">New here? <Link className="font-semibold text-brand-600" to="/signup">Create an account</Link></p>
      </form>
      {health?.demoMode && (
        <Card className="mt-8 p-4">
          <p className="font-semibold">Demo personas</p>
          <p className="mb-2 text-sm text-ink-2">Phone 0700 000 001–008, PIN 1357 — or tap one:</p>
          <PersonaList />
        </Card>
      )}
    </AuthFrame>
  );
}

export function ProfileStep() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { data: me, isLoading } = useMe();
  const [f, setF] = useState({ fullName: '', nationalId: '', dateOfBirth: '', email: '' });
  const [consents, setConsents] = useState({ terms: false, privacy: false, kycProcessing: false, marketing: false });
  const { busy, error, run } = useAction();
  if (!isLoading && !me) return <Navigate to="/welcome" replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run(() => post('/api/auth/profile', { ...f, consents }));
    if (r) {
      qc.removeQueries({ queryKey: ['me'] }); // fetch fresh onboarding step before routing
      nav(afterAuth(r.step, null));
    }
  };
  const box = (key: keyof typeof consents, label: ReactNode) => (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" className="mt-0.5 h-5 w-5 rounded accent-brand-700" checked={consents[key]} onChange={(e) => setConsents({ ...consents, [key]: e.target.checked })} />
      <span>{label}</span>
    </label>
  );
  return (
    <AuthFrame title="About you" subtitle="Use the details on your national ID. We check them to keep every group safe.">
      <form onSubmit={submit} className="space-y-5">
        <Field label="Full name">{(id) => <Input id={id} autoComplete="name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} required />}</Field>
        <Field label="National ID number" hint="Stored encrypted. Each ID can only be registered once.">
          {(id) => <Input id={id} inputMode="numeric" value={f.nationalId} onChange={(e) => setF({ ...f, nationalId: e.target.value.replace(/\D/g, '') })} required />}
        </Field>
        <Field label="Date of birth">{(id) => <Input id={id} type="date" value={f.dateOfBirth} onChange={(e) => setF({ ...f, dateOfBirth: e.target.value })} required />}</Field>
        <Field label="Email (optional)" hint="For statements and receipts.">{(id) => <Input id={id} type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field>
        <div className="space-y-3 rounded-md bg-sunken p-4">
          {box('terms', <>I accept the WalletPro <span className="font-semibold">Terms of Service</span>.</>)}
          {box('privacy', <>I have read the <span className="font-semibold">Privacy Notice</span>.</>)}
          {box('kycProcessing', 'I agree to identity checks with a verification partner.')}
          {box('marketing', 'Send me product news (optional).')}
        </div>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" block size="lg" loading={busy}>Continue</Button>
      </form>
    </AuthFrame>
  );
}

export function PinStep() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const { busy, error, run, setError } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pin !== confirm) return setError('The PINs do not match.');
    const r = await run(() => post('/api/auth/pin', { pin }));
    if (r) {
      qc.removeQueries({ queryKey: ['me'] }); // fetch fresh onboarding step before routing
      nav(afterAuth(r.step, null));
    }
  };
  return (
    <AuthFrame title="Create a PIN" subtitle="You'll use this 4-digit PIN to sign in. Avoid 1234 or repeated digits.">
      <form onSubmit={submit} className="space-y-5">
        <Field label="New PIN">{(id) => <Input id={id} type="password" inputMode="numeric" autoComplete="new-password" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} className="text-center text-2xl tracking-[0.5em]" required autoFocus />}</Field>
        <Field label="Confirm PIN" error={error}>{(id) => <Input id={id} type="password" inputMode="numeric" autoComplete="new-password" maxLength={4} value={confirm} onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ''))} className="text-center text-2xl tracking-[0.5em]" required />}</Field>
        <Button type="submit" block size="lg" loading={busy} disabled={pin.length !== 4 || confirm.length !== 4}>Set PIN</Button>
      </form>
    </AuthFrame>
  );
}
