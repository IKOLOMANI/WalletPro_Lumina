# WalletPro Lumina — CEO demo script (about 12 minutes)

Open the demo link on a phone (or a laptop with the browser narrowed). Everything runs on
**simulated** M-Pesa, SMS and KYC partners, so nothing depends on Safaricom or a vendor being up.

- Every persona's PIN is **1357** (phones 0700 000 001 – 008).
- The black **Demo** button (top right on a phone, bottom right on a laptop) switches person,
  shows the simulated SMS inbox, and fast-forwards the clock.
- Render's free plan sleeps when idle: **open the link a minute before the meeting** so it wakes up.

| Persona | Role |
|---|---|
| Wanjiku Kamau | Chairperson, Umoja Women Chama; KES 20,000 in My wallet |
| Otieno Ochieng | Treasurer, Umoja Women Chama |
| Amina Hassan | Secretary, Umoja Women Chama |
| Brian Mwangi | Member; has a loan request out for a vote; Founder of Jamii Investment Club, which is electing its Chair (Grace and Otieno are standing; Otieno has voted) |
| Grace Njeri | Member; has an active loan; KES 3,000 left in My wallet |
| Faith Wambui (Ops) | Operations: KYC review, reconciliation, monitoring |
| David Kiprop (Admin) | Admin + ops: products, rates, settings, reversals |
| Peter Kariuki | Failed automatic KYC 3 times — waiting in the review queue |

## 1. The group (2 min) — sign in as **Wanjiku**
1. Home: her groups, My wallet, and recent activity. (There are no personal savings: a member's own
   money is **My wallet**, loaded from M-Pesa or a bank and withdrawn to M-Pesa or a bank.)
2. Open **Umoja Women Chama**. Point out the wallet (balance, on hold, lent out) and that the
   **Activity** list is identical for every member.
3. **Contribute** KES 5,000 → the simulated phone shows the M-Pesa prompt → enter any 4 digits →
   **Send**. The balance only changes once M-Pesa confirms. Every member gets an SMS.

## 2. Three-official approvals (3 min)
1. **Requests** tab: a KES 8,000 welfare payout — the Chairperson has approved (1 of 3).
2. Demo → switch to **Otieno** → **Approvals** → **Approve** (2 of 3).
3. Switch to **Amina** → **Approve** → "Third approval — the money is on its way." A few seconds later
   the request shows **Completed**.
4. Optional failure case: as an official, **Payout** to `0711 000 999` → approve as all three →
   it fails, the money returns to the wallet, and every member sees the reason.
5. Point out: requests expire after 72 hours. **Don't fast-forward yet** — it would also close Brian's
   72-hour loan vote, which section 3 needs. Expiry is shown in section 4.

## 3. Loans (3 min)
1. As Wanjiku: **Votes** tab → Brian's KES 8,000 school-fees loan → **For**.
   Switch to **Otieno** and vote **For** → the vote passes (quorum 50%, simple majority).
2. The loan now needs release: approve it as Wanjiku, Otieno and Amina in **Approvals**.
3. Switch to **Brian** → **Loans** → his schedule (principal and interest per month) → **Repay**.
4. Show the eligibility rules: Brian → group → **Borrow** → try KES 200,000 — the 50%-of-free-balance
   rule fails and says exactly why.

## 4. Time travel: expiry, interest and arrears (2 min)
1. As Wanjiku: **Payout** KES 1,500 to any number (e.g. `0722 000 111`) and leave it waiting.
2. Demo → Clock & jobs → **+31 days**: the request on the **Requests** tab now shows **Expired**
   (the 72-hour approval window passed). Then **+65 days**.
3. As **Grace**: her loan is flagged 30+ days overdue, penalties were added, and because she consented
   at application, the arrears were taken from her wallet (penalties → interest → principal).
   (Demo setting `loan_offset_from_wallet`; off by default until the owner decides.)

## 5. Operations console (2 min) — switch to **David**
1. **Overview**: ledger balanced (every transaction sums to zero), funds, loans, open items.
2. **KYC review**: Peter Kariuki → Approve with a reason (logged; Peter is notified).
3. **Monitoring**: Otieno's KES 120,000 contribution tripped the large-transaction rule → **File STR**.
4. Demo → **Add an unmatched M-Pesa statement line** → **Reconciliation** shows the exception.
5. **Audit log**: every money and membership change, append-only.

## 6. (Optional) Sign up live (2 min)
Sign out → **Create an account** with any 07xx number → the code appears in the on-screen SMS inbox →
profile → PIN → take any two photos for KYC → verified in a few seconds.
(An ID number ending in **000** fails KYC, to show retries and manual review.)

## What is real and what is simulated
- **Real**: double-entry ledger, approvals, voting, loan maths, interest accrual, reconciliation logic,
  audit log, access control, encryption of national IDs — all in PostgreSQL and covered by 56 automated tests.
- **Simulated until contracts are signed**: M-Pesa (Daraja STK push and B2C), SMS/email sending, the KYC partner.
  Each one sits behind one function, so the real integration replaces only that function.
