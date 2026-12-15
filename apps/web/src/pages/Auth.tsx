import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, ChevronDown, Clock, Fingerprint, Lock, ScanFace, ShieldCheck, Smartphone, Wallet } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, get, post } from '@/lib/api';
import { phone as fmtPhone } from '@/lib/format';
import { useAction, useHealth, useMe } from '@/lib/hooks';
import { forgetBirthYear, identifierKind, rememberBirthYear, signInError, typedBirthYear, weakPasscode } from '@/lib/passcode';
import { biometricsAvailable, biometricsName, deviceHasPasskey, registerPasskey, signInWithPasskey, wasCancelled } from '@/lib/passkeys';
import { Logo } from '@/components/AppShell';
import { PersonaList, SmsInbox } from '@/components/DemoPanel';
import { Button, ButtonLink, Card, ErrorState, Field, Input, cx } from '@/components/ui';

/** Names as on the national ID: letters (any script), spaces, apostrophes and hyphens; 2–40 characters. */
const NAME_RE = /^[\p{L}][\p{L} '’-]{0,38}[\p{L}]$/u;

function birthYearOf(dob: string | null | undefined): string | null {
  if (!dob) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(dob)) return dob.slice(0, 4);
  const d = new Date(dob); // a timestamp: read the year in Nairobi, not UTC (1 Jan would slip a year)
  return Number.isNaN(d.getTime()) ? null : new Intl.DateTimeFormat('en-GB', { year: 'numeric', timeZone: 'Africa/Nairobi' }).format(d);
}

const TRUST: [typeof Smartphone, string][] = [
  [Smartphone, 'Contribute with M-Pesa. Everyone sees it instantly.'],
  [ShieldCheck, 'No money leaves without all three officials.'],
  [Wallet, 'Your own wallet: add money and withdraw by M-Pesa or bank.'],
];

function TrustPoints() {
  return (
    <ul className="space-y-3">
      {TRUST.map(([Icon, text]) => (
        <li key={text} className="flex items-start gap-3 text-body text-brand-100">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 text-gold-400"><Icon className="h-4 w-4" aria-hidden /></span>
          <span className="pt-1">{text}</span>
        </li>
      ))}
    </ul>
  );
}

/** Desktop: indigo panel left (45%), form right. Mobile: back, step indicator, form. */
function AuthFrame({ children, back, title, subtitle, step }: { children: ReactNode; back?: string; title: string; subtitle?: ReactNode; step?: [number, number] }) {
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[45%_55%]">
      <aside className="relative hidden overflow-hidden bg-brand-900 p-12 lg:flex lg:flex-col">
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-brand-500/40 blur-3xl" aria-hidden />
        <Logo onDark />
        <div className="relative mt-auto max-w-md">
          <p className="text-title text-white">Your chama's money, safe and visible to every member.</p>
          <div className="mt-8"><TrustPoints /></div>
        </div>
      </aside>
      <main className="mx-auto flex min-h-screen w-full max-w-[420px] flex-col px-4 pb-10 pt-3 lg:justify-center lg:pt-10">
        <div className="mb-6 flex h-12 items-center justify-between lg:hidden">
          {back ? (
            <Link to={back} className="-ml-2 grid h-12 w-12 place-items-center rounded-full text-ink hover:bg-sunken" aria-label="Back">
              <ArrowLeft className="h-6 w-6" strokeWidth={1.75} />
            </Link>
          ) : (
            <Logo compact />
          )}
          {step && <span className="text-small font-semibold text-ink-3">Step {step[0]} of {step[1]}</span>}
        </div>
        {step && (
          <div className="mb-5 flex gap-1.5" aria-hidden>
            {Array.from({ length: step[1] }, (_, i) => <span key={i} className={cx('h-1.5 flex-1 rounded-full', i < step[0] ? 'bg-brand-600' : 'bg-line')} />)}
          </div>
        )}
        <h1 className="text-title">{title}</h1>
        {subtitle && <p className="mt-1.5 text-body text-ink-2">{subtitle}</p>}
        <div className="mt-6 flex-1 lg:flex-none">{children}</div>
      </main>
    </div>
  );
}

