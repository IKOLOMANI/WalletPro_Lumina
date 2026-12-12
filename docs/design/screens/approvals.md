# Approvals and request detail

**Goal:** an official can see what needs their decision, understand it fully (amount, recipient, why, who already approved), and approve or reject without any chance of a mis-tap.
Mock-up: `../mockups/approvals.html` · screenshots `approvals-m/-s/-d.png` (Otieno).

## Approvals list (`/approvals`)
1. Title "Approvals" + one line "Money leaves a group only when all three officials approve."
2. Filter chips: **Needs you · N** (default) · Waiting (I approved, others haven't) · Done (last 30 days: completed, rejected, expired, failed).
3. Cards, newest expiry first. Covers outflow requests (payouts, loan releases, pot withdrawals).
4. Desktop: list left (1.1fr), "What happens next" panel right (for the selected/first card); clicking a card on desktop selects it, on mobile opens the detail page.

## Request card / detail (`/requests/:id`)
- **Banner** (gold-50): clock "Expires in 2 days" (< 12 h: "Expires in 5 hours", neg-700 text) · group name right.
- Kind (14, ink-3): "M-Pesa payout" / "Bank payout" / "Loan release" / "Pot withdrawal".
- Amount `money-lg`. Recipient line: "to 0700 ••• 003" or "to Brian Mwangi (loan)" or bank short form.
- Purpose quote in a sunken box + caption "Requested by Wanjiku Kamau · 9 Dec, 14:31".
- **Seat trail** (vertical, see system.md): full names, role, status with time. Never truncated.
- Actions (only when it's my turn): `primary lg` **Approve KES 8,000** · `danger-ghost` **Reject…**
  - Approve → button spinner → success note replaces buttons: "You approved. Waiting for Amina." / third approval: "Third approval — the money is on its way." then status animates to **Sending** → **Completed** (pos badge) or **Failed** (neg, reason, "KES 8,000 is back in the group wallet").
  - Reject… → confirm sheet: title "Reject this payout?", required reason (textarea, min 5 chars), `danger` **Reject payout** · ghost Keep it. Explain: "The KES 8,000 hold is released straight away. Every member sees your reason."
- Not my turn / already decided: no buttons; note "You approved · 9 Dec, 14:31" (pos-50) or "Only officials can approve" (sunken).
- "What happens next" (desktop side panel; mobile: collapsible section under the card): 3 numbered steps written for the current state.

## Copy
- Empty, official: "You're all caught up" / "New payout and loan requests will appear here." (fixes audit 2.21)
- Empty, not an official: "Approvals are for group officials" / "When you're elected Chairperson, Treasurer or Secretary, requests you need to approve appear here."

## Acceptance checks
- A1 At 360 px all three officials' full names are readable (no ellipsis).
- A2 Approve is the only filled button; Reject is a text button and always needs the confirm sheet with a reason.
- A3 After approving, the trail updates without reload and the Approvals badge count drops by one.
- A4 Expiry banner turns red-text when under 12 hours; expired requests show the "Expired" badge and no actions.
- A5 Demo §2: Otieno approves (2 of 3), Amina approves → "Third approval — the money is on its way" → Completed within a few seconds.
- A6 Failure case (payout to 0711 000 999) shows Failed with the reason and that the money returned to the wallet.
