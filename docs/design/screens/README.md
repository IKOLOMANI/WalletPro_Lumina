# Screen specs — demo path

Built on [`../system.md`](../system.md) (tokens and components). Owner decisions locked in (9 Dec 2026): indigo + gold, 4-item nav with **Money** (Savings + Loans), group Loans and Pots in the group menu, Plus Jakarta Sans. Each spec has: goal, layout (mobile ≤ 767 px, desktop ≥ 1024 px),
content order, copy, states and **acceptance checks** that the engineer and QA can verify at 360×800, 390×844 and 1366×860.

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
