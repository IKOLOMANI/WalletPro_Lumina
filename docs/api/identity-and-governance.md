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

Matches `docs/design/screens/create-group.md`. Stages: **inviting → electing_chair → choosing_officials → active**.
Rules the owner hasn't decided yet are platform settings, with the design's suggested defaults:

| Setting | Default |
|---|---|
| `chair_nomination_hours` (nomination window) | 24 |
| `chair_election_founder_days` (then any member may start) | 7 |
| `chair_election_change_vote` | true |
| `chair_election_runoff_hours` (tie) | 24 |
| `official_nomination_hours` (Treasurer/Secretary offers expire) | 72 |

Voting window and quorum: `vote_ttl_hours` (72) and the proposal's `quorum_bps` (50%), as for other votes.

### 1. Create and invite
`POST /api/groups` `{ name, purpose, contributionAmount, contributionFrequency, dueDay? }`.
- `dueDay` is the day of the month (monthly) or 1 = Monday … 7 = Sunday (weekly).
- The creator is the **founder**: a member with no seat and no official powers (`members[].founder: true`).
- Invitations are unchanged.

### 2. Elect the Chair (proposal kind `elect_chair`)
- **Start:** `POST /api/groups/:id/elections/chair` → `{ election }`.
  - Who can start: the founder, or any member once the group is `chair_election_founder_days` old.
  - Needs ≥ 3 active members.
  - Errors: `NEED_MEMBERS` (the message says how many more), `CHAIR_FILLED`, `OPEN_PROPOSAL`, `GROUP_ACTIVE`, `403`.
- **Current election:** `GET /api/groups/:id/elections/chair` → `{ election | null }`. It's also in `GET /api/groups/:id` → `formation.chairElection`, and in Votes (`GET /api/groups/:id/proposals`, item `kind: "elect_chair"` with `election`).
- **Stand or nominate** (nominating phase): `POST /api/elections/:id/candidates` `{ userId }`. Your own id = standing (on the ballot at once); someone else's id = a nomination they must accept: `POST /api/elections/:id/candidates/respond` `{ accept }`. Errors: `NOMINATIONS_CLOSED`, `ALREADY_NOMINATED`, `NOT_NOMINATED`, `NOT_MEMBER`.
- **When the nomination window closes:** with no accepted candidates it reopens and members are notified; otherwise voting opens and unanswered nominations lapse.
- **Vote** (voting phase): `POST /api/elections/:id/vote` `{ candidateId }`.
  - One ballot per member per round; candidates and the founder vote too.
  - A member may change their vote until it closes (setting).
  - With a single candidate, `candidateId: null` means **No**.
  - Errors: `NOT_VOTING_YET`, `NOT_A_CANDIDATE`, `ALREADY_VOTED` (when changes are off), `VOTE_CLOSED`. The generic `/api/proposals/:id/vote` answers `USE_BALLOT`.
  - Confirm with the passcode on the screen, as for approvals.
- **Result:** it closes at the deadline, or as soon as everyone has voted.
  - The most votes wins if quorum was met.
  - **Tie:** one runoff between the tied candidates (round 2, everyone votes again, `chair_election_runoff_hours`). A second tie fails with `result.reason: "tie"`.
  - **No quorum:** `reason: "no_quorum"`. **Single candidate voted down:** `"rejected"`. After a failure the founder can start again.
  - **Winner:** the chair seat becomes `nominated`, and everyone is told "X was elected Chairperson of G (n of m votes)". The winner accepts or declines with `POST /api/groups/:id/officials/respond` `{ seat: "chairperson", accept }`. If they decline, the runner-up (with ≥ 1 vote) is offered the seat; if there is none, the seat reopens for a new election.

`election` object:
```json
{ "proposalId": "…", "status": "open | passed | failed", "phase": "nominating | voting", "round": 1,
  "nominationsCloseAt": "…", "closesAt": "… (voting only)",
  "candidates": [{ "id": "…", "full_name": "Grace Njeri", "standing": true, "nominated_by_name": null, "votes": 1 }],
  "tally": { "eligible": 3, "cast": 1, "quorumNeeded": 2, "no": 0 },
  "myVote": "<candidate id> | \"no\" | null", "myPendingNomination": { "nominatedBy": "Brian Mwangi" } | null,
  "result": { "winner": "…", "reason": "…", "ranking": [{ "id", "votes" }] } | null }
```
**Secret ballot:** no response ever says who voted for whom, other than your own `myVote`. While the election is **open** (every round, including a runoff) the response shows turnout only: `candidates[].votes` and `tally.no` are `null`, and `tally.cast`, `tally.eligible` and `tally.quorumNeeded` are filled in. Counts and `result` appear once the election has **closed**. (Running counts would reveal how people voted in a small group.)

### 3. Treasurer and Secretary
- Only the accepted **Chair** may nominate: `POST /api/groups/:id/officials/nominate` `{ seat: "treasurer" | "secretary", userId }`.
  - Errors: `403` for anyone else (including the founder), `CHAIR_IS_ELECTED` for the chairperson seat, `ONE_SEAT_EACH`, `SEAT_TAKEN`.
- The nominee is told "Wanjiku (Chairperson) nominated you as Treasurer of Umoja… The Treasurer approves every payout with the Chair and Secretary."
- Accept or decline: `POST /api/groups/:id/officials/respond` `{ seat, accept, reason? }`. A decline frees the seat and tells the Chair (with the reason).
- Withdraw: `POST /api/groups/:id/officials/withdraw` `{ seat }` (Chair only).
- Unanswered offers expire after `official_nomination_hours`, and the Chair is told.
- When all three seats are accepted the group becomes `active` and everyone is notified *(unchanged)*. Until then contributions and payouts answer `GROUP_NOT_ACTIVE`.
- While forming, `replace_official` proposals answer `GROUP_FORMING`. Later changes of officials use the existing member vote.

### `GET /api/groups/:id`
- Adds `group.due_day` and `members[].founder`.
- Adds `formation`:
```json
{ "stage": "inviting | electing_chair | choosing_officials | active", "founderId": "…",
  "minMembersForElection": 3, "membersNeeded": 0, "canStartElection": true, "chairElection": { … } | null }
```
- `group.status` keeps its values (`pending_officials` / `active`); use `formation.stage` for the stepper.

### Existing groups and demo data
- Existing groups keep their officials (no migration).
- In the demo, **Jamii Investment Club** is mid-election: Brian is the founder, Grace and Otieno are standing, and Otieno has voted. Umoja Women Chama is active as before.
