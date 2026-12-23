# Group account number API (SCRUM-105)

Every group has a unique, permanent account number, assigned when the group is created.

## Format
`GRP-482913-1`: the prefix `GRP`, **six random digits** (100000–999999, from a cryptographic source, so not a counter and not guessable), and a **Luhn check digit**
(the same rule as the personal wallet number). Regex: `^GRP-[0-9]{6}-[0-9]$`. The check digit catches a mistyped digit or two swapped neighbours.
People may type it as `grp 482913 1`, `GRP-482913-1` or `4829131`; the server accepts all of them and returns the canonical form.

## Guarantees
- Assigned by the database at the moment the group row is created (default `next_group_account_number()`), including groups still forming.
- **Unique** (database unique constraint). New numbers are drawn at random and retried on a clash, so creating groups at the same time is safe.
- **Permanent and never reused:** a trigger rejects any change to the number, and groups cannot be deleted, so a number is never reissued.
- Existing groups were **backfilled** by migration V022; re-running it changes nothing.
- **Members only.** It is returned only where the caller is an active member (`GET /api/groups/:id`, `GET /api/groups` for the caller's own groups). It is never in invitations, public data or search.

## Routes
| Route | Notes |
|---|---|
| `GET /api/groups/:id` | `group.account_number` (404 for non-members, as before) |
| `GET /api/groups` | each of my groups has `account_number` |
| `GET /api/groups/lookup?accountNumber=` | Resolve a typed number to one of **my** groups: `{ group: { id, name, status, accountNumber } }`. `400 INVALID_GROUP_NUMBER` for a wrong format or check digit ("That group account number isn't right…"). `404 GROUP_NOT_FOUND` for a number that is unknown **or** belongs to a group you are not in (the same answer, so it reveals nothing). |
| `POST /api/transfers` | accepts `toGroupAccountNumber` instead of `toGroupId` (exactly one target). Same rules, limits, passcode and idempotency as paying a group; a bad number is refused **before** the passcode. The result's `to` includes `accountNumber`. |
| `GET /api/groups/:id/payin` | Members only. The bank pay-in details (same source as wallets, `docs/api/my-wallet.md`) as `{ bankName, accountName, accountNumber, branch, swift, reference, note, groupName, groupAccountNumber }`. **`accountNumber` is the bank's account number** (from `BANK_PAYIN_ACCOUNT_NUMBER`, or the fake demo one); the group's own number is `reference` and `groupAccountNumber`, and never replaces `accountNumber`. The `note` that says to use **the group account number** as the reference (not the wallet number). `503 bank_deposits_unavailable` when no bank account is configured. |

## Bank pay-ins
A bank transfer whose reference is a valid group account number (any common typing) credits that **active** group's wallet: one `post()` (`BANK_FLOAT` → group wallet, kind `contribution`) with the bank's transaction reference as the idempotency key, so a repeat credits once. A mistyped number, or a group that is not active yet, is kept as `unmatched` for operations and nothing is credited. The credit is not tied to a member, so it counts toward the group wallet but not toward any one member's contribution status.

## Not included
M-Pesa pay-ins by account number (there is no inbound paybill route yet). Money rules are unchanged: no new money path, everything through `post()` with an idempotency key.
