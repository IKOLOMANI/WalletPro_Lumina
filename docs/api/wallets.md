# Multiple personal wallets API (SCRUM-102)

Every member has one **Main** wallet and may add more (e.g. "School fees", "Rent"). Each wallet is its own
`personal_wallet` ledger account with its own 10-digit wallet number (also its bank pay-in reference).
Builds on `docs/api/my-wallet.md`. Amounts are integer cents. All routes need sign-in; money actions need KYC.

## Limits (config, not final: owner to confirm)
- `WALLETS_MAX_EXTRA` (default **5**): wallets a member may add on top of Main, so 6 in total. Shown as `limits.maxExtraWallets`.
- Names are 2–30 characters, unique per member (case-insensitive, open wallets only). "Main" is reserved.
- Moves between a member's own wallets: instant, **no fee** (none charged; owner to confirm), no passcode.

## Routes
| Route | Notes |
|---|---|
| `GET /api/wallets` | `{ total, wallets: [{ id, name, colour, isMain, number, maskedNumber, balance, held, available, target: {amount,date}\|null }], limits }`. Main first, then by creation. `total` = sum of balances. |
| `POST /api/wallets` (KYC) | `{ name, colour?, targetAmount?, targetDate? }` (KES amount, `YYYY-MM-DD`). Errors: `NAME_TAKEN` 409, `WALLET_LIMIT` 409, validation 400. |
| `PATCH /api/wallets/:id` | Any of `name, colour, targetAmount, targetDate` (`null` clears a target). Main can't be renamed (403). |
| `POST /api/wallets/:id/close` or `DELETE /api/wallets/:id` | Only at balance 0, no hold, no pending top-up: `WALLET_NOT_EMPTY`, `WALLET_HAS_HOLDS` (409). Main: 403. A closed wallet disappears from lists; its history stays. Bank money sent to a closed wallet's number lands in Main. |
| `POST /api/wallets/transfer` (KYC) | `{ fromWalletId?, toWalletId, amount, clientRef? }`. `fromWalletId` defaults to Main. One `post()` (`wallet_transfer`), key from `clientRef`: a retry returns `duplicate: true` and moves nothing. Errors: `INSUFFICIENT_FUNDS`, `SAME_WALLET`, 404 for a wallet that isn't yours. Returns the updated wallet list. |

## Choosing a wallet on existing routes
`walletId` (optional, default Main; 404 if not yours or closed) is accepted by:
- `GET /api/wallet`, `GET /api/wallet/deposits/bank`, `GET /api/wallet/transactions`, `GET /api/wallet/statement` (query)
- `POST /api/wallet/deposits/mpesa`, `POST /api/demo/bank/credit`, `POST /api/wallet/withdraw` (body)
- `POST /api/groups/:id/contributions` with `source: "wallet"`, `walletId?`, `passcode`, `clientRef?`: pays the group (or `potId`) **from that wallet** instead of M-Pesa. Debits only that wallet, never below its available balance. Retried `clientRef` pays once.

`GET /api/wallet` also returns `wallet.name` and `wallet.isMain`; statements return `walletName`.
The withdrawal limit per day spans all of a member's wallets. Loan arrears offset (demo setting) takes from Main.

## Not in this PR
Paying a person, or a loan, from a chosen wallet comes with SCRUM-98 / SCRUM-100: their routes take `walletId` too.
