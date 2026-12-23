# Wallet tab, Add money and Withdraw (SCRUM-104)

**Owner decision, 13 Dec 2026:** there are no personal savings. A member's own money is **My wallet**: loaded from **M-Pesa or a bank** and withdrawn back to **M-Pesa or a bank**. The balance shows as the **wallet card** (`../system.md` → Wallet card). The nav item **Money** becomes **Wallet**.

Mock-ups: `../mockups/wallet-home.html` (Home), `../mockups/wallet-tab.html` (this tab) and `../mockups/journey-7-wallet.html` (card states and both sheets); screenshots in `../mockups/screenshots/`.

## 1. Wallet tab (`/wallet`; `/money`, `/savings` and `/loans` redirect here, with `/loans` going to the Loans list)

Mobile, top to bottom:
1. Title **Wallet**.
2. **Wallet card** (shown / hidden / skeleton / error / unverified, as in `system.md`).
3. **Add money** (primary) · **Withdraw** (secondary), 48 px.
4. **On hold** line (only when there's a pending withdrawal; the card's big number already shows the **available** amount, see `system.md` → Wallet card): a gold chip "**KES 300 on hold** · withdrawal to M-Pesa in progress" → opens that transaction.
5. **Wallet details** (a card with two rows, 56 px each):
   - **Wallet number:** the full number grouped in 4s (`2048 1937 4821`) + **Copy** (toast "Wallet number copied"). Caption: "Use this as the reference when you add money from a bank."
   - **Loans:** "You owe **KES 10,352.91** · next KES 1,725.48 on 9 Jan" (or "No loans"), with a chevron to the Loans list (group loans now; peer loans later). **This is how Loans stay one tap away** from the Wallet tab.
6. **Transactions:**
   - The header row: "Transactions" + ghost **Statement** (sheet: month, then PDF or CSV).
   - Filter row: chips **All · Money in · Money out** + a month chip ("December 2026 ▾", month sheet, last 12 months).
   - Rows grouped by day. Each row: a 40 px tinted icon, a title, the caption `type · time`, and the amount right-aligned (`+KES` in pos-700 for money in, `−KES` in ink for money out, ink-3 for pending).
     - Titles: "M-Pesa deposit", "Bank deposit", "Withdrawal to M-Pesa", "Withdrawal to bank", "Umoja Women Chama" (contribution), "Payout from Umoja Women Chama", "Loan from Umoja Women Chama", "Loan repayment".
     - Status chips under the caption: "Pending" (gold), "Failed · money returned" (neg).
   - Tap a row → the **transaction detail sheet**: amount, type, status, date and time, the M-Pesa receipt or bank reference, our reference, any fee, and "Need help with this? **Contact support**".
   - "Load more" at the end (secondary, 48 px).

**Layout note:** use `grid-cols-[minmax(0,1fr)]` on mobile (and `minmax(0,…)` on desktop columns). Otherwise the horizontally scrolling filter chips push the column wider than the screen at 360 px; this was caught in the mock-up.

**Desktop:** two columns. Left (440 px): the card, actions, on-hold line, wallet details. Right: transactions with the filters as a sticky header.

**States:** the card has its own states. Transactions: skeleton (5 rows) · empty "**No transactions yet**" / "Add money from M-Pesa or your bank to get started." + **Add money** · filtered-empty "No money out in November." · error "We couldn't load your transactions" + Try again. Wallet details error: an inline row error with Try again.

## 2. Add money sheet

Opened from **Add money** (Home or Wallet tab). Title "**Add money**", caption "To My wallet". A segmented control at the top: **M-Pesa | Bank** (M-Pesa selected by default).