function afterAuth(step: string, next: string | null) {
  if (step === 'profile') return '/onboarding/profile';
  if (step === 'pin') return '/onboarding/pin';
  if (step === 'kyc') return '/verify';
  return next || '/';
}

/** "0712345678" / "+254712345678" → "0712 345 678" as you type. */
function formatPhoneInput(v: string) {
  const digits = v.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits;
  const d = digits.replace(/\D/g, '').slice(0, 10);
  return [d.slice(0, 4), d.slice(4, 7), d.slice(7)].filter(Boolean).join(' ');
}

function PhoneField({ value, onChange, error, hint }: { value: string; onChange: (v: string) => void; error?: string | null; hint?: string }) {
  return (
    <Field label="Phone number" hint={hint} error={error}>
      {(id, aria) => <Input {...aria} id={id} type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" value={value} onChange={(e) => onChange(formatPhoneInput(e.target.value))} required autoFocus />}
    </Field>
  );
}

/** One field for "Phone number or email": formats as a phone until it sees an @. */
function IdentifierField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const email = identifierKind(value) === 'email' || /[a-z]/i.test(value);
  return (
    <Field label="Phone number or email">
      {(id, aria) => (
        <Input
          {...aria}
          id={id}
          name="signin-identifier"
          type="text"
          inputMode={email || !value ? 'email' : 'tel'}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="0712 345 678 or you@example.com"
          value={value}
          onChange={(e) => {
            const v = e.target.value;
            onChange(identifierKind(v) === 'email' || /[a-z]/i.test(v) ? v.trim() : formatPhoneInput(v));
          }}
          required
          autoFocus
        />
      )}
    </Field>
  );
}

/** 4 large dots over a real numeric input (labelled, so screen readers and autofill work). */
function PinDots({ label, value, onChange, autoFocus, autoComplete, error }: { label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean; autoComplete: string; error?: string | null }) {
  return (
    <Field label={label} error={error}>
      {(id, aria) => (
        <div className="relative">
          <div className={cx('flex justify-center gap-4 rounded-md border-[1.5px] bg-surface py-4', error ? 'border-neg-500 motion-safe:animate-[shake_0.3s]' : 'border-line')} aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={cx('h-4 w-4 rounded-full transition', i < value.length ? 'bg-brand-700' : 'border-2 border-n-300')} />
            ))}
          </div>
          <input
            {...aria}
            id={id}
            type="password"
            inputMode="numeric"
            autoComplete={autoComplete}
            maxLength={4}
            value={value}
            onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))}
            className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0"
            autoFocus={autoFocus}
            required
          />
          <span className="pointer-events-none absolute inset-0 rounded-md ring-brand-500/25 peer-focus:ring-4" aria-hidden />
        </div>
      )}
    </Field>
  );
}

function DemoPersonas({ note }: { note: string }) {
  return (
    <details className="group mt-8 rounded-lg bg-surface shadow-e1">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-small font-semibold text-ink-2">
        Demo: sign in as someone
        <ChevronDown className="h-5 w-5 transition group-open:rotate-180" aria-hidden />
      </summary>
      <div className="px-4 pb-4">
        <p className="mb-1 text-caption text-ink-3">{note}</p>
        <PersonaList />
      </div>
    </details>
  );
}

