# My wallet API (SCRUM-104)

A member's own money is **My wallet** (the existing `personal_wallet` ledger account). It is loaded
from M-Pesa or a bank and withdrawn to M-Pesa or a bank. There are no individual savings for members.

Withdrawals are paused for 24 hours after a passcode reset (`403 WITHDRAWAL_HOLD`).

Conventions:
- **Amounts:** every amount in a response is **integer cents** (`50000` = KES 500). Request amounts are **KES** numbers with at most 2 decimals, as elsewhere in the API.
- **Auth:** every route needs a signed-in user. Money actions (deposits, withdrawals) also need KYC `verified`; without it they return 403 `KYC_REQUIRED`.
- **Errors:** errors are `{ error: { code, message } }`. `message` is written for the member and can be shown as is.

## `GET /api/wallet`

```json
{
  "wallet": {
    "id": "uuid",
    "number": "7000048216",
    "maskedNumber": "•••• 8216",
    "holderName": "Wanjiku Kamau",
    "currency": "KES",
    "balance": 2000000,
    "held": 30000,
    "available": 1970000
  },
  "limits": {
    "minWithdrawal": 1000,
    "maxWithdrawal": 15000000,
    "maxWithdrawalPerDay": 30000000,
    "withdrawnToday": 30000
  },
  "pending": [ { "...": "withdrawal object, see below; only status=processing" } ]
}
```
- `number` is stable (10 digits, last digit is a Luhn check digit). It is also the bank pay-in reference.
- `held` is the total of withdrawals still in progress. `available = balance - held`.
- `withdrawnToday` counts withdrawals that are processing or succeeded today (Nairobi time).

## Add money

### `POST /api/wallet/deposits/mpesa` (KYC)
Request: `{ "amount": 500, "phone": "0712345678" }`. `phone` is optional and defaults to the member's own number. Min KES 10, max KES 250,000, whole shillings.

Response:
```json
{ "checkout": { "id": "uuid", "checkout_request_id": "ws_CO_…", "amount": 50000, "phone": "+254712345678", "status": "pending", "created_at": "…" },
  "message": "Check your phone 0712… and enter your M-Pesa PIN to add KES 500." }
```
- Poll `GET /api/mpesa/stk/:checkoutRequestId` (existing route). `status` goes from `pending` to `succeeded` or `failed`, with `result_desc`. On `failed`, show "No money was taken".
- The balance changes only once M-Pesa confirms. A repeated callback credits once.
- **Demo mode:** the simulated phone is the existing `POST /api/demo/mpesa/:checkoutRequestId` with `{ "outcome": "success" | "cancelled" | "insufficient" }`.

### `GET /api/wallet/deposits/bank`
```json
{ "bankName": "Example Bank", "accountName": "Example Client Funds", "accountNumber": "1234567890",
  "branch": null, "swift": null, "reference": "7000048216",
  "note": "Use your wallet number as the reference. Money usually arrives within 1 working day." }
```
There are **no built-in real bank details**; the partner bank is not chosen yet. The values come only from config:
`BANK_PAYIN_BANK_NAME`, `BANK_PAYIN_ACCOUNT_NAME` and `BANK_PAYIN_ACCOUNT_NUMBER` (all three required), plus optional
`BANK_PAYIN_BRANCH` and `BANK_PAYIN_SWIFT` (`null` when unset). `reference` is the member's wallet number.

