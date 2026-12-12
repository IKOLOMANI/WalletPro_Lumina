# Group payment status: who has paid and who hasn't (owner requirement, 12 Dec 2026)

**Goal:** every member sees, for the current contribution period, **who has paid, who hasn't, and how much is still
due**. Members and officials are notified at the right moments, so treasurers stop chasing people on WhatsApp.

This follows the platform's rule: every member sees the same group information. Showing who has paid is part of that
transparency; amounts per member are shown to everyone in the group, as group activity already is.

## Where it appears

1. **Home → "Contributions this period"** (`home.md` §5): one summary row per group.
2. **Group screen → "December contributions" card** (`group.md`): progress bar plus avatars with a paid check or dashed "not yet". Tap opens the payment status screen.
3. **Payment status screen** (`/groups/:id/contributions?period=2026-12`), described below.
4. **Notifications:** below.

## Payment status screen

- **Header:** back · "December contributions" · group name. A period chip ("December 2026 ▾") switches to earlier periods.
- **Summary card:**
  - "**4 of 5 paid**" in `money-lg`, with a progress bar.
  - "**KES 20,000** of KES 25,000 collected · due **5 Dec**".
  - Your own status in a chip: "You paid KES 5,000 on 3 Dec ✓" (pos), or "You haven't paid · KES 5,000 due" (gold) with **Pay now** (opens Send → Group → Contribution, prefilled).
- **Lists**, in this order:
  1. **Not paid yet (1)**: name, avatar and "KES 5,000 due"; "Overdue by 4 days" in neg when past the due date. Officials see a **Remind** button on each row, plus **Remind all unpaid** at the top of the section.
  2. **Partly paid (0)**: "KES 2,000 of 5,000".
  3. **Paid (4)**: name, the date paid and the amount. A member who paid more shows "KES 7,000 (KES 2,000 extra)".
- **Remind:** sends an SMS and an in-app notification. Rate-limited to once per member per day; after that, the button reads "Reminded today". Copy of the reminder: "Hi Grace, a reminder from Umoja Women Chama: your December contribution of KES 5,000 was due on 5 Dec. Pay in the WalletPro Lumina app." (signed with the group, never the official's personal number).

## Notifications

| When | Who | Message |
|---|---|---|
| **N days before the due date** (N TBC by owner; suggest 3) | Members who haven't paid | "Your December contribution to Umoja Women Chama (KES 5,000) is due on 5 Dec." |
| **On the due date** | Members who haven't paid | "Your Umoja contribution of KES 5,000 is due today." |
| **Each payment** | All members (existing) | "Otieno Ochieng paid KES 5,000 to Umoja Women Chama. 4 of 5 paid for December." |
| **Due date passed** | Officials | "December contributions closed: 4 of 5 paid. Grace Njeri hasn't paid (KES 5,000)." |
| **Everyone paid** | All members | "Everyone has paid their December contribution to Umoja Women Chama. Well done!" |
| **Official reminder** | That member | As above |

In the app these appear in Notifications and on Home's needs-you card ("You haven't paid this period"). SMS follows the member's notification settings, except reminders officials send by hand.

## Rules shown (from group settings, not new rules)

- **Period and due date:** from the group's contribution frequency (weekly or monthly) and a **due day** (e.g. the 5th of each month, or Friday). The due day is **new group setting, set by officials** (`create-group.md`).
- **"Paid" means** contributions credited to the group wallet during the period add up to at least the agreed amount. Payments to pots don't count unless the group chooses (**TBC by owner**).
- **Late penalties:** none are shown unless the owner configures them (**TBC by owner**).

## States

Loading (summary skeleton + 5 rows) · a group with no agreed contribution ("This group doesn't have a regular contribution. Officials can set one in Group settings.") · error ("We couldn't load December's contributions", Try again).

## API needs

- **[API]** Group contribution schedule: `frequency`, `due_day` and `amount`; periods derived from these.
- **[API]** `GET /api/groups/:id/contributions?period=` returns per member: paid amount, status (`paid | partial | unpaid`), paid date and overdue days; plus totals.
- **[API]** `POST /api/groups/:id/contributions/remind` with `{ userId | 'all_unpaid' }`, rate-limited, for officials only. A scheduled job sends the due-soon, due-today, closed and everyone-paid notifications.
- Home summary fields as in `home.md`.

## Acceptance checks

- P1 Every member sees the same "X of Y paid" and the same lists; it matches the group wallet's activity for the period.
- P2 Unpaid members are listed first; overdue ones show how many days late.
- P3 Only officials see Remind. Each member can be reminded at most once a day, and the button says so.
- P4 Members who haven't paid get a notification before and on the due date. Officials get the closing summary.
- P5 Pay now opens Send with the right group and amount prefilled. Paying moves the member to Paid without reloading.
