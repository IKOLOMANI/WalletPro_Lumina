# WalletPro web app — design audit

Date: 9 Dec 2026 · Build: `agent/ui/setup` @ `eef0efd` · Demo data, personas PIN 1357
Screens captured at **360×800** (`-m.png`) and **1366×860** (`-d.png`) in [`audit/`](audit/).
Full-page captures show the fixed bottom nav in the middle of long pages; that is a capture artefact, not a bug.

## Summary

The app is functionally complete and already gets several things right: plain-English copy, a real
three-official approval trail, M-Pesa feedback that waits for confirmation, sensible empty states,
and working light/dark tokens. What makes it "not look good" is not one bug but a pattern:

1. **Nothing leads.** Every screen is a stack of same-weight white cards with grey uppercase labels.
   The number a member cares about (what's in the pot, what I owe, what needs my approval) has the
   same visual weight as metadata.
2. **It reads as a generic admin template, not a Kenyan money product.** One navy, system-ish grey,
   no brand moment, no warmth; the M-Pesa green, the "Approve" green and the "money in" green are the
   same colour, so the M-Pesa button doesn't stand out and approvals look like payments.
3. **Mobile density is off.** Long lists with 3-line rows, cramped three-column stats, a schedule table
   that scrolls sideways, tabs that cut off, 10–12 px text, 36–44 px targets.
4. **Desktop is a stretched phone.** A 700 px column in the middle of a 1366 px screen, with a sidebar,
   and the Demo pill floating over content.

The fix is a small, strict design system (tokens + ~15 components) applied screen by screen, not a
rewrite. See [`system.md`](system.md) and the mock-ups in [`mockups/`](mockups/).

Severity: **S1** hurts trust or blocks a task · **S2** clearly unprofessional or slows people down ·
**S3** polish.

## S1 — trust and task blockers

| # | Problem | Where | Screens |
|---|---|---|---|
| 1.1 | **Green means three things.** M-Pesa buttons, "Approve", "Save", "For" and incoming money all use the same green. On an approval screen, the primary action looks like a payment button; on the group screen M-Pesa has no distinct identity. | Group, Approvals, Votes, Savings, Loan | `08-contribute-sheet`, `10-approvals`, `07-group-votes`, `12-savings` |
| 1.2 | **Reject and Approve have equal weight** and sit side by side at the same size; Reject is a pink filled block. A mis-tap on a 72-hour, three-official decision is a real risk. No confirm step for Reject is visible. | Approvals, Request | `10-approvals-m`, `11-request-detail-m` |
| 1.3 | **Official names truncated in the approval seats** ("Wanjiku K…", "Otieno Oc…") at 360 px. Who has and hasn't approved is the whole point of the screen. | Approvals, Request | `10-approvals-m` |
| 1.4 | **Repayment schedule scrolls sideways on mobile**; the Interest and Total columns are off-screen, so a borrower can't see what they owe per month without discovering a horizontal scroll. | Loan detail | `18-loan-detail-m` |
| 1.5 | **Group wallet stats overflow at 360 px** ("KES 172,000" touches the divider; "pending requests" wraps under). Available vs on hold vs lent out is the key trust message of the group screen. | Group | `07-group-top-m` |
| 1.6 | **Dates use the US format** (`mm/dd/yyyy` native inputs) in the Activity filter while the rest of the app shows `9 Dec, 14:31`. Kenyan users read `dd/mm`; a statement filter in the wrong order produces the wrong statement. | Group Activity | `07-group-activity-m` |
| 1.7 | **Error screen is a dead end.** A failed page shows one pink line ("Something went wrong") with no retry, no back link and no reference code. | Any page on API error (seen on loan detail with a bad id) | — |
| 1.8 | **Inconsistent money formatting**: `KES 20,000` vs `KES 10,352.91` vs `KES 0.00` on the same screen family; savings cards show `KES 0.00` for interest while balances have no decimals. Mixed precision makes amounts look unreliable. | Savings, Loans | `12-savings-m`, `18-loan-detail-m` |

## S2 — clearly unprofessional or slow

**Hierarchy and layout**
- 2.1 Home has no primary figure or primary action. Two equal cards ("My savings", "My wallet KES 0") then a group list; "KES 0 wallet" is prominent and confusing. Nothing tells Wanjiku "1 approval needs you" except a notification row. (`04-home-*`)
- 2.2 Group name truncated on Home at 360 px ("Umoja Wome…") because the amount and chevron share the row. (`04-home-m`)
- 2.3 Group header repeats context three times (title, description, "you are Chairperson" inside the hero). The description pushes the wallet below the fold on small phones. (`07-group-top-m`)
- 2.4 Four equal action tiles (Contribute / Payout / Borrow / Invite) give no hint which is the main job; Payout shows disabled to members instead of being absent. (`07-group-*`)
- 2.5 Six tabs on the group screen overflow at 360 px ("Memb…" cut off) with no affordance that they scroll. (`07-group-votes-m`)
- 2.6 Activity rows are 3–4 lines tall on mobile because the M-Pesa receipt code and timestamp wrap; 30 rows of "Contribution from…" become a 2,500 px wall with no date grouping. (`07-group-activity-m`)
- 2.7 Votes have no visual tally (for / against / quorum progress); the "2 days left" bubble wraps into a lozenge. (`07-group-votes-m`)
- 2.8 Desktop: content is a 700 px phone column centred on a 1,110 px canvas; the sidebar is plain; the top bar holds only "Notifications"; the Demo pill floats over the last list row. (`04-home-d`, `07-group-top-d`)
- 2.9 Ops overview is a grid of 10 equal tiles with uppercase labels; the "Ledger balanced" health check is the same size as "Users". (`21-ops-overview-*`)

**Typography**
- 2.10 Eleven different text sizes in use, including 10 px and 11 px (`text-[10px]`, `text-[11px]`, 67× `text-xs` = 12 px). Below 13 px is hard to read outdoors on a mid-range Android.
- 2.11 Uppercase grey overlines (`MY SAVINGS`, `AVAILABLE`, `RATE`) are used for almost every label; they shout and lower readability. Use sentence case labels.
- 2.12 Balances use the same weight/size family as headings; no dedicated money style, so "KES" competes with the number.
- 2.13 Inter is loaded from Google Fonts at runtime (4 weights): an extra DNS + ~100 KB on slow data, and text flashes on first load.

**Colour**
- 2.14 Brand navy is used only for the logo, the group hero and the primary button. No accent, no warmth; the app looks like an internal tool.
- 2.15 Status chips use five different soft backgrounds with similar saturation; "Active" (green), "Awaiting approvals" (amber) and counts (navy) don't form a system.

**Components and states**
- 2.16 Buttons: `sm` is 36 px and `md` 44 px tall — under the 48 px touch target. The secondary button (grey fill) and disabled primary (50% opacity navy) look alike. (`19-borrow-m`)
- 2.17 The loan-consent checkbox is a native 13 px checkbox. (`19-borrow-m`)
- 2.18 Amount input has a tiny "KES" prefix in grey and no quick-pick amounts; the agreed contribution (KES 5,000) is shown as a hint rather than prefilled. (`08-contribute-sheet-m`)
- 2.19 No skeleton loaders: pages pop in; long lists jump. (all)
- 2.20 Bottom sheets have no grab handle and the title wraps to two lines ("Contribute to Umoja Women Chama"). (`08-contribute-sheet-m`)
- 2.21 Empty approval state for an official who has already approved says "When you're an official…", which is wrong for that person. (`10-approvals` as Wanjiku)

## S3 — polish

- 3.1 Two logos: "WalletPro" on mobile, "WalletPro Lumina" on desktop; the mark is a generic wallet icon.
- 3.2 Mixed radii: `rounded-lg`, `rounded-xl`, `rounded-2xl`, `rounded-md` with no rule.
- 3.3 Icon sizes vary (16, 18, 20 px) and icon circles have different tints per screen.
- 3.4 Phone numbers shown as `+254700000001` (no grouping) in sheets and profile; masked as `+254700***003` elsewhere. Use `0700 000 001` display everywhere, `+254…` only where needed.
- 3.5 Welcome page persona list is very long on mobile and visually equal to the real "Create an account" path. (`01-welcome-m`)
- 3.6 Notification row titles ("Approval needed") don't link to the request.
- 3.7 Focus ring is fine, but tabs and chips rely on colour alone for the selected state.
- 3.8 Dark mode exists but has never been designed: the navy hero becomes a light-blue block with dark text.

## Accessibility check (WCAG 2.1 AA)

| Check | Result |
|---|---|
| Body text contrast (`--ink` on `--bg`) | Pass (≈15:1) |
| Secondary text (`--sub` on `--bg`) | Pass (≈5.3:1) but used at 11–12 px |
| Disabled primary button text | Fails (white on 50% navy ≈ 2.6:1); acceptable for disabled, but it also hides *why* it's disabled |
| Touch targets ≥ 48 px | Fails: buttons 36/44 px, tab pills 36 px, checkbox 13 px, header icons 40 px |
| Colour-only meaning | Fails for tabs and +/− amounts (sign present, but green/black only) |
| Text resize to 200% | Stats row and seat cards break |

## What to keep

- Copy tone: "Nothing is added until M-Pesa confirms", "Money leaves a group only when all three officials approve" — keep and build on.
- The M-Pesa simulated phone and waiting state.
- The seat trail concept on approvals.
- Token-based colours (`--brand`, `--good`…) — we evolve the values and add a scale, no rewrite.

## Screen inventory captured

Welcome, Sign up, Sign in (+error), Home (Wanjiku, Brian, unverified Peter), Groups, New group,
Group (Activity, Requests, Votes, Members, Loans, Pots), Contribute sheet, M-Pesa prompt and PIN,
Payout sheet, Invite sheet, Approvals, Request detail, Savings, Statement, Notifications, Profile,
Demo panel, Loans, Loan detail, Borrow, Verify (KYC), Ops (Overview, KYC, Ledger, Recon, Alerts,
Products, Settings, Audit, Messages). Each at mobile and desktop.
