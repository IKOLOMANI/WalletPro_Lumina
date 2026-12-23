> **SUPERSEDED for members (owner decision 13 Dec 2026, SCRUM-104):** there are no personal savings. Members have **My wallet** instead; see [wallet.md](wallet.md). Savings come back only for **groups**, in the group-wallet phase. Kept for reference.

# Money (savings, wallet, loans) and statement

**Goal:** "my own money" in one place: how much I've saved, what it earns, and the cash that groups and loans sent me.
Route `/money` with segmented control **Savings · Loans** (Loans = loans.md). `/savings` redirects to `/money`.

## Savings tab
1. **Hero** (indigo): "My savings" `money-xl` (sum of accounts) · chip "+KES 116.44 interest earned this year" (net, pos on indigo = gold-300 text) · `accent` **Save** · `on-dark` **Withdraw**.
2. **Wallet row** (only if balance > 0, or always when a withdrawal is in progress): card "My wallet · KES 2,500 · Money sent to you by groups and loans" + `secondary sm` **Withdraw to M-Pesa** · caption "Goes straight to your M-Pesa, no approvals needed."
3. **Accounts**: heading + ghost "Open account". Card per account:
   - Name (16/700) + rate badge "7% a year" (brand-50/brand-700). Locked products: gold badge "Locked until 9 Mar 2027".
   - `money-lg` balance.
   - One line instead of three uppercase stats: "Interest this month so far **KES 38.21** · paid on 1 Jan". Tax and paid-interest totals move to the statement.
   - Buttons: `mpesa sm` Save · `secondary sm` Withdraw (disabled with reason for locked) · ghost Statement.
4. **Recent**: 5 rows grouped by day.
- Empty (no accounts): illustration-free empty state "Start saving" + product cards (name, rate, "Save and withdraw any time." / "Locked for 90 days") each with `primary` Open.

## Save / Withdraw sheets
Same structure as contribute.md: amount prefilled (Save: blank with chips KES 500 / 1,000 / 5,000), `mpesa` "Save KES 1,000 with M-Pesa" / `primary` "Withdraw KES 1,000 to 0700 000 001". Withdraw shows "Available to withdraw KES 20,000" and blocks above it.

## Statement (`/savings/:id/statement`)
- Top: back · "Flexi Save statement" · month chip (month sheet, last 12 months; not a native `type=month` input).
- **Summary card**: Opening balance → Deposits (+) → Withdrawals (−) → Interest net (+) → Closing balance, as a vertical ledger with the closing balance bold. Below: "Interest for November: gross KES 120.00 · withholding tax 15% −KES 18.00 · **net credited KES 102.00**".
- Current month: note "Accrued so far KES 38.21. It's credited after the month ends, less 15% withholding tax."
- Transactions list grouped by day. Ghost **Download PDF** (if available).
- Empty month: "No transactions in November."

## Acceptance checks
- S1 No uppercase labels; at most one line of interest facts per account card.
- S2 `KES 0.00` never appears; interest amounts show 2 decimals only because they have cents.
- S3 Wallet row hidden when balance is 0 and nothing pending.
- S4 Demo §4.4: Wanjiku → Money → Flexi Save → Statement → previous month shows gross interest, 15% withholding tax and net credited, in that order.
- S5 Locked account's Withdraw is disabled and says until when.
