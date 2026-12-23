# Group

**Goal:** any member sees at a glance how much the group has, where it is, who has paid this month, and can contribute in one tap. Officials can find payouts and pending decisions without hunting.
Mock-up: `../mockups/group.html` · screenshots `group-m/-s/-d.png` (Otieno, treasurer).

## Layout
Mobile:
1. **Top bar** (no app logo): back 48 · group name (18/700, truncate) + caption "Treasurer · 5 members" · `⋮` 48 (group menu sheet).
2. **Wallet hero** (indigo): "Group wallet" · `money-xl` balance · stacked bar (available white, on hold gold) · legend in 2 columns · divider · "Plus KES 10,000 lent to members" (hidden when 0) · "Every payout needs all 3 officials" (shield).
3. **Primary:** `mpesa lg` full width **Contribute** (opens Contribute sheet, see contribute.md).
4. **Secondary row** (`secondary md`, equal width): Borrow · Payout · Invite.
   - Members (non-officials): **Borrow · Invite** only if invites are open to members, else Borrow alone at full width. Do **not** show disabled Payout (audit 2.4).
   - Group not yet active (pending officials): replace 3–4 with the "Officials" setup card (accept/decline seat, nominate) as today.
5. **This month card:** "December contributions" · "4 of 5 paid" · progress bar · avatars with paid check (see system.md). Tap → Members tab filtered "Not paid yet". **[API]** needs per-member paid status for the current period; until then hide this card.
6. **Tabs (max 4):** Activity · Requests (count) · Votes (count) · Members.
7. Tab content (below).

Desktop: header with 56 px group avatar + title-size name. Two columns: left (1fr) hero, actions, this-month; right (1.1fr) tabs + content, sticky tab bar.

## Tabs
- **Activity:** filter row: month chip ("December 2026" → month sheet with the last 12 months + "Custom range" using a `dd/mm/yyyy` date picker) · ghost **Statement** (sheet: CSV or PDF for the chosen range). Rows grouped by day; title = person or counterparty ("Otieno Ochieng", "Loan to Grace Njeri"); caption = type · time (receipt code moves to the detail sheet). Tap a row → transaction sheet with receipt, ledger reference, reversal link. "Load more" button at the end (48 px, secondary).
- **Requests:** officials: `secondary` "New payout" at top. Cards = compact version of the approval card (amount, purpose, seat trail as 3 small dots + "1 of 3 approved", status badge, expiry). Tap → request detail.
- **Votes:** card per proposal: title ("Loan of KES 8,000 to Brian Mwangi"), purpose quote, **tally bar** (For pos-500 / Against neg-500 / not voted sunken) with "2 for · 0 against · 3 to vote · needs 50% turnout", expiry chip; buttons `secondary` Against · `primary` For (or "You voted For" note). "Propose a change" as ghost at top.
- **Members:** officials first (role badge), then members; each row: avatar, name, phone masked, this-month status badge (Paid / Not yet). Officials: "Invite" and "Remove a member" in the `⋮` menu, invitations list collapsed under "Pending invitations (2)".

## Group menu (`⋮` sheet)
Group loans (current Loans tab content) · Pots (current Pots tab) · Loan rules · Officials & seats · Invite link · Leave group. Each opens its own sheet/page with today's content restyled.

## Copy
- Hero caption under the balance when the group is pending: "This group starts when all three officials accept."
- Empty activity: "No money has moved yet. Contributions appear here the moment M-Pesa confirms."
- Requests empty (member): "No payout requests. Officials create them; all three must approve."

## States
Loading skeleton (hero + button + 4 rows) · pending group · member vs official · empty tabs · error. After a contribution confirms, the balance counts up and a pos toast "KES 5,000 added. Every member gets an SMS." appears.

## Acceptance checks
- G-1 At 360 px the wallet stats never overflow: the longest realistic values (`KES 1,250,000` / `KES 250,000`) fit in the 2-column legend.
- G-2 Exactly 4 tabs, none cut off at 360 px; counts are gold pills.
- G-3 Activity date filter never shows `mm/dd/yyyy`.
- G-4 A member (Grace) sees no Payout button; an official (Otieno) does.
- G-5 Each activity row is at most 2 lines at 360 px.
- G-6 Contribute is the only green button on the screen.
- G-7 Desktop 1366: two columns; activity list visible above the fold next to the hero.
- G-8 Loans and Pots remain reachable from the `⋮` menu (demo script §3 and Pots still work).
