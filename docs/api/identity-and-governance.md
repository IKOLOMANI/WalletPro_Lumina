# API contract: sign-up, sign-in and group formation

For the web app. Owner request of 12 Dec. Part A (identity) and part B (group formation) ship
as separate pull requests. All bodies are JSON. Errors are `{ "error": { "code", "message" } }`;
`message` is written for members and can be shown as-is.

Money and group actions still need a verified KYC status (`403 KYC_REQUIRED`).

## A. Sign-up and sign-in

Matches `docs/design/screens/signup.md` and `signin.md`. "Passcode" is the member-facing word; the
API field stays `pin` (`passcode` is also accepted on sign-in).

### Where the member is: `step` and `signupStep`
Every onboarding response (and `GET /api/me`) returns both:
- `step`: the original screens: `profile` → `pin` → `kyc` → `done` (unchanged, so today's web app keeps working).
- `signupStep`: the redesigned sign-up: `email` → `name` → `id_check` → `passcode` → `biometrics` → `kyc` → `done`.
  Resume at this step after sign-in. Accounts that already have a passcode never go back to the steps before it.

### Sign-up (signup.md)
| Step | Call | Result |
|---|---|---|
| 1 Phone | `POST /api/auth/otp/request` `{ phone }` → `{ challengeId, expiresAt, resendInSeconds }`; `POST /api/auth/otp/verify` `{ challengeId, code }` | session cookie, `signupStep: "email"`. `409 ALREADY_REGISTERED` if the number has an account. |
| 2 Email | `POST /api/auth/email/request` `{ email }` → `{ sent, expiresAt, resendInSeconds }` | Emails a 6-digit code **and** a link `…/verify-email?token=…`. |
| | `POST /api/auth/email/verify` `{ code }` (signed in) **or** `{ email, code }` **or** `{ token }` (from the link page, no session needed) | `{ emailVerified: true, step?, signupStep? }` |
| 3 Name | `POST /api/auth/name` `{ firstName, surname, otherNames?, dateOfBirth: "YYYY-MM-DD", consents: { terms, privacy, kycProcessing, marketing } }` | `{ step, signupStep: "id_check" }`. Needs a verified email (`EMAIL_REQUIRED`). Names: letters, spaces, apostrophes, hyphens, 2–40 characters. 18+ (`UNDERAGE`). Changing names after a matched ID check clears the check. |
| 4 National ID | `POST /api/kyc/id-check` `{ nationalId }` (7–8 digits) | `{ result: "matched" \| "mismatch" \| "in_use" \| "pending", confirmedName?, step, signupStep }`. `confirmedName` ("WANJIKU KAMAU", from the member's own names) only when matched; nothing about the registered person is ever returned. `pending` = the register can't be reached; sign-up continues and the check finishes in the background. At most 5 checks per hour (`429 ID_CHECK_LIMIT`). |
| 5 Passcode | `POST /api/auth/pin` `{ pin }` | `{ step, signupStep: "biometrics" }`. `WEAK_PASSCODE` (message: "Choose a harder passcode…") for repeated or sequential digits, the easy list (same list as `apps/web/src/lib/passcode.ts`) and the birth year. Upgrades the session to full. |
| 6 Biometrics | passkey registration below, or `POST /api/auth/biometrics/skip` ("Not now") | `signupStep: "kyc"` |
| Photos | `POST /api/kyc/submit` *(unchanged, the `/verify` screen)* | |

Demo rules for the simulated ID register: IDs ending **999** don't match, IDs ending **555** give `pending`.

`POST /api/auth/profile` (names + ID + date of birth in one call; `fullName` or `firstName`/`surname`/`otherNames`) still works for the current screens.

### Email errors
`EMAIL_CODE_WRONG` (`details.attemptsLeft`), `EMAIL_CODE_EXPIRED` (15 minutes), `EMAIL_CODE_INVALID`, `EMAIL_CODE_LOCKED` (5 wrong), `EMAIL_LINK_INVALID`, `EMAIL_LINK_EXPIRED`, `429 EMAIL_COOLDOWN` (30 s, `details.retryInSeconds`), `EMAIL_TAKEN` (verified on another account). `POST /api/me/email` and `/api/me/email/verify` are aliases. Notifications are emailed only to verified addresses.

### Sign in (signin.md)
`POST /api/auth/login` `{ identifier, passcode }` → `{ step, signupStep }` and the session cookie.
- `identifier`: `0712345678`, `+254712345678`, `254…` or a **verified** email. `{ phone, pin }` still works.
- Wrong passcode: `401 BAD_CREDENTIALS`, `details: { attemptsLeft }` (4, 3, 2, 1).
- Fifth wrong: `423 PIN_LOCKED`, `details: { lockedUntil }` (15 minutes); the right passcode also waits.
- Unknown phone or email: **exactly the same** answers and lock (counted against the identifier).
- Email not verified yet, **with the right passcode**: `403 EMAIL_NOT_VERIFIED`, `details: { email, codeSent }`, a new code is emailed, no session. Verify with `{ email, code }`, then sign in again. A wrong passcode here gets the normal `BAD_CREDENTIALS`.

### Forgot passcode (signin.md B)
1. `POST /api/auth/passcode/reset/request` `{ identifier }` → `{ challengeId, channel: "sms" | "email", expiresAt, resendInSeconds }`. The same answer whether or not the account exists; only real accounts get a code. Resend after 30 s (`429`). At most **5 codes a day** per phone/email (`429 RESET_LIMIT`, `details.retryAt`); the fifth also warns the member by SMS.
2. `POST /api/auth/passcode/reset/verify` `{ challengeId, code }` → `{ resetToken }`. Errors: `RESET_CODE_WRONG` (`details.attemptsLeft`), `RESET_CODE_EXPIRED` (10 min), `RESET_CODE_LOCKED`, `RESET_CODE_INVALID`.
3. `POST /api/auth/passcode/reset/complete` `{ resetToken, pin }` → `{ ok }`.
   - `WEAK_PASSCODE` or `RESET_EXPIRED` on error.
   - On success it clears the lock and signs out every session; passkeys stay registered.
   - It also pauses **withdrawals for 24 hours** (`403 WITHDRAWAL_HOLD`, `details.holdUntil`) on `POST /api/wallet/withdraw` and `POST /api/savings/:id/withdraw`, and texts the member. Show the hold time on those screens.

### Profile → Security
- `POST /api/me/passcode` `{ currentPin, pin }` → `{ ok }`.
  - Errors: `PASSCODE_WRONG`, `SAME_PASSCODE`, `WEAK_PASSCODE`.
  - Other sessions end; this one stays.
- Passkeys:
  - `GET /api/me/passkeys` → `{ items: [{ id, name, created_at, last_used_at }] }`
  - `DELETE /api/me/passkeys/:id`
- Email: `GET /api/me` → `user.email`, `user.email_verified`; **Verify now** = step 2 above.

### Passkeys (biometric sign-in), with `@simplewebauthn/browser`
- **Register** (full session):
  1. `POST /api/auth/passkeys/register/options` → `{ challengeId, options }`.
  2. `startRegistration({ optionsJSON: options })`.
  3. `POST /api/auth/passkeys/register/verify` `{ challengeId, response, name? }` → `{ passkey, step, signupStep }`.
- **Sign in:**
  1. `POST /api/auth/passkeys/login/options` `{ identifier? }` → `{ challengeId, options }`. Without an identifier, the device offers any passkey for this site.
  2. `startAuthentication({ optionsJSON: options })`.
  3. `POST /api/auth/passkeys/login/verify` `{ challengeId, response }` → `{ step, signupStep }` and the cookie.
- **Lockout applies:** while passcode sign-in is locked, passkey sign-in answers `423 PIN_LOCKED` with `details.lockedUntil` too (no session). The sign-in screen should show that message instead of re-opening the device prompt.
- **Errors:** `401 PASSKEY_FAILED` ("We couldn't confirm it's you. Use your passcode."), `CHALLENGE_EXPIRED` (5 min, single use), `503 PASSKEYS_NOT_CONFIGURED` (outside demo mode until `WEBAUTHN_RP_ID`/`WEBAUTHN_ORIGINS` are set).
- The device must verify the user (face, fingerprint or device PIN).

### `GET /api/me`
`user` adds `first_name`, `surname`, `other_names`, `email_verified`, `id_check_status` (`matched`/`pending`/null), `biometrics_prompted`, `passkeys` (count); the response adds `signupStep`. `full_name` = first + other names + surname.

### Demo
- Personas sign in with phone + passcode **1357**. Wanjiku also signs in with `wanjiku@example.com`.
- `GET /api/demo/email?email=…` shows emailed codes and links, and `GET /api/demo/sms?phone=…` the SMS codes.
- Passkeys work on the demo site under whatever URL it has.

## B. Forming a group

1. `POST /api/groups` *(as before)*. The creator becomes a **member, not an official**. All three seats start vacant; status is `pending_officials`.
2. Members join by invitation *(unchanged)*. A chair election needs **at least 3 active members**.
3. **Elect the chair:** any member calls `POST /api/groups/:id/proposals` `{ "kind": "elect_chair", "candidateUserId": "<member id>" }`. A member may stand themselves.
   - Members vote with `POST /api/proposals/:id/vote` `{ inFavour }` *(unchanged)*, and the candidate may vote too.
   - Rules as for other votes: 50% quorum, simple majority, closes early once the outcome is certain, otherwise after 72 hours.
   - Only one chair election can be open at a time (`409 OPEN_PROPOSAL`).
   - Other errors: `CHAIR_FILLED`, `NEED_MEMBERS` (fewer than 3), `NOT_MEMBER`, `GROUP_ACTIVE`.
4. If the vote passes, the candidate's chair seat becomes `nominated`. They accept or decline with `POST /api/groups/:id/officials/respond` `{ "seat": "chairperson", "accept": true }`. Declining reopens the election.
5. **The chair nominates the Secretary and Treasurer:** `POST /api/groups/:id/officials/nominate` `{ seat: "secretary" | "treasurer", userId }`.
   - Errors:
     - `FORBIDDEN` (403): the caller isn't the accepted chair.
     - `CHAIR_IS_ELECTED`: the call nominated `chairperson`.
     - `ONE_SEAT_EACH`, `SEAT_TAKEN`.
   - The nominee accepts or declines with `officials/respond`. A declined seat goes back to vacant and the chair nominates again.
6. When all three seats are `accepted`, the group becomes `active` and everyone is notified *(unchanged)*.

`GET /api/groups/:id` adds `formation`:
```json
{ "stage": "electing_chair" | "chair_accepting" | "nominating_officials" | "active",
  "chairElection": { "proposalId": "...", "candidate": { "id": "...", "full_name": "..." },
                     "tally": { "eligible": 4, "yes": 2, "no": 0, "cast": 2 }, "closesAt": "...", "myVote": true | false | null } | null,
  "minMembersForElection": 3 }
```
`GET /api/groups/:id/proposals` lists chair elections with `kind: "elect_chair"`, `seat: "chairperson"` and the candidate in `replacement_user_id` / `replacement_name`.
