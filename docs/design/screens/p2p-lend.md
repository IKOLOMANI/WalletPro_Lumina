# Peer-to-peer lending: lend to a member on your own terms (owner requirement, 12 Dec 2026)

**Goal:** a member lends money from their wallet to another registered member, setting **their own rate and
period**. The borrower sees the full cost and accepts or declines. Repayments are tracked and reminded, and both
sides always see the same schedule.

> **Compliance:** WalletPro lends under the DCP licence via Lendbucks. **Every limit below (rate, period, amount,
> penalties, fees, who may lend or borrow) is TBC by owner after legal review.** The design shows limits from
> configuration and never hard-codes them. Values in examples are placeholders.

## Flow A: the lender makes an offer (Home → **Lend**)

1. **Who to:** the same people picker as `send-money.md` (Person only). The borrower must be a verified member.
2. **Your terms:**
   - **Amount** (formats as you type; from a chosen wallet, balance shown)
   - **Interest rate:** a percentage, entered per month or per year as **TBC by owner**. The input shows its allowed range from config: "Between **[min]%** and **[max]%** a month". A rate outside the range is blocked with that message.
   - **Repayment period:** chips for common periods plus "Custom". The allowed range comes from config: "**[min]** to **[max]** months".
   - **Repayments:** "One payment at the end" or "Monthly instalments" (**which methods are allowed is TBC by owner**).
   - **Late fee:** **TBC by owner**. Hidden until configured; if allowed, shown in full.
   - **Live quote card** (same component as group Borrow): "They'll repay **KES 10,600** in total: interest **KES 600**." Plus the schedule (date · amount), the total cost of credit, and the effective annual rate if the regulator requires it (**TBC by owner**).
3. **Review and send offer:** a summary card with the borrower's full registered name, amount, rate, period, schedule and total. Primary **Send loan offer**, confirmed with the passcode or biometrics.
   - The money is **held** in the lender's wallet (it shows "On hold for loan offer"). The offer expires after **TBC by owner** (suggest 72 hours, as other requests do). Declined or expired: the hold is released.
4. **Sent:** "Offer sent to Wanjiku Kamau. We'll tell you when they reply." The lender can **Withdraw offer** until it's accepted.

## Flow B: the borrower receives the offer

- Notification and SMS: "Otieno Ochieng offered you a KES 10,000 loan. Review before 15 Dec, 14:00."
- The **needs-you card** on Home opens the **Loan offer** screen:
  - Lender: name and avatar. Amount (`money-lg`). Rate, period and repayment type in plain words: "**5% a month for 2 months**, repaid monthly".
  - The schedule table (date · amount) and **total to repay**, the largest figure after the amount. "Total interest KES 1,000."
  - Any late fee, in full.
  - A consent checkbox row: "I've read the terms and agree to repay on these dates."
  - **Accept loan** (primary) · **Decline** (danger-ghost, optional reason) · ghost **Ask a question** (opens a note to the lender). Counter-offers: **TBC by owner**; not in v1.
- **Accept** → passcode/biometrics → the money moves from the lender's hold to the borrower's Main wallet. "KES 10,000 is in your Main wallet."

## After acceptance: both sides

- **Money → Loans** gets two sections: **Loans you took** (group and peer) and **Loans you gave** (peer).
- **Loan detail** (shared layout with group loans, `loans.md`): counterparty, amount, status chip (Active · Due soon · Overdue · Repaid), owed now, next payment, the schedule as a list with Paid / Due / Overdue chips, and payment history.
  - Borrower: **Repay** (from a wallet or M-Pesa), full or partial.
  - Lender: **Send reminder** (max once a day; sends a polite SMS + notification), and **Forgive remaining balance** (**TBC by owner**).
- **Reminders:** automatic notifications 3 days before, on the due date, and when overdue (**schedule TBC by owner**).
- **Overdue:** a neg banner on both sides: "1 payment overdue since 9 Jan: KES 5,300". **What happens next is TBC by owner** (penalty, credit reporting, collections). The UI states only what's configured.

## Copy rules

- Always show money in KES with the total cost before any confirmation. Never say "free" or "no interest" unless the rate is 0%.
- Call it a **loan offer** (lender) and a **loan** (once accepted). Show names, never "user".

## States

- Offer: pending (both see "Waiting for Wanjiku" or "Respond by 15 Dec") · accepted · declined (with the reason if given) · expired · withdrawn.
- Loading, empty ("You haven't lent to anyone yet. **Lend**") and error states as in `README.md`.

## API needs

- **[API]** `p2p_loan_offers` (lender, borrower, amount, rate, period, repayment type, fee terms, expiry, status) and `p2p_loans` with a schedule. Created through `post()` with `reserve()` for the hold, released on decline or expiry.
- **[API]** Config for every limit (rate min/max and unit, period min/max, amount min/max, methods, late fee, offer expiry, reminder schedule), read by the UI.
- **[API]** Quote endpoint (same maths as group loans, extended for the lender's terms).
- **[API]** Repay, reminder, withdraw-offer and (if approved) forgive endpoints; notifications.
- **TBC by owner (legal):** all limits and fees; whether borrowers can request loans from members (Flow C, not in v1); counter-offers; overdue consequences; required disclosures (total cost of credit, APR).

## Acceptance checks

- L1 The lender can't send an offer with a rate, period or amount outside the configured limits; the message states the limit.
- L2 The borrower sees the amount, rate, period, schedule and **total to repay** before accepting. Accepting needs consent plus the passcode or biometrics.
- L3 The offer amount is held in the lender's wallet and released on decline, expiry or withdrawal.
- L4 Both sides see the same schedule and the same status.
- L5 No limit, fee or penalty appears in the UI unless it's configured.
