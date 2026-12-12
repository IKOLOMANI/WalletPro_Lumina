# Loans (list, detail, borrow)

Lives under **Money → Loans** (`/money?tab=loans`, old `/loans` redirects). Borrow is reached from the group screen.

## Loans list
- Hero (only when the user has an active loan): "You owe" `money-xl` total outstanding · caption "Next payment KES 1,725 on 9 Jan" · `mpesa` **Repay** (opens repay sheet for the soonest loan).
- Cards per loan: group avatar + group name, purpose, status badge (Members voting · Awaiting release · Active · Overdue 30+ days · Repaid · Vote did not pass · Not released · Release expired), progress bar "KES 3,300 of 10,352.91 repaid", next due date.
- Empty: "No loans" · "Borrow from your group's pool. Members vote, and all three officials release the money." · `secondary` Go to groups.

## Loan detail (`/loans/:id`)
1. Back to group. Title "KES 10,000 loan" + status badge; caption purpose.
2. **Owed now** card: `money-lg` amount, "of KES 10,620 total" , progress bar, next payment line.
3. `mpesa lg` **Repay with M-Pesa** (amount sheet prefilled with the next instalment; chips: next instalment · full balance · other). Same waiting/result states as contribute.md.
4. Facts grid 2×2 (sentence-case labels, no uppercase): Rate "12% a year, reducing balance" · Term "6 months, from 9 Dec 2026" · Penalty "2% a month if late" · Savings offset "Agreed" / "Not agreed".
5. **Repayment schedule — mobile as a list, not a table** (fixes audit 1.4): each instalment row = "1 · 9 Jan 2027" left, total `KES 1,725.48` right (16/700); caption "Principal 1,625.48 · Interest 100.00"; status chip (Paid ✓ pos / Due soon gold / Overdue neg / Upcoming none). Desktop: real table with Principal, Interest, Penalty, Total, Status columns.
6. Payments history: list rows (M-Pesa receipt, "From savings (consented offset)" where applicable).
7. Pre-active states show a stepper instead of the schedule: Apply ✓ → Members vote (2 for, 0 against, ends 11 Dec) → Officials release (1 of 3) → Money sent. Links: "See the vote" / "See the release approvals".
- Overdue: neg banner at top "This loan is 34 days overdue. Penalties of KES 412 have been added." + Repay stays primary.

## Borrow (`/groups/:id/borrow`)
1. Title "Borrow from Umoja Women Chama"; caption "12% a year on the reducing balance, up to 12 months."
2. Amount input (large, KES prefix) · months **stepper** (− 3 +, 48 px buttons) or chips 3/6/9/12.
3. **Live quote card** (updates as you type, debounced): "You'd repay about **KES 1,725 a month**" · total interest · total to repay · first payment date.
4. **Eligibility checklist** with pos check / neg x per rule, using the API messages verbatim ("No other loan in this group", …) plus "Most you can borrow now: KES 88,500" from `lendable`. If any fails, the submit button is disabled and the failing rule is shown in neg-700 with what to change.
5. Purpose input (placeholder "e.g. Stock for my shop").
6. Consent row: 24 px checkbox in a sunken 56 px+ tappable row: "If this loan is more than 30 days overdue, take the overdue amount from my WalletPro savings." caption "Optional. Only used if you tick it."
7. `primary lg` **Send to members for a vote** · caption "Members have 72 hours to vote. Then all three officials release the money."

## Acceptance checks
- L1 Schedule never scrolls sideways at 360 px; each instalment's total is visible.
- L2 Amounts with cents show 2 decimals consistently within the schedule; whole amounts elsewhere have none.
- L3 Borrow KES 200,000 as Brian shows the 50%-of-free-balance rule failing with the exact limit, before submitting (demo §3.4).
- L4 Consent checkbox row is ≥ 48 px tall and toggles when tapping the text.
- L5 Grace (demo §4.3) sees the overdue banner, penalties, and the "From savings (consented offset)" payment.
