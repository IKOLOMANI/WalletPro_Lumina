# Welcome, sign up, sign in, onboarding, verify

**Goal:** a first-time user on a mid-range Android gets from the link to a verified account in under 3 minutes, and trusts the app enough to type their national ID.

## Welcome (`/welcome`)
- Full-height indigo-900 top half: gold logo tile + "WalletPro", headline (title, white) "Your chama's money, safe and visible to every member." · 3 trust points with gold icons: "Contribute with M-Pesa. Everyone sees it instantly." / "No money leaves without all three officials." / "Your savings earn interest and stay yours."
- Bottom half (canvas): `primary lg` **Create an account** · `secondary lg` **Sign in** · caption "Licensed partners: M-Pesa by Safaricom" (only once true; until then omit).
- **Demo mode only:** collapsed row "Demo: sign in as someone ▾" under the buttons; expands to the persona list (avatar, name, role). Not shown in real builds (fixes audit 3.5).

## Sign up (`/signup`) — 3 steps with a top progress indicator "Step 1 of 3"
1. **Phone:** input "Phone number", placeholder `0712 345 678`, formatted as you type, numeric keyboard (`inputmode="tel"`). `primary lg` Send code. Link "Already have an account? Sign in".
2. **Code:** 6 separate 48 px boxes (one input with `autocomplete="one-time-code"`), auto-submit on 6 digits, "Sent to 0712 345 678 · Change". Resend link with 30 s countdown. Demo mode: hint "The code is in the demo SMS inbox" with a button to open it.
3. **Profile** (`/onboarding/profile`): full name, national ID ("Stored encrypted. Each ID can only be registered once." with lock icon), date of birth (three selects or `dd/mm/yyyy` field, never US order), email optional. Consents as 48 px rows with 24 px checkboxes; links open in a sheet, not a new tab.
4. **PIN** (`/onboarding/pin`): 4 large dots, on-screen numeric keypad (72 px keys) on mobile; confirm step; error "The PINs do not match." shakes the dots (reduced motion: no shake).

## Sign in (`/signin`)
"Welcome back" · phone · PIN (dots + keypad on mobile, input on desktop) · `primary lg` Sign in · "Forgot PIN?" ghost (**[API]** if not supported, omit). Wrong PIN: inline neg message with attempts left if the API returns it.

## Verify identity (`/verify`)
- Explains why first: "We check your ID to keep every group safe. It takes a few seconds."
- Two capture cards (Front of ID, Selfie) with dashed outline, camera icon, then thumbnail + "Retake".
- `primary lg` Submit for verification.
- States as a single status card: Checking (spinner, "You can leave this page — we'll notify you.") · Verified (pos, "You're verified", `primary` Go to groups) · With our review team (gold) · Declined (neg, reason, support number, Try again).

## Desktop
Split screen: left 45% indigo panel with headline and trust points, right 55% the form (max 420 px). No sidebar.

## Acceptance checks
- U1 Phone keyboard is numeric; input accepts `0712345678`, `0712 345 678`, `+254712345678`.
- U2 OTP field supports Android SMS autofill (`autocomplete="one-time-code"`).
- U3 No date shown or entered in `mm/dd/yyyy`.
- U4 Persona list appears only with `DEMO_MODE`, collapsed by default.
- U5 Demo §6: sign up with any 07xx number end to end at 360 px without zooming or horizontal scrolling; ID ending 000 shows the review/declined path.