export function Welcome() {
  const { data: me } = useMe();
  const { data: health } = useHealth();
  const [params] = useSearchParams();
  if (me && me.step === 'done') return <Navigate to={params.get('next') || '/'} replace />;
  const next = params.get('next');
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[45%_55%]">
      <section className="relative overflow-hidden bg-brand-900 px-5 pb-10 pt-8 lg:flex lg:flex-col lg:p-12">
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-brand-500/40 blur-3xl" aria-hidden />
        <div className="relative"><Logo onDark /></div>
        <div className="relative mt-10 max-w-md lg:mt-auto">
          <h1 className="text-title text-white lg:text-[2rem] lg:leading-tight">Your chama's money, safe and visible to every member.</h1>
          <div className="mt-6"><TrustPoints /></div>
        </div>
      </section>
      <div className="mx-auto w-full max-w-[420px] px-4 pb-10 pt-6 lg:flex lg:flex-col lg:justify-center">
        <div className="grid gap-3">
          <ButtonLink to="/signup" size="lg" block>Create an account</ButtonLink>
          <ButtonLink to={`/signin${next ? `?next=${encodeURIComponent(next)}` : ''}`} size="lg" variant="secondary" block>Sign in</ButtonLink>
        </div>
        {health?.demoMode && <DemoPersonas note="Pick a persona to explore. Every passcode is 1357." />}
      </div>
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
    const r = await run(() => post('/api/auth/otp/request', { phone: phone.replace(/\s/g, '') }));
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
      nav(r.step === 'profile' ? '/onboarding/email' : afterAuth(r.step, null));
    }
  };

  if (!challenge) {
    return (
      <AuthFrame back="/welcome" title="Create your account" subtitle="We'll text a 6-digit code to confirm your number." step={[1, 5]}>
        <form onSubmit={request} className="space-y-5">
          <PhoneField value={phone} onChange={setPhone} error={error} hint="Your Kenyan mobile number" />
          <Button type="submit" block size="lg" loading={busy}>Send code</Button>
          <p className="text-center text-small text-ink-2">
            Already have an account?{' '}
            <Link className="inline-flex min-h-12 items-center font-bold text-brand-600" to="/signin">Sign in</Link>
          </p>
        </form>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title="Enter the code" step={[1, 5]} subtitle={<>Sent to <strong className="text-ink">{fmtPhone(phone)}</strong>. It expires in 5 minutes.</>}>
      <Button variant="ghost" className="-ml-3 -mt-3 mb-3" onClick={() => { setChallenge(null); setError(null); }}>Change number</Button>
      <form onSubmit={verify} className="space-y-5">
        <Field label="6-digit code" error={error}>
          {(id, aria) => (
            <Input {...aria} id={id} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="text-center !text-2xl font-extrabold tracking-[0.5em]" required autoFocus />
          )}
        </Field>
        <Button type="submit" block size="lg" loading={busy} disabled={code.length !== 6}>Verify</Button>
        <Button type="button" variant="ghost" block disabled={cooldown > 0 || busy} onClick={() => request()}>
          {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
        </Button>
      </form>
      {health?.demoMode && (
        <Card className="mt-6 p-4">
          <p className="mb-2 text-small font-semibold">Demo: the code is in this phone's SMS inbox</p>
          <SmsInbox phone={phone.replace(/\s/g, '')} />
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
  const [identifier, setIdentifier] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bio, setBio] = useState(false); // this device has a passkey and can use it
  const [bioBusy, setBioBusy] = useState(false);
  const done = async (step: string) => {
    await qc.resetQueries();
    nav(afterAuth(step, params.get('next')));
  };
  const withPasskey = async () => {
    setBioBusy(true);
    setError(null);
    try {
      await done((await signInWithPasskey()).step);
    } catch (e) {
      if (!wasCancelled(e)) setError("We couldn't confirm it's you. Use your passcode.");
      document.querySelector<HTMLInputElement>('input[name="signin-identifier"]')?.focus();
    } finally {
      setBioBusy(false);
    }
  };
  useEffect(() => {
    let live = true;
    if (!deviceHasPasskey()) return;
    biometricsAvailable().then((ok) => {
      if (!live || !ok) return;
      setBio(true);
      withPasskey(); // spec I4: open the device prompt once, automatically
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const submit = async (code = pin) => {
    const kind = identifierKind(identifier);
    if (busy || code.length !== 4 || !identifier.trim()) return;
    const body = { identifier: kind === 'email' ? identifier.trim().toLowerCase() : identifier.replace(/\s/g, ''), pin: code };
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ step: string }>('/api/auth/login', body);
      await done(r.step);
    } catch (e) {
      setError(signInError(e, kind));
      setPin('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthFrame back="/welcome" title="Welcome back" subtitle="Sign in with your phone number or email.">
      {bio && (
        <Button variant="secondary" size="lg" block className="mb-5" loading={bioBusy} onClick={withPasskey}>
          {biometricsName() === 'Face ID' ? <ScanFace className="h-5 w-5" aria-hidden /> : <Fingerprint className="h-5 w-5" aria-hidden />}
          Sign in with {biometricsName()}
        </Button>
      )}
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-5">
        <IdentifierField value={identifier} onChange={(v) => { setIdentifier(v); setError(null); }} />
        <PinDots
          label="Passcode"
          value={pin}
          onChange={(v) => {
            setPin(v);
            setError(null);
            if (v.length === 4) submit(v); // auto-submit on the 4th digit
          }}
          autoComplete="current-password"
          error={error}
        />
        <Button type="submit" block size="lg" loading={busy} disabled={pin.length !== 4 || !identifier.trim()}>Sign in</Button>
        <p className="text-center text-small text-ink-2">
          New here?{' '}
          <Link className="inline-flex min-h-12 items-center font-bold text-brand-600" to="/signup">Create an account</Link>
        </p>
      </form>
      {health?.demoMode && <DemoPersonas note="Phones 0700 000 001 to 008, passcode 1357. Or tap one:" />}
    </AuthFrame>
  );
}

/** dd/mm/yyyy as typed → yyyy-mm-dd, or '' while incomplete or invalid. */
function isoDate(v: string) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v.trim());
  if (!m) return '';
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function formatDob(v: string) {
  const d = v.replace(/\D/g, '').slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
}

export function ProfileStep() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { data: me, isLoading } = useMe();
  const [f, setF] = useState({ firstName: '', surname: '', nationalId: '', dob: '' });
  const [consents, setConsents] = useState({ terms: false, privacy: false, kycProcessing: false, marketing: false });
  const { busy, error, run, setError } = useAction();
  if (!isLoading && !me) return <Navigate to="/welcome" replace />;
  // Spec S3: the email is verified before the name step (resume lands here after a restart).
  if (me && me.step === 'profile' && !me.user.email_verified) return <Navigate to="/onboarding/email" replace />;
  const dateOfBirth = isoDate(f.dob);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const bad = (['firstName', 'surname'] as const).find((k) => !NAME_RE.test(f[k].trim()));
    if (bad) return setError('Names can use letters, spaces, apostrophes and hyphens, 2 to 40 characters each.');
    if (!dateOfBirth) return setError('Enter your date of birth as dd/mm/yyyy.');
    const r = await run(() => post('/api/auth/profile', { firstName: f.firstName.trim(), surname: f.surname.trim(), nationalId: f.nationalId, dateOfBirth, consents }));
    if (r) {
      qc.removeQueries({ queryKey: ['me'] }); // fetch fresh onboarding step before routing
      rememberBirthYear(dateOfBirth.slice(0, 4));
      nav(afterAuth(r.step, null));
    }
  };
  const box = (key: keyof typeof consents, label: ReactNode, caption?: string) => (
    <label className="flex min-h-12 cursor-pointer items-start gap-3 py-2">
      <input type="checkbox" className="mt-0.5 h-6 w-6 shrink-0 accent-brand-700" checked={consents[key]} onChange={(e) => setConsents({ ...consents, [key]: e.target.checked })} />
      <span className="text-small">
        {label}
        {caption && <span className="block text-caption text-ink-3">{caption}</span>}
      </span>
    </label>
  );
  return (
    <AuthFrame title="What's your name?" subtitle="Use the names on your national ID. We check them." step={[3, 5]}>
      <form onSubmit={submit} className="space-y-5">
        <Field label="First name">{(id, aria) => <Input {...aria} id={id} autoComplete="given-name" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} minLength={2} maxLength={40} required />}</Field>
        <Field label="Surname">{(id, aria) => <Input {...aria} id={id} autoComplete="family-name" value={f.surname} onChange={(e) => setF({ ...f, surname: e.target.value })} minLength={2} maxLength={40} required />}</Field>
        <Field label="National ID number" hint={<span className="flex items-center gap-1"><Lock className="h-3.5 w-3.5" aria-hidden />Stored encrypted. Each ID can only be registered once.</span>}>
          {(id, aria) => <Input {...aria} id={id} inputMode="numeric" value={f.nationalId} onChange={(e) => setF({ ...f, nationalId: e.target.value.replace(/\D/g, '') })} required />}
        </Field>
        <Field label="Date of birth" hint="dd/mm/yyyy">
          {(id, aria) => <Input {...aria} id={id} inputMode="numeric" autoComplete="bday" placeholder="dd/mm/yyyy" value={f.dob} onChange={(e) => setF({ ...f, dob: formatDob(e.target.value) })} required />}
        </Field>
        <div className="divide-y divide-line rounded-md bg-sunken px-4 py-1">
          {box('terms', <>I accept the WalletPro <span className="font-semibold">Terms of Service</span>.</>)}
          {box('privacy', <>I have read the <span className="font-semibold">Privacy Notice</span>.</>)}
          {box('kycProcessing', 'I agree to identity checks with a verification partner.')}
          {box('marketing', 'Send me product news.', 'Optional')}
        </div>
        {error && <ErrorState title="We couldn't save your details" error={error} home={false} />}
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
  const { data: me } = useMe();
  const { busy, error, run, setError } = useAction();
  const [weak, setWeak] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // The birth year: as typed on the profile step, else from /api/me (e.g. after a restart).
    const typed = typedBirthYear();
    const why = weakPasscode(pin, typed ?? birthYearOf(me?.user.date_of_birth));
    if (why) {
      setWeak(why);
      setConfirm('');
      return;
    }
    if (pin !== confirm) {
      setConfirm('');
      return setError("The passcodes don't match. Try again.");
    }
    const r = await run(() => post('/api/auth/pin', { pin }));
    if (r) {
      qc.removeQueries({ queryKey: ['me'] }); // fetch fresh onboarding step before routing
      forgetBirthYear();
      nav('/onboarding/biometrics');
    }
  };
  return (
    <AuthFrame title="Create a passcode" subtitle="You'll use these 4 numbers to sign in. It isn't your M-Pesa PIN." step={[4, 5]}>
      <form onSubmit={submit} className="space-y-5">
        <PinDots label="New passcode" value={pin} onChange={(v) => { setPin(v); setWeak(null); }} autoComplete="new-password" autoFocus error={weak} />
        <PinDots label="Confirm passcode" value={confirm} onChange={(v) => { setConfirm(v); setError(null); }} autoComplete="new-password" error={error} />
        <Button type="submit" block size="lg" loading={busy} disabled={pin.length !== 4 || confirm.length !== 4}>Set passcode</Button>
      </form>
    </AuthFrame>
  );
}

/** "wanjiku@gmail.com" → "wan…@gmail.com" */
function maskEmail(e: string) {
  const [u, d] = e.split('@');
  return d ? `${u.slice(0, 3)}…@${d}` : e;
}

/** Demo only: the simulated mailbox, like the SMS inbox on the phone step. */
function EmailInbox({ email }: { email: string }) {
  const { data } = useQuery<{ items: { body: string; created_at: string }[] }>({
    queryKey: ['demo-email', email],
    queryFn: () => get(`/api/demo/email?email=${encodeURIComponent(email)}`),
    refetchInterval: 2000,
    enabled: !!email,
  });
  if (!data?.items.length) return <p className="py-4 text-center text-small text-ink-2">No emails to {email} yet.</p>;
  return (
    <ul className="space-y-2">
      {data.items.slice(0, 3).map((m, i) => (
        <li key={i} className="rounded-lg rounded-tl-sm bg-sunken px-3.5 py-2.5 text-small">{m.body}</li>
      ))}
    </ul>
  );
}

/** Sign-up step 2: an email address, confirmed with a 6-digit code (spec S3). */
export function EmailStep() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { data: me, isLoading } = useMe();
  const { data: health } = useHealth();
  const [email, setEmail] = useState('');
  useEffect(() => {
    if (me?.user.email && !email) setEmail(me.user.email);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.user.email]);
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const { busy, error, run, setError } = useAction();

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  if (!isLoading && !me) return <Navigate to="/welcome" replace />;
  if (me?.user.email_verified) return <Navigate to={me.step === 'profile' ? '/onboarding/profile' : '/'} replace />;

  const request = async (e?: FormEvent) => {
    e?.preventDefault();
    const r = await run(() => post<{ resendInSeconds: number }>('/api/me/email', { email: email.trim().toLowerCase() }));
    if (r) {
      setSent(true);
      setCode('');
      setCooldown(r.resendInSeconds ?? 30);
    }
  };
  const verify = async (value = code) => {
    if (value.length !== 6 || busy) return;
    const r = await run(() => post('/api/me/email/verify', { code: value }));
    if (r) {
      const signingUp = me?.step === 'profile';
      await qc.invalidateQueries({ queryKey: ['me'] });
      nav(signingUp ? '/onboarding/profile' : '/profile', { replace: true });
    } else setCode('');
  };

  if (!sent) {
    return (
      <AuthFrame back={me?.step === 'profile' ? undefined : '/profile'} title="What's your email?" subtitle="For receipts and statements, and to sign in if you change your number." step={me?.step === 'profile' ? [2, 5] : undefined}>
        <form onSubmit={request} className="space-y-5">
          <Field label="Email" error={error}>
            {(id, aria) => <Input {...aria} id={id} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} placeholder="you@example.com" value={email} onChange={(e) => { setEmail(e.target.value); setError(null); }} required autoFocus />}
          </Field>
          <Button type="submit" block size="lg" loading={busy} disabled={!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())}>Send code</Button>
        </form>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title="Check your email" step={me?.step === 'profile' ? [2, 5] : undefined} subtitle={<>We sent a code to <strong className="text-ink">{maskEmail(email.trim())}</strong>. Check spam if it's not there in a minute.</>}>
      <Button variant="ghost" className="-ml-3 -mt-3 mb-3" onClick={() => { setSent(false); setError(null); }}>Change email</Button>
      <form onSubmit={(e) => { e.preventDefault(); verify(); }} className="space-y-5">
        <Field label="6-digit code" error={error}>
          {(id, aria) => (
            <Input
              {...aria}
              id={id}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, '');
                setCode(v);
                setError(null);
                if (v.length === 6) verify(v);
              }}
              className="text-center !text-2xl font-extrabold tracking-[0.5em]"
              required
              autoFocus
            />
          )}
        </Field>
        <Button type="submit" block size="lg" loading={busy} disabled={code.length !== 6}>Verify email</Button>
        <Button type="button" variant="ghost" block disabled={cooldown > 0 || busy} onClick={() => request()}>
          {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
        </Button>
      </form>
      {health?.demoMode && (
        <Card className="mt-6 p-4">
          <p className="mb-2 text-small font-semibold">Demo: the code is in this inbox</p>
          <EmailInbox email={email.trim().toLowerCase()} />
        </Card>
      )}
    </AuthFrame>
  );
}