- **Not configured, demo mode off:** `503` with code `bank_deposits_unavailable` ("Bank deposits aren't available yet. Add
  money with M-Pesa for now."). The bank credit callback refuses with the same error and credits nothing. The server logs a
  warning at startup. The web Bank tab shows the message.
- **Demo mode, nothing configured:** obviously fake details ("Demo Bank (not real)", account number `DEMO-000-000`).

### Demo: `POST /api/demo/bank/credit` (DEMO_MODE only, signed-in user)
Request: `{ "amount": 2000 }`. Simulates an incoming bank transfer to the caller's wallet.

Response: `{ "status": "credited", "transactionRef": "BNK…", "amount": 200000 }`. The money is credited once, through the same path as a real bank callback.

### Bank partner callback: `POST /api/bank/credits/callback?key=…` (partner only)
Request: `{ "transactionRef": "…", "reference": "<wallet number>", "amount": 2000, "payerName": "…", "paidAt": "ISO" }`. It is idempotent on `transactionRef`. If the reference matches no wallet, the credit is recorded as `unmatched` for operations and nothing is credited.

## Withdraw

### `POST /api/wallet/withdraw` (KYC)
Request:
```json
{ "amount": 300, "passcode": "1357", "method": "mpesa" }
{ "amount": 300, "passcode": "1357", "method": "bank",
  "bank": { "bankCode": "68", "accountName": "Wanjiku Kamau", "accountNumber": "0123456789" } }
```
Optional `clientRef` (string, up to 64 chars): a retry with the same `clientRef` returns the original withdrawal instead of creating a new one.

M-Pesa always goes to the member's own registered number.

Response (200):
```json
{ "withdrawal": { "id": "uuid", "ref": "WD7K2…", "method": "mpesa", "destination": "+254712…333", "amount": 30000,
                  "status": "processing", "receipt": null, "failureReason": null, "createdAt": "…", "completedAt": null },
  "message": "KES 300 is on its way to +254712…333." }
```
- The amount is held at once, so `available` drops. On success the hold becomes the debit and `receipt` is set. On failure the hold is released, so the money is back, and `failureReason` is set. The member is notified either way.
- Poll `GET /api/wallet/withdrawals/:id` for the same `withdrawal` object.

Refusals (HTTP status and `code`):
| Case | Status / code |
|---|---|
| Below KES 10 or above max per transaction (validation) | 400 `VALIDATION` / 400 `LIMIT_EXCEEDED` |
| Above the daily limit | 409 `DAILY_LIMIT` |
| More than the available balance | 409 `INSUFFICIENT_FUNDS` (message shows the available amount) |
| Wrong passcode | 403 `WRONG_PASSCODE` (message says how many tries are left) |
| Too many wrong passcodes | 423 `PASSCODE_LOCKED` (same lock as sign-in, 30 minutes) |
| Bank details missing or invalid | 400 `VALIDATION` |

Demo failure rules (simulator only):
- An M-Pesa number ending in 999 fails with "Recipient number is not registered for M-Pesa".
- A bank account number ending in 000 fails with "Bank rejected: account number not found".

### `GET /api/wallet/withdrawals/:id`
Returns `{ "withdrawal": { … } }`. Only the owner can read it; anyone else gets 404.

## History and statement

### `GET /api/wallet/transactions?direction=in|out&month=YYYY-MM&before=<cursor>`
```json
{ "items": [ { "cursor": 123, "id": "txn uuid", "kind": "wallet_deposit", "description": "Added from M-Pesa", "external_ref": "TLK…",
               "created_at": "…", "amount": 50000, "direction": "in", "reverses_id": null,
               "account_name": "Wanjiku Kamau wallet", "account_kind": "personal_wallet" } ],
  "nextCursor": 98 }
```
- Covers wallet entries only, newest first, in pages of 25.
- `amount` is signed (+ in, − out).
- Withdrawals still in progress are not in this list yet. They are in `GET /api/wallet` → `pending`.

### `GET /api/wallet/statement?month=YYYY-MM&format=json|csv|pdf`
- `json` returns `{ "month", "opening", "closing", "totalIn", "totalOut", "lines": [ … same item shape … ] }`.
- `csv` and `pdf` download with `content-disposition: attachment`.

## Savings (members)
- `POST /api/savings/open` returns 403 `SAVINGS_UNAVAILABLE` for members, and `GET /api/savings` lists no products.
- This is controlled by the platform setting `member_savings_enabled`, which defaults to off. Savings remain for groups in the next phase.
