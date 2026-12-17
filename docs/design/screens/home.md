# Home

**Goal:** in 3 seconds the member knows how much they have, whether anything needs them, and how their groups are doing.
Mock-up: `../mockups/home.html` · screenshots `home-m/-s/-d.png`.

## Shell (applies to all signed-in screens)
- **Mobile bottom nav, 4 items:** Home · Groups · Approvals · Money. Approvals shows a gold count badge (outflow requests + loan releases waiting for *me*). Money = Savings + Loans + Wallet (`/money`, see savings.md). Notifications and Profile move to the Home header (bell, avatar).
- **Desktop:** indigo-900 sidebar 288 px (logo, the same 4 items, "Operations" under a divider for ops/admin, user card at the bottom). Bell at top-right of content.
- **Demo button:** desktop: a small "Demo" item at the bottom of the sidebar above the user card; mobile: in the profile sheet (tap avatar) and as a 40 px pill in the Home header **only** when `DEMO_MODE`. It never floats over content.
- Old routes `/savings`, `/loans` keep working (redirect to `/money?tab=…`).

## Layout
Mobile, top to bottom:
1. Header: avatar 44 (tap → profile sheet) · "Good afternoon" (14, ink-3) / first name (18/700) · bell 48 (red dot when unread).
2. **Hero card** (indigo): label "My savings", `money-xl` total of the user's savings accounts, chip "Earning 7% a year · Flexi Save" (highest-rate open account; if none → chip "Start saving and earn interest"). Buttons: `accent` **Save** (opens Save sheet, M-Pesa) · `on-dark` **Withdraw**.
   - If the personal wallet balance > 0, add a line under the chip: "Wallet KES 2,500 · Withdraw to M-Pesa →". If 0, don't show the wallet at all (fixes audit 2.1).
3. **Needs you card** (gold), only when something needs me, highest priority first: approval needed → vote open in my group → loan repayment due within 7 days → KYC not verified. One card; if more items, caption "and 2 more" links to Approvals.
4. **My groups**: heading + ghost "New group". One card per group: group avatar, name (truncate), "Role · N members", chevron; "Group wallet" + `money-lg` balance; right: current month + "4 of 5 paid" (pos-700, or gold-800 "2 of 5 paid" if < 50% after the 15th); progress bar. More than 3 groups → show 3 and "See all groups".
5. **Recent activity**: up to 5 rows grouped by day, "See all" → notifications/transactions.

Desktop: two columns (1.15fr / 1fr). Left: hero, needs-you, groups. Right: recent activity (up to 8 rows).

## Copy
- Greeting by Nairobi time: Good morning (05–12), Good afternoon (12–17), Good evening (17–05).
- Needs-you titles: "Approval needed" / "Vote on Brian's loan" / "Repayment due 9 Jan" / "Verify your identity to start".

## States
- **Loading:** skeleton hero (indigo-800 block with lighter bars), 1 group card, 3 rows.
- **New user, unverified (Peter):** hero replaced with a gold-bordered card "Verify your identity" + `primary` "Verify now"; groups section shows empty state "Create or join a group" with two buttons.
- **No groups:** empty state in place of the group list: "You're not in a group yet" · `primary` Create a group · `secondary` Join with a code.
- **No savings:** hero shows `KES 0` and chip "Start saving and earn 7% a year"; Save stays primary.
- **Error:** Error state for the whole page; partial failures show an inline retry row in that section only.

## Data
`/api/me`, `/api/savings` (sum of `accounts[].balance`), `/api/groups` (`balance`, `my_seat`, `member_count`, `awaiting_me`), `/api/approvals`, `/api/me/notifications`.
**[API]** "4 of 5 paid this month" needs a per-group monthly contribution count (e.g. `paid_this_period`, `members_due`) on `/api/groups`. Until then hide the progress row.

## Acceptance checks
- H1 At 360×800 the hero, needs-you card and first group card's name and balance are visible without scrolling.
- H2 Wanjiku (has approved already) sees **no** approval card; Otieno sees "Approval needed · KES 8,000 welfare payout · Umoja" and tapping it opens that request.
- H3 Group name never truncates when it fits in 2/3 of the width; the balance never truncates.
- H4 Wallet row appears only when wallet balance > 0.
- H5 Bottom nav has exactly 4 items with labels; Approvals badge equals the count on the Approvals screen.
- H6 Desktop 1366: two columns, no element wider than 1152 px, Demo control not overlapping content.
