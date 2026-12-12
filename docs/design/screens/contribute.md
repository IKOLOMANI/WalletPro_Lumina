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
