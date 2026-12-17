# Sign-up (owner requirements, 12 Dec 2026)

Replaces the earlier sign-up spec. **Goal:** a new member goes from the link to a verified account with a passcode
(and, if their phone supports it, biometrics) in about 3 minutes, and trusts us enough to give their national ID.

Owner requirements covered: phone · email (verified) · first name + surname as separate fields · national ID with
KYC validation · 4-digit numeric passcode · enable biometrics (Face ID / fingerprint) · success screen.

Visual reference: journey board 1 (`../mockups/journey-1-onboarding.html`); same components and layout, new steps.

## Flow

A top progress bar shows **Step N of 6** (the welcome and success screens don't count). Back on every step keeps
what was typed. Closing the app mid-way resumes at the first unfinished step after sign-in.

| # | Screen | What the person does | Validation and messages |
|---|---|---|---|
| 0 | Welcome | **Create an account** / **Sign in** | — |
| 1 | **Phone** | Enter mobile number, then **Send code** → 6-digit SMS code (6 boxes, `autocomplete="one-time-code"`, auto-submit) | Accept `07…`, `01…`, `+2547…`, `2547…`; show as `0712 345 678`. "This number already has an account. **Sign in**" if taken. Resend after 30 s. |
| 2 | **Email** | Enter email, then **Send code** → we email a 6-digit code **and** a "Verify my email" link; either works | Basic format check. Code screen: "We sent a code to **wan…@gmail.com**. Check spam if it's not there in a minute." · Change email · Resend after 30 s. The link opens a "Email verified ✓" page that returns to the app. [API] |
| 3 | **Your name** | **First name** and **Surname**: two separate fields, as on the national ID. Optional "Other names" (only once the API stores it; the owner asked for first name + surname). Date of birth (day · month · year selects) | Letters, spaces, apostrophes and hyphens only; 2–40 characters each. Hint: "Use the names on your national ID. We check them." |
| 4 | **National ID** | ID number, then **Check my ID** | 7–8 digits. On submit we check with the KYC partner that the ID exists and matches the names and date of birth. **States:** checking ("Checking with the national register… this takes a few seconds") · matched (green check, "ID confirmed for WANJIKU KAMAU") · mismatch ("The name or date of birth doesn't match this ID. Check steps 3 and 4.", with **Edit my details**) · already used ("This ID is already registered. **Sign in** or contact support.") · partner unavailable ("We couldn't check right now. Continue, and we'll finish the check in the background.") [API] |
| 5 | **Passcode** | Create a 4-digit passcode on the on-screen keypad, then confirm it | Numbers only. Reject easy codes (1234, 0000, 1111, 1212, 4321, year of birth) with "Choose a harder passcode. Avoid repeated or sequential digits, and your birth year." Mismatch on confirm: "The passcodes don't match. Try again." (dots shake; reduced motion: no shake) |
| 6 | **Biometrics** (only if the device supports it) | **Use Face ID** / **Use fingerprint** (label matches the device; generic: "Use biometrics"), or **Not now** | Explain: "Sign in and confirm payments with your face or fingerprint instead of typing your passcode. Your biometrics stay on your phone; WalletPro never sees them." If the device prompt fails or is cancelled: "Biometrics weren't set up. You can turn them on later in Profile." and continue. Hidden entirely when unsupported. [API] |
| 7 | **Success** | **Join or create a group** (primary) · **Go to home** (ghost) | Big green check, "You're all set, Wanjiku". Checklist: ✓ Phone verified · ✓ Email verified · ✓ ID confirmed (or "ID check in progress") · ✓ Passcode set · ✓ Biometrics on (or "Biometrics off, turn on in Profile"). |

Identity photos (ID front and selfie) stay in **Verify identity** (`/verify`). If the KYC partner needs them to
finish the check, step 7 replaces "Join or create a group" with **Finish verifying your identity**.

## Copy

- Step titles: "What's your phone number?" · "What's your email?" · "What's your name?" · "Your national ID" · "Create a passcode" · "Sign in faster" · "You're all set, {first name}".
- "Passcode" replaces "PIN" everywhere in the app, so it isn't confused with the M-Pesa PIN. Keep the API field name.
- Consents (terms, privacy) sit on step 3, as a 48 px checkbox row with links that open in a sheet.

## Layout

- **Mobile:** one question per screen. The primary button is pinned to the bottom above the keyboard; the passcode uses the 72 px keypad (journey board 1, frame 5).
- **Desktop:** split screen with the indigo panel on the left, the form on the right (max 420 px), and the keypad replaced by a 4-box input.

## States

Each step: **idle → submitting** (button spinner, inputs locked) → **error** (inline under the field, field border `neg-500`, focus moves to the field) → **next**.
Network error on any step: inline neg alert "We couldn't reach WalletPro. Check your connection and try again." Typed values are kept.

## API needs (for the Lead and platform)

- **[API] Email:** an `email_verified_at` field; `POST /api/auth/email/request` (sends code + link); `POST /api/auth/email/verify` (code or link token).
- **[API] Names:** split `full_name` into `first_name`, `surname` and `other_names`. Keep `full_name` as a derived display value.
- **[API] ID check at entry:** `POST /api/kyc/id-check` (ID + names + date of birth) → `matched | mismatch | in_use | pending`.
- **[API] Biometrics:** WebAuthn passkeys (a platform authenticator with user verification). Registration and assertion endpoints; credentials stored per device. Web can't use Face ID directly; passkeys are how the browser offers it.
- **Passcode:** the existing `POST /api/auth/pin` (4 digits); add the weak-code list server-side as well.
- **Step resume:** extend `me.step` with `email`, `id_check` and `biometrics`.

## Acceptance checks

- S1 Six steps, each with one primary action, and Back keeps what was typed.
- S2 First name and surname are separate required fields. Names with apostrophes and hyphens (O'Neill, Wa-Njeri) are accepted.
- S3 The email must be verified, by code or by link, before step 3.
- S4 An ID mismatch shows the names and date of birth to fix and never reveals the registered name.
- S5 Weak passcodes are rejected with the reason; confirming with a different code fails.
- S6 The biometrics step appears only where the device supports it, and **Not now** always works.
- S7 The success screen lists what's done and what's pending.
- S8 Everything works at 360 px with the keyboard open (the primary button stays visible).
