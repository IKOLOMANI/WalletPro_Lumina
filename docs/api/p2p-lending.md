# Peer-to-peer lending API (SCRUM-100)

One member lends to another registered, verified member from their own wallet, on terms the lender sets. Amounts are integer cents.

> **Compliance: not final.** WalletPro lends under the DCP licence via Lendbucks; **legal has not confirmed** the rate, period, amount,
> penalty or disclosure limits. So: the feature is **OFF** unless the platform setting `p2p_lending_enabled` is `true` (the demo seed turns it on;
> real environments keep it off until the owner and legal switch it on), and every limit below is config with a conservative default.

## Limits (config; shown to the UI by `GET /api/p2p/config`, never hard-coded in the UI)
| Variable | Default | Meaning |
|---|---|---|
| `P2P_MIN_AMOUNT_KES` / `P2P_MAX_AMOUNT_KES` | 100 / 50,000 | Loan amount |
| `P2P_MAX_RATE_PCT` | 10 | Interest, as % of the principal **for the whole period** (flat) |
| `P2P_MAX_TERM_MONTHS` | 6 | Longest period (weeks: the same length, 26 weeks) |
| `P2P_MAX_LATE_FEE_PCT` | 0 | Late fee as % of a missed instalment, charged once. **0 = lenders cannot charge penalties** |
| `P2P_OFFER_EXPIRY_HOURS` | 72 | An unanswered offer expires |
| `P2P_REMINDER_DAYS_BEFORE` | 2 | Reminder before each due date (and on it) |

Interest is flat: `interest = principal × rate`. KES 5,000 at 5% for 2 months repays KES 5,250. Instalments are equal (monthly, or weekly for a
period in weeks); the last absorbs rounding. "One payment at the end" is the alternative. Due dates count from the day the loan is accepted.
Reducing-balance interest and counter-offers are not in v1.

## Flow
1. **Offer** (lender, KYC, passcode): the principal is **held** (`reserve()`) in the lender's chosen wallet. It cannot be promised twice. The borrower is notified (in-app and SMS).
2. **Accept** (borrower, consent + passcode): one `post()` lender wallet → borrower Main wallet, the hold consumed, the loan and schedule created. Both must still be verified.
   **Decline** (optional reason), **withdraw** (lender) and **expiry** release the hold.
3. **Repay** (borrower → lender's Main wallet): in full or part, oldest instalment first. Overdue loans are flagged; a late fee applies only if the lender's terms had one and the config allowed it.

## Routes
| Route | Notes |
|---|---|
| `GET /api/p2p/config` | `{ enabled, limits, lateFeesAllowed, final: false }` |
| `POST /api/p2p/quote` | `{ amount, ratePct, termCount, termUnit: "weeks"\|"months", repayment: "single"\|"instalments", lateFeePct? }` → `{ totalInterest, totalToRepay, effectiveAnnualPct, schedule, scheduleIfAcceptedOn }`. Refused beyond the limits. |
| `POST /api/p2p/offers` | The quote body plus `toUserId`, `fromWalletId?`, `note?` (≤ 120), `passcode`, `idempotencyKey` (8–64). Returns `{ offer, duplicate, message }`. |
| `GET /api/p2p/offers?role=&status=` | Offers I made or received. `GET /api/p2p/offers/:id` for one (404 if not a party). |
| `POST /api/p2p/offers/:id/accept` | `{ consent: true, passcode, toWalletId? }` → `{ loan, message }` |
| `POST /api/p2p/offers/:id/decline` | `{ reason? }` (borrower) · `POST /api/p2p/offers/:id/withdraw` (lender) |
| `GET /api/p2p/loans?role=given\|taken`, `GET /api/p2p/loans/:id` | The loan with `schedule[]` (`status`: `paid`, `due_soon`, `overdue`, `upcoming`), `payments[]`, `displayStatus` (Active, Due soon, Overdue, Repaid), `owedNow`, `remaining`, `nextPayment` |
| `POST /api/p2p/loans/:id/repay` | `{ amount, fromWalletId?, passcode, idempotencyKey }` (borrower). `OVERPAYMENT`, `INSUFFICIENT_FUNDS`, `LOAN_REPAID`. |
| `POST /api/p2p/loans/:id/remind` | Lender only, once a day (`ALREADY_REMINDED`). |

An offer's `disclosure` gives the total interest, total to repay, simple annualised cost, the schedule (as if accepted today) and, only if the terms have one, the late fee in words.

Errors: `P2P_LENDING_OFF` 403, `RATE_TOO_HIGH`, `TERM_TOO_LONG`, `AMOUNT_TOO_LOW/HIGH`, `LATE_FEE_NOT_ALLOWED` (400, with `details.limit`), `SELF_LOAN` 400,
`BORROWER_NOT_VERIFIED` 409, `OFFER_EXPIRED`/`OFFER_CLOSED` 409, plus the usual `WRONG_PASSCODE` 403, `PASSCODE_LOCKED` 423, `KYC_REQUIRED` 403, `WITHDRAWAL_HOLD` 403.

## Jobs
`p2pOffers` expires offers (releasing the hold). `p2pLoans` sends reminders (before and on the due date), flags overdue loans and notifies both people, and adds the one-off late fee where allowed. Dedupe keys: running them twice sends nothing new.

## Not in this PR
M-Pesa repayment (wallet only for now), forgiving a balance, borrower-requested loans, and anything legal may still require (disclosure wording, APR, credit reporting).
