# Contribute (M-Pesa)

**Goal:** pay the monthly contribution in under 10 seconds, with total confidence that nothing is added until M-Pesa confirms.
Entry points: Group → **Contribute**; Home needs-you "Contribution due"; Pots → Contribute to a pot (same sheet, pot preselected).

## Flow
1. **Amount sheet**
   - Title "Contribute" (one line) · caption "Umoja Women Chama".
   - "To" segmented control when the group has pots: **Group wallet** | December party pot …
   - Amount input (`KES` prefix, 24/800), **prefilled with the agreed amount** (KES 5,000). Quick chips: agreed amount · double · "Other".
   - Info row: phone icon + "M-Pesa prompt to **0700 000 002**" + ghost "Change" (only if the API supports another payer number **[API]**, else no Change).
   - Pinned: `mpesa lg` **Pay KES 5,000 with M-Pesa** (amount in the label, updates live).
   - Validation inline: below minimum / above the maximum the API returns / empty.
2. **Waiting state** (same sheet, no navigation)
   - Large animated phone icon (pulse, reduced-motion: static) · "Check your phone" (18/700) · "Enter your M-Pesa PIN on 0700 000 002 to pay **KES 5,000** to WalletPro Lumina." · caption "Nothing is added until M-Pesa confirms." · `aria-live`.
   - Countdown text "Waiting… 0:45"; after 60 s: "Didn't get the prompt?" + `secondary` Try again + ghost Cancel.
   - **Demo mode only:** the simulated phone appears below, visually framed as a device and labelled "Demo phone". Keep it out of the flow on real builds.
3. **Result**
   - Success: pos-500 check circle, "KES 5,000 added to Umoja Women Chama", receipt "TK7TEUE7EY · 9 Dec, 14:33", note "Every member gets an SMS." `primary` Done. Group balance counts up behind the sheet.
   - Failed / cancelled / insufficient funds: neg circle, plain reason ("You cancelled on your phone." / "Your M-Pesa balance was too low."), "No money was taken." `mpesa` Try again · ghost Close.
   - Timeout (no callback after 2 min): gold clock, "We're still waiting for M-Pesa. If you paid, it will show here within a few minutes and you'll get an SMS." `primary` OK.

## Layout
Mobile: bottom sheet, max height 90%, pinned action. Desktop: centred dialog 480 px; demo phone sits to the right of the dialog in demo mode.

## Acceptance checks
- C1 Sheet title fits on one line at 360 px.
- C2 Amount is prefilled with the group's agreed contribution; the button label always shows the current amount.
- C3 The balance on the group screen doesn't change until the confirmation arrives (same as today), then animates.
- C4 Each outcome (success, cancel, insufficient, timeout) has its own message and a next action; "No money was taken" appears on every failure.
- C5 The demo phone never appears when `DEMO_MODE` is off.
- C6 Screen-reader users hear the waiting and result messages (aria-live).


---

## Update (SCRUM-102 follow-up): pay from My wallet or M-Pesa

Members now hold money in **My wallet** (and, with several wallets, in named wallets). The Contribute sheet lets them pay from a wallet **or** straight from M-Pesa. Same sheet, one new row.

### Amount step (the sheet in "1. Amount sheet" above, plus this)
- After the amount and chips, a **Pay with** group of two 56 px radio rows:
  1. **My wallet**: caption "Main · **KES 12,500** available". With several wallets, the row opens the wallet picker (a sheet listing each wallet with its balance, as in the switcher), and the caption names the chosen one: "School fees · KES 2,000 available".
  2. **M-Pesa**: caption "Prompt to **0712 345 678**".
- **Default:** My wallet (Main) when its available balance covers the amount; otherwise M-Pesa. Changing the amount re-checks this, but never changes a choice the member made by hand.
- **Not enough in the wallet:** the wallet row is disabled with the caption "You have KES 1,200. **Add money**" (the link opens Add money). It never allows an overdraft. Money on hold doesn't count (use *available*).
- **The button follows the choice:**
  - Wallet: `primary lg` "**Pay KES 5,000 from My wallet**" (indigo).
  - M-Pesa: `mpesa lg` "**Pay KES 5,000 with M-Pesa**" (green). Green stays M-Pesa-only.

### Paying from a wallet
- Opens the **passcode keypad sheet** ("Enter your passcode to pay KES 5,000 to Umoja Women Chama"), or biometrics if on. (No M-Pesa PIN is involved, so we confirm it's the member.)
- Result (instant, no waiting state):
  - **Paid:** a green check, "**KES 5,000 paid to Umoja Women Chama**", "From Main wallet · new balance KES 7,500", a reference and the time, **Done**. Every member gets the usual SMS and notification, and it counts towards "X of Y paid" (`payment-status.md`).
  - **Failed** (for example, the balance changed): "Payment didn't go through. No money was taken." with the reason and **Try again** / **Pay with M-Pesa instead**.
- Double taps and retries are safe: one payment per tap (idempotency key).

### Rules
- Only the member's own wallets can pay; never another member's.
- **Pots:** the same "Pay with" row appears on the pot contribution sheet.
- Peer **Send money** (`send-money.md`) already has the same "From" choice; keep the wording and the wallet picker identical.

### API needs
- `POST /api/groups/:id/contributions` accepts `{ amount, potId?, source: 'wallet', walletId, passcode, clientRef }` for a wallet payment (built this way), or `{ amount, potId? }` for an M-Pesa prompt. A wallet source posts a ledger transfer (member wallet → group wallet) with `post()`, requires passcode confirmation, and checks the *available* balance.

### Acceptance checks
- CW1 With enough balance, Contribute defaults to My wallet. With too little, the wallet row is disabled with the shortfall and an Add money link.
- CW2 The button label and colour follow the choice (indigo for wallet, green for M-Pesa). Green is never used for a wallet payment.
- CW3 A wallet payment needs the passcode (or biometrics), lands instantly, shows the receipt, reduces that wallet's balance by exactly the amount, and counts towards "X of Y paid".
- CW4 A failed wallet payment says "No money was taken" and offers Try again and Pay with M-Pesa instead.
