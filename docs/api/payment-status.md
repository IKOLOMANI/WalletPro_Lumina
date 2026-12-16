# Group payment status API (SCRUM-101)

Who has paid this period's contribution, reminders, and officials' summaries. Status is **derived from the ledger**: contributions credited to the
group wallet (not a pot) by that member during the period, from an M-Pesa callback or a wallet-to-group transfer, so it is correct the moment a
payment posts. Reversed contributions don't count.

## Period and due date
- **Monthly** groups: the calendar month (`2026-12`). **Weekly** groups: the ISO week, Monday to Sunday (`2026-W51`). Nairobi time.
- Due day = the group's `due_day` (monthly: day of the month, clamped to the month's length, e.g. 31 in February is the 28th/29th; weekly: 1 = Monday … 7 = Sunday). When unset: the 5th, or Friday for weekly groups.
- **Paid** = at least the agreed amount, **Part paid** = some, **Not paid** = none. Members who joined after the period ended are not counted.

## Config / platform settings (not final: owner to confirm)
| Setting | Default | Meaning |
|---|---|---|
| `contribution_reminder_days_before` | 3 | Days before the due date for the first reminder |
| `payment_status_amounts_visible_to_members` | false | `false`: only officials see each member's amount (Jira AC5). `true`: everyone, as in the design spec |

## Routes
| Route | Notes |
|---|---|
| `GET /api/groups/:id/contributions?period=` | Active members only (else 404). Default: the current period. Returns `{ group, period: { key, label, start, endExclusive, due, isCurrent, today }, summary: { memberCount, paidCount, partialCount, unpaidCount, collected, expected, dueDate, overdue }, me: { status, paid, paidAt, due, overdueDays }, members: [...], canRemind, amountsVisible }`. `members` are sorted unpaid, then part paid, then paid, each with `{ userId, name, initials, status: "paid"\|"partial"\|"unpaid", badge: "Paid"\|"Part paid"\|"Not paid", overdueDays }`. Where amounts are visible, also `paid, due, paidAt, extra` (paid above the agreed amount). Officials also get `remindedToday` on unpaid rows. A period of the wrong kind: `409 WRONG_PERIOD`; before the group existed: 404. |
| `POST /api/groups/:id/contributions/remind` | `{ userId }` or `{ userId: "all_unpaid" }`. **Officials only** (403 for members, 404 for non-members). Sends an in-app notification and an SMS, signed by the group, never the official's number. At most **one reminder per member per day**: `{ sent: [ids], skipped: [{ userId, reason: "already_reminded_today"\|"paid" }], message }`. |

## Notifications (in-app and SMS; one per member per period per type)
| When | Who | Message |
|---|---|---|
| N days before the due date | Members who haven't fully paid | "Your December 2026 contribution to Umoja (KES 5,000) is due on 5 Dec." (a part payer sees what's left) |
| Due date | Members who haven't fully paid | "Your Umoja contribution of KES 5,000 is due today." |
| Due date, and the day after | Officials | "Umoja: 8 of 10 paid · 2 not paid. Names." |
| A payment posts | The payer | "Contribution paid" or "KES 400 received … KES 600 to go" |
| The last member pays | All members | "Everyone has paid their December 2026 contribution to Umoja. Well done!" |
| An official reminds | That member | "Hi Grace, a reminder from Umoja: …" |

A scheduled job (`paymentStatus`, every minute with the other jobs) sends these; running it again sends nothing new.

## Notes
- A payment into a **pot** doesn't count (TBC by owner whether it should). An "other payment" into the group wallet currently counts as a contribution.
- No late penalties.
