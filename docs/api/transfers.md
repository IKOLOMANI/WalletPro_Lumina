# Send money API (SCRUM-98 person, SCRUM-99 group)

Pay another registered member, or a group, from one of your wallets. Amounts are integer cents. All routes need
sign-in and KYC. Sending is one `post()`: debit the sender's wallet, credit the recipient's **Main** wallet (or the
group wallet / pot). Builds on `docs/api/wallets.md`.

## Limits (config, not final: owner and legal to confirm)
- Minimum **KES 10**. `TRANSFER_MAX_KES` (default **70,000**) per transfer. `TRANSFER_DAILY_MAX_KES` (default **150,000**) per day across all wallets and recipients, counted in Nairobi time.
- Fees: **none** in Phase 1.
- A passcode reset pauses sending for 24 h (`403 WITHDRAWAL_HOLD`).

## Routes
| Route | Notes |
|---|---|
| `GET /api/people/search?q=` | A full phone number (`0712…`, `+254…`): finds any active member, `{ people: [{ id, name, shortName, initials, maskedPhone, canReceive }] }`. Not registered: `{ people: [], notRegistered, message: "This number isn't on WalletPro yet." }`. Otherwise (≥ 2 characters): name search, only **verified members who share an active group with you**. Never returns the full phone number. |
| `GET /api/people/recent` | The last 5 people you sent to. |
| `GET /api/transfers/limits` | `{ minTransfer, maxTransfer, maxPerDay, sentToday, leftToday }`. |
| `POST /api/transfers` | See below. |
| `GET /api/transfers/:id` | The receipt, for the sender or the recipient: `{ transfer: { id, ref, amount, note, createdAt, direction: "out"\|"in", counterparty, group } }`. Anyone else: 404. |

### `POST /api/transfers`
```json
{ "toUserId": "…" | "toPhone": "0712 345 678" | "toGroupId": "…",
  "purpose": "contribution" | "pot" | "other",   // groups only (default contribution)
  "potId": "…",                                  // purpose "pot"
  "amount": 500, "fromWalletId": "…",            // KES; wallet defaults to Main
  "note": "School shoes",                        // ≤ 60 characters; required for purpose "other"
  "passcode": "2580", "idempotencyKey": "tap-7f3a9c21" }   // key: 8–64 characters
```
Choose exactly one of `toUserId`, `toPhone`, `toGroupId`. Result: `{ transfer: { id, ref, amount, note, to: { type: "person"|"group", … }, fromWallet: { id, name, balanceAfter } }, duplicate, message }`.
`ref` is the reference (e.g. `WP7K2Q9XA`) shown on the receipt, in both notifications and in history (`external_ref`).

A retry with the same `idempotencyKey` returns the original transfer with `duplicate: true` and sends nothing.

Errors: `NOT_REGISTERED` 404 ("This number isn't on WalletPro yet."), `SELF_TRANSFER` 400, `RECIPIENT_NOT_VERIFIED` 409,
`LIMIT_EXCEEDED` 400, `DAILY_LIMIT` 409 (says how much is left), `INSUFFICIENT_FUNDS` 409 (balance minus holds),
`WRONG_PASSCODE` 403 / `PASSCODE_LOCKED` 423 (same lock as sign-in), `GROUP_NOT_ACTIVE` 409, 404 for a group you aren't an
active member of (no passcode try is used), `KYC_REQUIRED` 403, `WITHDRAWAL_HOLD` 403.

## Notifications
Person: the recipient gets "X sent you KES N" and the sender "You sent KES N to X", both in-app and SMS, with the reference.
Group: every member is notified, as for contributions. A group payment is a normal `contribution` posting whose
description says "(from wallet)", so it shows in the group Activity tab and counts toward the contribution status.

## Not in this PR
Paying with M-Pesa from this flow keeps using `POST /api/groups/:id/contributions`. Reversing a mistaken transfer, and
inviting unregistered numbers, are TBC by the owner.