/** Sign-up step 5: optional biometrics. Skipped entirely where the device can't do it (spec S6). */
export function BiometricsStep() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [supported, setSupported] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    biometricsAvailable().then(setSupported);
  }, []);
  const finish = (bio: 'on' | 'off') => {
    qc.invalidateQueries({ queryKey: ['me'] });
    nav(`/onboarding/done?bio=${bio}`, { replace: true });
  };
  if (supported === false) return <Navigate to="/onboarding/done?bio=off" replace />;
  if (supported === null) return null;
  const name = biometricsName();
  const turnOn = async () => {
    setBusy(true);
    setNote(null);
    try {
      await registerPasskey();
      finish('on');
    } catch (e) {
      // Cancelled or failed: say so, and let them carry on.
      setNote(wasCancelled(e) || !(e instanceof ApiError) ? "Biometrics weren't set up. You can turn them on later in Profile." : e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthFrame title="Sign in faster" step={[5, 5]} subtitle={`Sign in and confirm payments with your ${name === 'Face ID' ? 'face' : name === 'fingerprint' ? 'fingerprint' : 'face or fingerprint'} instead of typing your passcode.`}>
      <div className="mb-6 grid place-items-center py-4">
        <span className="grid h-24 w-24 place-items-center rounded-full bg-brand-50 text-brand-700">
          {name === 'Face ID' ? <ScanFace className="h-12 w-12" aria-hidden /> : <Fingerprint className="h-12 w-12" aria-hidden />}
        </span>
      </div>
      <p className="mb-6 flex items-start gap-2 text-small text-ink-2"><Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />Your biometrics stay on your phone. WalletPro never sees them.</p>
      {note && <p role="status" className="mb-4 rounded-md bg-sunken p-3 text-small text-ink-2">{note}</p>}
      <div className="grid gap-3">
        <Button size="lg" block loading={busy} onClick={turnOn}>{name === 'biometrics' ? 'Use biometrics' : `Use ${name}`}</Button>
        <Button size="lg" block variant="ghost" onClick={() => finish('off')} disabled={busy}>Not now</Button>
      </div>
    </AuthFrame>
  );
}

/** Sign-up success: what's done and what's still pending (spec S7). */
export function DoneStep() {
  const { data: me, isLoading } = useMe();
  const [params] = useSearchParams();
  if (!isLoading && !me) return <Navigate to="/welcome" replace />;
  if (!me) return null;
  const u = me.user;
  const bioOn = params.get('bio') === 'on' || (u.passkeys ?? 0) > 0;
  const kycDone = u.kyc_status === 'verified';
  const rows: [boolean, string, string][] = [
    [true, 'Phone verified', ''],
    [!!u.email_verified, 'Email verified', 'Email not verified yet'],
    [kycDone, 'ID confirmed', 'ID check in progress'],
    [true, 'Passcode set', ''],
    [bioOn, 'Biometrics on', 'Biometrics off, turn on in Profile'],
  ];
  const first = u.first_name || u.full_name?.split(' ')[0] || '';
  return (
    <AuthFrame title={`You're all set${first ? `, ${first}` : ''}`}>
      <div className="mb-6 grid place-items-center py-2">
        <span className="grid h-20 w-20 place-items-center rounded-full bg-pos-50 text-pos-700"><Check className="h-10 w-10" strokeWidth={3} aria-hidden /></span>
      </div>
      <ul className="mb-8 divide-y divide-line rounded-lg bg-surface px-4 shadow-e1">
        {rows.map(([ok, yes, no]) => (
          <li key={yes} className="flex min-h-12 items-center gap-3 text-body">
            {ok ? <Check className="h-5 w-5 text-pos-700" aria-hidden /> : <Clock className="h-5 w-5 text-ink-3" aria-hidden />}
            <span className={ok ? 'text-ink' : 'text-ink-2'}>{ok ? yes : no}</span>
          </li>
        ))}
      </ul>
      <div className="grid gap-3">
        {me.step === 'kyc' ? <ButtonLink to="/verify" size="lg" block>Finish verifying your identity</ButtonLink> : <ButtonLink to="/groups" size="lg" block>Join or create a group</ButtonLink>}
        <ButtonLink to="/" size="lg" block variant="ghost">Go to home</ButtonLink>
      </div>
    </AuthFrame>
  );
}
