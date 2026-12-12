# Personal wallets (owner requirement: more than one personal wallet)

**Goal:** a member can keep money in separate personal wallets, for example "Main", "School fees" and "Rent", see each
balance, and move money between them. This is the "envelope" habit many people already keep with M-Pesa and cash.

## Concepts (as members see them)

- **Main wallet:** always exists and can't be deleted. Money sent to you, group payouts and peer-loan money arrive here unless you choose another wallet.
- **Other wallets:** created by the member, each with a name, a colour or icon, and an optional **target** (e.g. KES 30,000 by 15 Jan).
- **Savings accounts** (interest-earning, under Money → Savings) are **not** wallets and keep their own rules. Wallets don't earn interest unless the owner decides otherwise.
- **All wallets total** = the sum of personal wallet balances. It doesn't include savings accounts or group wallets.

## Screens

### Wallets list (`/wallets`; Home quick action "Wallets"; Money tab gets a third segment: Wallets | Savings | Loans)
- Header "My wallets" · caption "Total **KES 32,500**".
- A card per wallet: colour dot or icon, name, balance (`money-lg`), and the target progress bar if it has a target ("KES 12,000 of 30,000 · by 15 Jan"). Main is first and marked "Main".
- **+ New wallet** (secondary, full width) at the end.
- Tap a card to open the wallet detail.

### New wallet (sheet)
- Name (required, ≤ 24 chars, unique per member), colour (6 swatches from the palette), optional target amount and date.
- Primary **Create wallet**.
- Limit: up to **TBC by owner** wallets per member (suggest 10). Show "You can have up to N wallets" when reached.

### Wallet detail (`/wallets/:id`)
- **Hero:** the name, the balance and the target bar. Actions:
  - **Add money**: M-Pesa straight into this wallet
  - **Move**: between your own wallets
  - **Send**: from this wallet
  - **Withdraw**: to M-Pesa
- **Activity:** this wallet's movements only, grouped by day, with a month chip and **Statement** (PDF/CSV), as on the Group screen.
- ⋮ menu: Rename · Change colour · Edit target · **Close wallet**. Close only works when the balance is KES 0; otherwise: "Move the KES 4,500 out first." Main has no Close.

### Move money between my wallets (sheet)
- **From** and **To**: wallet pickers showing balances, with a swap button between them.
- Amount (formats as you type), with "Available KES 12,500" under it.
- **Move KES 2,000**. It's instant. Fee: **none expected; TBC by owner** (show any fee before confirming if one is introduced).
- No passcode needed (the money stays within the member's own wallets). Success toast: "Moved KES 2,000 to School fees."

## Rules shown in the UI (not new money rules)

- A wallet can't go below KES 0. Amounts above the balance are blocked with "You have KES 12,500 in Main."
- Every move between wallets is recorded in the ledger as a transfer between the member's own accounts and appears in both wallets' activity.

## States

Loading skeletons (3 wallet cards) · empty other-wallets state under Main: "Keep money aside for school fees, rent or a goal. **Create a wallet**" · errors per card.

## API needs

- **[API]** `wallets` per user: a ledger account per wallet, plus name, colour, target and order. `GET /api/wallets`, `POST /api/wallets`, `PATCH /api/wallets/:id`, `POST /api/wallets/:id/close`.
- **[API]** `POST /api/wallets/transfer` (from, to, amount, idempotency key) through `post()` in the ledger.
- **[API]** Deposits, withdrawals and incoming transfers take a `walletId` (default Main).
- **TBC by owner:** the maximum number of wallets; whether moves between wallets ever carry a fee.

## Acceptance checks

- W1 Main always exists, is listed first and can't be closed.
- W2 Creating, renaming and recolouring a wallet works. Names are unique per member.
- W3 Moving money updates both balances at once and shows in both activity lists. You can't move more than the balance.
- W4 The total equals the sum of the wallet balances shown.
- W5 A wallet can be closed only at KES 0.