### M-Pesa
- **Amount:** formats as you type; chips KES 500 · 1,000 · 5,000. Minimum and maximum from config (**TBC by owner**; M-Pesa's own limits apply). The message under the field states any limit that's hit.
- A phone icon + "M-Pesa prompt to **0712 345 678**" (the registered number).
- `mpesa` button: **Pay KES 1,000 with M-Pesa**.
- Then the **same states as Contribute** (`contribute.md`):
  - "Check your phone" (with the demo phone in demo mode)
  - **Added**: "KES 1,000 added to My wallet", with the M-Pesa receipt and time
  - **Not completed**: the reason, "**No money was taken**", and M-Pesa Try again
  - **Still waiting**: after 2 minutes
- The balance changes **only after M-Pesa confirms**, and a repeated confirmation credits once (an API rule; the UI never adds money optimistically).

### Bank
An info card: "**Pay from your bank app, internet banking or a branch** to:". Then rows, each a label on the left and the value on the right with a 44 px **Copy** button:

| Label | Value |
|---|---|
| Bank | **TBC by owner** (partner bank) |
| Account name | **TBC by owner** (e.g. the client-funds account) |
| Account number | **TBC by owner** |
| Branch / SWIFT | only if the partner needs it |
| **Reference** | **your wallet number `2048 1937 4821`** (gold-50 row, "Required" chip) |

- Under it: "**Always use your wallet number as the reference**, or we can't match your money to your wallet. Transfers usually arrive within **TBC** (bank working hours). We'll send you an SMS when it lands."
- Buttons: **Copy all details** (primary) · **Share** (secondary, opens the phone's share sheet).
- **Demo mode only:** a dashed panel "Demo: simulate a bank deposit": amount + **Simulate deposit** (credits once, then shows the success state with "Bank deposit · ref 2048…").
- Arrived (in-app notification and SMS): "KES 2,000 from your bank is now in My wallet."

## 3. Withdraw sheet

Title "**Withdraw**", caption "From My wallet · Available **KES 12,500**". A segmented control: **M-Pesa | Bank**.

### Step 1: where to
- **M-Pesa:** a fixed row, "To your M-Pesa **0712 345 678**", with the caption "Withdrawals go only to your own registered number." (not editable).
- **Bank:**
  - Saved accounts as radio rows, 56 px: bank name, account name, `•••• 6789`.
  - **+ Add a bank account** opens a form:
    - **Bank:** a searchable list of Kenyan banks, as text only (no logos)
    - **Account name:** prefilled with your name; the rule that it must match the wallet holder is **TBC by owner**
    - **Account number:** digits only, length checked per bank where known
    - **Save this account** toggle, on by default
  - Remove a saved account via the row's ⋮.

### Step 2: how much
- Amount (formats as you type), with **Max** (fills the available balance, less any fee) as a ghost chip.
- Limits line (from config): "Min KES 10 · up to KES **[per transaction]** · **KES [left] left today**". Per-transaction and daily maximums are **config values, TBC by owner**.
- Errors under the field:
  - "The minimum is KES 10."
  - "You have KES 12,500 in your wallet."
  - "The most you can withdraw at once is KES …"
  - "You can withdraw KES … more today."
- A fee line: "Fee **Free**" or "Fee KES 33 · You'll receive **KES 967**". The fee schedule is **TBC by owner**; it's always shown before confirming.

### Step 3: check and confirm
- A review card:
  - "Withdraw **KES 300**"
  - To: M-Pesa 0712 ••• 678 / Bank name · •••• 6789
  - Fee
  - You'll receive
  - Arrives: M-Pesa "usually within a minute"; bank **TBC**
- **Withdraw KES 300** opens the **passcode keypad sheet** ("Enter your passcode to withdraw KES 300"), or biometrics if turned on.
  - Wrong passcode: "That passcode isn't right. 2 tries left." (the lockout rules are in `signin.md`)

### Step 4: result
- **Pending:**
  - The heading: "**Sending KES 300 to M-Pesa…**"
  - "KES 300 is on hold in your wallet until M-Pesa confirms. You can close this; we'll notify you."
  - The wallet card's balance drops at once (the money is held), and the on-hold line appears on the Wallet tab.
- **Success:**
  - A green check, "**KES 300 sent to your M-Pesa**"
  - A receipt card: amount, to, the M-Pesa receipt / bank reference, our reference, date and time, fee, new balance
  - **Done** · ghost **Share receipt**
- **Failed:**
  - A neg circle, "**Withdrawal didn't go through**"
  - The reason in plain words ("M-Pesa couldn't complete the payment: the receiving number isn't active.")
  - A pos chip: "**KES 300 is back in your wallet**"
  - **Try again** · ghost **Contact support**

## Removed: personal savings (SCRUM-104 §1)

Remove from member screens:
- the savings hero and the "Earning 7%" chip
- savings accounts and products, and Open account
- the savings statement and interest/withholding-tax lines
- the Savings tab

`screens/savings.md` is **superseded** for members. Interest and withholding tax may come back for **group** savings in the group-wallet phase. Ops and admin product screens are a separate decision (they're not member-facing).

## API needs (Integrations, SCRUM-104)

- `GET /api/wallet` → balance, available, held, wallet number (full and last 4), holder name. **[API] wallet number format TBC** (12 digits suggested, shown in groups of 4).
- `GET /api/wallet/transactions?direction=in|out&month=` with status and references; `GET /api/wallet/statement?month=&format=pdf|csv`.
- `POST /api/wallet/deposits/mpesa` (STK; credit only on a confirmed callback; idempotent).
- Bank pay-in details from config. Bank deposits matched by reference, behind a bank adapter (like `src/mpesa.ts`). Demo: `POST /api/demo/bank/credit`.
- `POST /api/wallet/withdrawals` `{ destination: mpesa | bank:{bankCode, accountName, accountNumber} | savedAccountId, amount, idempotencyKey }`, passcode-confirmed, `reserve()` until the result; failure releases the hold with a reason.
- Saved bank accounts: list, add and remove. A bank list endpoint.
- Config: deposit min/max, withdrawal min (KES 10), per-transaction and daily maximums, fees, bank arrival-time text.

## Acceptance checks (match SCRUM-104)

- WL1 The nav says **Wallet**; there's no savings on any member screen (AT1).
- WL2 M-Pesa: the balance is unchanged until confirmed, then rises by exactly the amount; a cancel shows "No money was taken" (AT2, AT3).
- WL3 The Bank tab shows every pay-in detail with Copy, and the reference is the wallet number; a simulated bank deposit credits once (AT4).
- WL4 Withdraw: available drops at once (on hold); success shows a receipt; failure shows the reason and "KES … is back in your wallet" (AT5).
- WL5 Above the balance, below KES 10, above the per-transaction or daily limit, or a wrong passcode: each refused with its own message (AT6).
- WL6 Transactions filter by in/out and month; Statement downloads the selected month; empty and error states differ.
- WL7 Loans are one tap from the Wallet tab (the Wallet details → Loans row).
- WL8 Everything works at 360 and 1366 with no horizontal scroll, 48 px targets and AA contrast (G1–G6).
