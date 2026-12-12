# Sign-in (owner requirements, 12 Dec 2026)

**Goal:** returning members get in quickly with whatever they remember: **email or phone** with their **passcode**, or
**biometrics** on a phone where they turned it on.

## Screens

### A. Sign in (`/signin`)
- Title "Welcome back" · line "Sign in with your phone number or email."
- **One field: "Phone number or email".** Detect the type as they type: digits/`+` → phone (format `0712 345 678`, `inputmode="tel"` after the first digit); contains `@` → email. `autocomplete="username"`.
- **Passcode:** 4 dots and the on-screen keypad on mobile, a 4-box input on desktop. Auto-submits on the 4th digit.
- **Biometrics:** if this device has a passkey for any account, show **Sign in with Face ID** / **fingerprint** (secondary button with the face or fingerprint icon) **above** the field, and open the device prompt automatically once on load. Cancelling it leaves the passcode form ready.
- Links: **Forgot passcode?** (ghost) · "New here? **Create an account**".
- Demo mode only: "Demo: sign in as someone", collapsed (unchanged).

### B. Forgot passcode (`/signin/reset`)
1. "Phone number or email" → **Send code** (an SMS or an email code to what they entered).
2. Enter the 6-digit code.
3. Create a new passcode, then confirm it (same rules as sign-up).
4. "Passcode changed. Sign in with your new passcode." → back to A, with the field pre-filled.
If biometrics are set up, resetting the passcode keeps them; changing devices needs the passcode once.

## Errors (same position: inline under the passcode, `neg-700`)

| Case | Message |
|---|---|
| Wrong passcode | "That passcode isn't right. **2 tries left** before we lock sign-in for 15 minutes." |
| Locked | "Too many tries. Try again at **14:45**, or reset your passcode." + **Reset passcode** |
| Unknown phone/email | Same text as a wrong passcode (never reveal whether an account exists). |
| Email not verified yet | "Verify your email first. We've sent a new code." Then go to the email code step. |
| Biometrics failed | "We couldn't confirm it's you. Use your passcode." (the passcode form gets focus) |
| Offline | "We couldn't reach WalletPro. Check your connection and try again." |

## Session

- Idle timeout is unchanged (15 minutes). The re-sign-in screen says "For your security we signed you out after 15 minutes without activity" and keeps the phone/email.
- With biometrics on, re-sign-in after a timeout goes straight to the device prompt.

## Profile → Security (new section)

- **Biometrics** toggle (on this device): turning it on registers a passkey; off removes it from this device.
- **Change passcode:** current passcode, then new, then confirm.
- **Email:** shows the address and "Verified ✓", or **Verify now**.

## API needs

- **[API]** `POST /api/auth/login` accepts `{ identifier, passcode }`, where the identifier is a phone or email; email works only once verified.
- **[API]** Attempt counter and a lock with a time (5 tries, then 15 minutes), returned as `{ attemptsLeft, lockedUntil }`. Generic error for unknown accounts.
- **[API]** WebAuthn assertion endpoints for biometric sign-in; list and remove passkeys per device.
- **[API]** Passcode reset by SMS or email code.

## Acceptance checks

- I1 One identifier field accepts `0712345678`, `+254712345678` and `wanjiku@example.com`.
- I2 The passcode auto-submits on 4 digits. A wrong code shows how many tries are left; after 5, sign-in is locked with the time.
- I3 An unknown account gets exactly the same error as a wrong passcode.
- I4 On a device with a passkey, the biometric prompt opens once automatically. Cancelling falls back to the passcode.
- I5 A forgotten passcode can be reset by SMS or email code without contacting support.
- I6 Keypad keys are ≥ 64 px on mobile, and everything fits at 360 × 640 without scrolling.
