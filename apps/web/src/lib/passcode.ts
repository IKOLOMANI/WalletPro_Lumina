import { ApiError } from './api';

// "Passcode" is what members see (so it isn't confused with the M-Pesa PIN); the API still calls it `pin`.

const EASY = new Set(['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '2345', '3456', '4567', '5678', '6789', '0123', '4321', '3210', '9876', '1212', '6969', '1122', '2580', '0852']);

/** Why a new passcode is too easy, or null if it's fine. `birthYear` is checked when known. */
export function weakPasscode(code: string, birthYear?: string | null): string | null {
  if (!/^\d{4}$/.test(code)) return 'Use 4 numbers.';
  const steps = [1, 2, 3].map((i) => Number(code[i]) - Number(code[i - 1]));
  const sequential = steps.every((s) => s === 1) || steps.every((s) => s === -1);
  if (EASY.has(code) || sequential || /^(\d)\1{3}$/.test(code) || (birthYear && code === birthYear)) {
    return 'Choose a harder passcode. Avoid repeated or sequential digits, and your birth year.';
  }
  return null;
}

/** "Phone number or email": which one did they type? */
export function identifierKind(v: string): 'email' | 'phone' {
  return v.includes('@') ? 'email' : 'phone';
}

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Nairobi' });

/** Sign-in errors in the words of the sign-in spec. Unknown accounts get the same text as a wrong passcode. */
export function signInError(e: unknown, kind: 'email' | 'phone'): string {
  if (e instanceof TypeError) return "We couldn't reach WalletPro. Check your connection and try again.";
  if (!(e instanceof ApiError)) return 'Something went wrong. Please try again.';
  const d = e.details ?? {};
  if (e.code === 'PIN_LOCKED' || e.status === 423) {
    if (d.lockedUntil) return `Too many tries. Try again at ${time(d.lockedUntil)}, or reset your passcode.`;
    const mins = /(\d+) minutes?/.exec(e.message)?.[1];
    return `Too many tries. Try again in ${mins ?? 'a few'} minutes.`;
  }
  if (e.code === 'BAD_CREDENTIALS' || e.status === 401) {
    const left = typeof d.attemptsLeft === 'number' ? ` ${d.attemptsLeft} ${d.attemptsLeft === 1 ? 'try' : 'tries'} left before we lock sign-in.` : '';
    return `That passcode isn't right.${left}`;
  }
  if (e.code === 'EMAIL_NOT_VERIFIED') return "Verify your email first. We've sent a new code.";
  return e.message;
}

/** The birth year typed on the profile step, so the passcode step can refuse it (spec S5). Per tab only. */
const DOB_YEAR = 'walletpro.signup.birthYear';
export function rememberBirthYear(year: string) {
  try {
    sessionStorage.setItem(DOB_YEAR, year);
  } catch {
    /* private mode: the passcode step falls back to /api/me */
  }
}
export function typedBirthYear(): string | null {
  try {
    return sessionStorage.getItem(DOB_YEAR);
  } catch {
    return null;
  }
}
/** Forget it once the passcode is set, and on sign-out. */
export function forgetBirthYear() {
  try {
    sessionStorage.removeItem(DOB_YEAR);
  } catch {
    /* nothing stored */
  }
}
