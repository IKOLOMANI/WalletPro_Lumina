# Screen specs — demo path

Built on [`../system.md`](../system.md) (tokens and components). Owner decisions locked in (9 Dec 2026): indigo + gold, 4-item nav with **Money** (Savings + Loans), group Loans and Pots in the group menu, Plus Jakarta Sans. Each spec has: goal, layout (mobile ≤ 767 px, desktop ≥ 1024 px),
content order, copy, states and **acceptance checks** that the engineer and QA can verify at 360×800, 390×844 and 1366×860.

## My wallet: owner decision 13 Dec 2026 (SCRUM-104, top priority)

| Flow | Spec | Mock-up |
|---|---|---|
| Wallet card component | `../system.md` → Wallet card | `../mockups/wallet-home.html`, board 7 frame 1 |
| Home with the wallet card (no savings) | [home.md](home.md) (Phase 1 box) | `../mockups/wallet-home.html` |
| Wallet tab, Add money (M-Pesa, Bank), Withdraw (M-Pesa, Bank) | [wallet.md](wallet.md) | `../mockups/wallet-tab.html`, `../mockups/journey-7-wallet.html` |
| Personal savings | [savings.md](savings.md) | **superseded for members** |

## Owner requirements, 12 Dec 2026 (PR #31)

| Flow | Spec | Status |
|---|---|---|
| Sign-up (phone, email, names, ID check, passcode, biometrics, success) | [signup.md](signup.md) | rewritten |
| Sign-in (email or phone + passcode, biometrics, reset) | [signin.md](signin.md) | new |
| Home (wallets, quick actions, contributions this period, ordered groups) | [home.md](home.md) | rewritten |
| Personal wallets (several, move between) | [wallets.md](wallets.md) | new |
| Send money to a person or a group | [send-money.md](send-money.md) | new |
| Peer-to-peer lending on the lender's terms | [p2p-lend.md](p2p-lend.md) | new (limits TBC by owner) |
| Group payment status and notifications | [payment-status.md](payment-status.md) | new |
| Create group, elect the chair, nominate officials | [create-group.md](create-group.md) | new |

Items marked **[API]** need backend work; items marked **TBC by owner** need an owner (and, for lending, legal) decision before launch.

## Original demo-path specs

| Order | Screen | Spec | Mock-up |
|---|---|---|---|
| 1 | App shell (nav) | in [home.md](home.md) §Shell | all mock-ups |
| 2 | Home | [home.md](home.md) | `../mockups/home.html` |
| 3 | Group | [group.md](group.md) | `../mockups/group.html` |
| 4 | Contribute (M-Pesa) | [contribute.md](contribute.md) | — |
| 5 | Approvals + request detail | [approvals.md](approvals.md) | `../mockups/approvals.html` |
| 6 | Loans, loan detail, borrow | [loans.md](loans.md) | — |
| 7 | Money / savings, statement | [savings.md](savings.md) | — |
| 8 | Welcome, sign up, sign in, profile, PIN, verify | [signup.md](signup.md) | — |

Checks that apply to **every** screen (not repeated in each spec):
- G1 No horizontal scroll at 360 px; no text under 13 px (count badges excepted); every tap target ≥ 48 × 48 px.
- G2 All amounts through the `Money` component: `KES 8,000`; decimals only when cents are non-zero; never `KES 0.00`.
- G3 Dates `9 Dec, 14:31`; phones `0712 345 678` / `0700 ••• 003`.
- G4 Loading shows skeletons shaped like the content; errors show the Error state (Try again + Go home + ref).
- G5 Only one `primary`/`mpesa` lg button visible per screen; M-Pesa green is used only for M-Pesa actions.
- G6 Keyboard: every control reachable with Tab, visible focus ring; sheets close with Esc and return focus.
- G7 No business-rule changes. Anything below marked **[API]** needs a backend change and is optional for the first build.

## Loading, empty and error states — every screen

Components: `Skeleton` / `SkeletonList`, `EmptyState`, `ErrorState` (system.md §4). Rules:
- **Loading:** skeletons shaped like the final content and reserving its height; never a centred spinner after first paint. Skeleton blocks are `sunken` on `surface` (or `white/10` on indigo heroes) — visible, not ghostly.
- **Empty:** only for a *successful* empty response. Icon circle (56 px, tinted), title, one sentence, at most one button.
- **Error:** never the empty state. Section-level: inline `ErrorState` in that card ("We couldn't load your groups"), with **Try again** as a `primary sm` button when it is the only action. Page-level: same plus `ghost` **Go home** and a reference code. Body text = the server's message when it is human-readable, else "Check your connection and try again."
- Titles follow one pattern: **"We couldn't load …"** for lists, **"We couldn't check …"** when the absence of items would itself be meaningful (approvals, votes, repayments due).

| Screen / section | Loading | Empty (title · line · action) | Error title |
|---|---|---|---|
| Home · hero | indigo block with 2 lighter bars | No savings: shows `KES 0` + chip "Start saving and earn 7% a year" | We couldn't load your savings |
| Home · needs-you | nothing (card only appears when loaded) | hidden | hidden (fails silently; Approvals tab shows the error) |
| Home · groups | 1 group-card skeleton | You're not in a group yet · Start a chama or join one with an invite link · **Start a chama** + ghost Join | We couldn't load your groups |
| Home · activity | 3 rows | No activity yet · Contributions and payouts appear here. | We couldn't load recent activity |
| Groups | 2 group cards | as Home · groups | We couldn't load your groups |
| Group · page | hero + button + 4 rows | — | We couldn't open this group (page-level; 404 → "This group isn't available" + Go home) |
| Group · Activity | 5 rows | No money has moved yet · Contributions appear the moment M-Pesa confirms. | We couldn't load the activity |
| Group · Requests | 2 request cards | No payout requests · Officials create them; all three must approve. · officials: **New payout** | We couldn't check for requests |
| Group · Votes | 1 vote card | No open votes · Loan requests and rule changes are decided here. | We couldn't check for votes |
| Group · Members | 5 rows | — (a group always has members) | We couldn't load members |
| Approvals | 2 request cards | Official: You're all caught up · New payout and loan requests appear here. — Not an official: Approvals are for group officials · … | We couldn't check for approvals |
| Request detail | card skeleton with 3 seat rows | — | page-level; 404 → "This request isn't available" |
| Money · Savings | hero + 1 account card | Start saving · product cards with **Open** | We couldn't load your savings |
| Statement | summary card + 3 rows | No transactions in November | We couldn't load this statement |
| Money · Loans | hero + 1 loan card | No loans · Borrow from your group's pool… · **Go to groups** | We couldn't load your loans |
| Loan detail | owed card + 3 schedule rows | — | page-level |
| Borrow · quote | quote card skeleton while typing (debounced) | — | inline neg line under the amount: "We couldn't check this amount. Try again." |
| Notifications | 4 rows | You're up to date · We'll let you know when money moves or a decision needs you. | We couldn't load notifications |
| Profile · consents | rows equal to the final count (reserve height) | — | We couldn't load your consents |
| Ops tabs | table with 6 skeleton rows | per tab, e.g. "No KYC to review" / "No open alerts" / "Nothing to reconcile" | We couldn't load … (never "No alerts" on failure) |
