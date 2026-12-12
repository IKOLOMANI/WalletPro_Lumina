# API contract: sign-up, sign-in and group formation

For the web app. Owner request of 12 Dec. Part A (identity) and part B (group formation) ship
as separate pull requests. All bodies are JSON. Errors are `{ "error": { "code", "message" } }`;
`message` is written for members and can be shown as-is.

Money and group actions still need a verified KYC status (`403 KYC_REQUIRED`).

## A. Sign-up and sign-in

### Sign-up flow
1. `POST /api/auth/otp/request` `{ phone }` → `{ challengeId, expiresAt, resendInSeconds }` *(unchanged)*
2. `POST /api/auth/otp/verify` `{ challengeId, code }` → `{ step }`, sets the session cookie *(unchanged)*
3. `POST /api/auth/profile` *(registration session)*
   ```json
   { "firstName": "Wanjiku", "surname": "Kamau", "nationalId": "28451901",
     "dateOfBirth": "1990-05-14", "email": "wanjiku@example.com",
     "consents": { "terms": true, "privacy": true, "kycProcessing": true, "marketing": false } }
   ```
   → `{ step, emailVerification: { sent: true, expiresAt } | null }`
   - `email` is optional. When given, it is saved **unverified** and a 6-digit code is sent to it.
   - `fullName` is still accepted instead of `firstName` + `surname` (old clients), but new screens should send the two fields.
   - Errors: `UNDERAGE`, `DUPLICATE_NATIONAL_ID`, `EMAIL_TAKEN` (verified on another account).
4. `POST /api/auth/pin` `{ pin }`: the **4-digit passcode** *(unchanged)*. It rejects repeated digits and simple sequences.
5. KYC: `POST /api/kyc/submit` *(unchanged)*.

`step` is one of `profile` → `pin` → `kyc` → `done`. Email verification is not a blocking step: show a banner until `user.email_verified` is true.

### Email verification (any signed-in session, including registration)
- `POST /api/me/email` `{ email }` → `{ expiresAt, resendInSeconds }`. Sets or changes the address (unverified) and sends a new code. A new code cancels older ones. There is a 30 s cooldown (`429 EMAIL_COOLDOWN`).
- `POST /api/me/email/verify` `{ code }` → `{ emailVerified: true }`.
  - Errors: `EMAIL_CODE_WRONG` (message says how many attempts are left), `EMAIL_CODE_EXPIRED`, `EMAIL_CODE_INVALID`, `EMAIL_CODE_LOCKED` (after 5 wrong attempts; request a new code), `EMAIL_TAKEN`.
  - Codes expire after 15 minutes.

### Sign-in
- **Passcode:** `POST /api/auth/login` `{ identifier, pin }` → `{ step }` and the session cookie.
  - `identifier` is a Kenyan phone number (any common format) **or** an email address. Email only works once verified.
  - The old body `{ phone, pin }` still works.
  - Errors:
    - `401 BAD_CREDENTIALS`: the same message whether the account, email or passcode is wrong.
    - `423 PIN_LOCKED`: after 5 wrong passcodes, for 30 minutes.
- **Passkey (biometric):** uses `@simplewebauthn/browser`.
  1. `POST /api/auth/passkeys/login/options` `{ identifier? }` → `{ challengeId, options }`.
     - Without `identifier`, the browser offers any passkey saved for this site.
  2. `const response = await startAuthentication({ optionsJSON: options })`
  3. `POST /api/auth/passkeys/login/verify` `{ challengeId, response }` → `{ step }` and the session cookie.
     - Errors: `PASSKEY_FAILED` (401), `CHALLENGE_EXPIRED` (400; start again). Challenges last 5 minutes.

### Managing passkeys (full session)
- `POST /api/auth/passkeys/register/options` → `{ challengeId, options }`, then `startRegistration({ optionsJSON: options })`.
- `POST /api/auth/passkeys/register/verify` `{ challengeId, response, name? }` → `{ passkey: { id, name, created_at } }`.
  - `name` is a label like "Wanjiku's iPhone"; the default is "Passkey".
  - The device must verify the user (fingerprint, face or device PIN).
- `GET /api/me/passkeys` → `{ items: [{ id, name, created_at, last_used_at }] }`
- `DELETE /api/me/passkeys/:id` → `{ ok: true }`

### `GET /api/me`
`user` gains `first_name`, `surname`, `email_verified` (boolean) and `passkeys` (count). `full_name` stays as `first_name + ' ' + surname`.

### Demo
Personas still sign in with phone + PIN 1357 and the persona switcher. Passkeys work on `localhost` and on the configured site (`WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGINS`).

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
