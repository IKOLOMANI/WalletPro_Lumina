# Web app technical audit

Senior Frontend Engineer, 9 Dec 2026. Scope: `apps/web` on `main` at `b166280`, run with
`DEMO_MODE=true` on seeded demo data. Done alongside the Product Designer's design audit; this
covers how the app is built, not how it should look.

## Method

- Production build (`npm run build`), bundle measured from the build output and source maps.
- 14 screens × 5 widths (320, 360, 768, 1024, 1440 px) in Chromium via Playwright, as Wanjiku
  (member, chairperson), Grace (borrower) and David (ops): horizontal overflow, layout shift
  (CLS via `PerformanceObserver`), touch-target sizes, font sizes in use, and axe-core
  (WCAG 2.0/2.1 A and AA) at 360 and 1440 px.
- First paint on an emulated slow 3G phone: 360 px, 400 kbps, 400 ms RTT, 4× CPU slowdown.
- Code read of every screen and shared component.
- Baseline: API suite 72/72 and the DEMO.md walkthrough 24/24 pass.

## Summary

The app is structurally sound: no overflow at any width from 320 px, zero axe AA violations,
consistent use of TanStack Query and colour tokens, dark mode wired. The problems are speed on
slow networks, states that mislead, small touch targets, and styling that lives inline in pages
instead of in a design system, which is why visual polish has been hard to apply evenly.

| # | Finding | Severity | Fix |
|---|---|---|---|
| 1 | One 356 KB JS bundle (102 KB gzip); first paint 8.5 s on slow 3G | High | #14 (code splitting): 82 KB, 6.4 s |
| 2 | Failed requests show the **empty** state ("Nothing waiting for you", "You're not in any groups") | High | State-fixes PR (`ErrorState`) |
| 3 | Touch targets under 44 px on every screen | Medium | #15 (hit areas); real sizes in the design system |
| 4 | Profile jumps while consents load (CLS 0.11 at 360 px; "good" is < 0.1) | Medium | State-fixes PR (skeleton) |
| 5 | Spinners rather than skeletons for loading lists | Medium | #15 (`SkeletonList`), then per screen |
| 6 | Styles inline in pages; 10+ font sizes; no shared list row or money component | Medium | #15 (component library on tokens) |
| 7 | Buttons nested inside links (CSV, PDF, Statement, Download my data) | Medium | #15 (`ButtonLink`, `ButtonAnchor`), state-fixes PR |
| 8 | Sheet doesn't move or trap focus; Tabs have no arrow-key support | Medium | #15 |
| 9 | No `prefers-reduced-motion` handling | Low | #15 |
| 10 | Google Fonts stylesheet blocks first render | Medium | After the typeface decision: self-host a subset woff2 |
| 11 | No visual regression tests | Medium | #16 (snapshots at 360 and 1440 px) |

## Findings

### 1. Bundle size and first paint

| Chunk | Before | After #14 |
|---|---|---|
| Everything | 355.5 KB (102.1 KB gzip), one file | |
| React + router | | 165 KB (53.8 KB gzip), cached across deploys |
| TanStack Query | | 38 KB (11.4 KB gzip) |
| App shell | | 30 KB (9.4 KB gzip) |
| Icons | | 18 KB (3.6 KB gzip) |
| Largest screens | | Group 8.5, Ops 6.5, Loans 4.4, Auth 3.3 KB gzip |

From source maps, about 150 KB of the old bundle was page code a user only needs one screen of
(Group 39 KB, Ops 25 KB of source). Sign-in now loads ~82 KB gzip, and the ops console is never
downloaded by members. Signed-in users prefetch the main screens while idle, skipped under
Save-Data.

First paint, `/signin`, slow 3G profile: **8.5 s → 6.4 s**. What's left is the React chunk and the
render-blocking Google Fonts CSS (finding 10). Target after the font change: under 5 s.

### 2. Error states fall through to empty states

Home (groups), Groups, Approvals, Loans and Savings render
`isLoading ? spinner : items.length ? list : <Empty/>`. When the request fails, `items` is
undefined and the user is told there is nothing there. For an official, "Nothing waiting for
you" during an outage is wrong and risky. The detail screens (request, loan, invite) do show the
error. Fix: every query renders four states (loading → skeleton, error → `ErrorState` with retry,
empty, data), as documented in `apps/web/src/components/ui/README.md`.

### 3. Touch targets

Below 44 × 44 px at 360 px (WCAG 2.5.5 AAA; Android/iOS guidance 48/44):

| Element | Size |
|---|---|
| Header icons (notifications, profile, ops) | 36 × 36 |
| Demo button (header) | 72 × 28 |
| Tabs (group, ops) | 32 px tall |
| Small buttons (CSV, PDF, Withdraw, Save, Statement, Edit) | 36 px tall |
| Text links: "See all", "New group", "Create an account", "Sign in", "Apply for a loan", "Download my data" | ~20 px tall |
| Back links (auth) | 36 × 36 |
| Group date filters | 36 px tall |

#15 adds invisible 44 px hit areas to small buttons, tabs and the sheet's close button without
changing the look. Real sizes come with the design system.

### 4–5. Layout shift and loading

CLS was under 0.03 everywhere except **Profile: 0.11 at 320–768 px**, where the consents card
renders empty and then grows. Every list loads behind a centred spinner, so content pops in
and pushes the page down. Fix: `SkeletonList` placeholders shaped like the rows that will
arrive, and reserved space for cards that load late.

### 6. Consistency

- **Type:** 11, 12, 13.7, 14, 15, 16, 18, 20, 24, 30 and 32 px are all in use, with arbitrary
  `text-[11px]` / `text-[15px]` values. The design system should define a scale of about 6 steps.
- **Spacing:** padding mixes `p-3`, `p-3.5`, `p-4`, `px-3.5`, `py-2.5` for the same kind of row.
- **Shape:** `rounded-xl` is overridden to 0.875rem in Tailwind config; cards use
  `rounded-2xl`, sheets `rounded-t-2xl`, tabs `rounded-lg`.
- **Repeated patterns without a component:** list rows (activity, members, requests, loans,
  notifications) are hand-built in each page; amounts are formatted inline with `kes()` and
  coloured ad hoc.
- **Duplication:** `pages/Group.tsx` is 658 lines with six screens' worth of tabs; `Ops.tsx` 453.

#15 moves the primitives into `src/components/ui` (one typed file each) on CSS-variable tokens
(`src/styles/tokens.css`) and adds `Money`, `ListItem`, `Skeleton`, `EmptyState`, `ErrorState`
and `ButtonLink`. Screens migrate to them during the rebuild.

### 7–9. Accessibility beyond axe

axe finds no AA violations, but manual checks found:
- `<a><button>` nesting (CSV, PDF, Statement, Download my data): two tab stops, invalid HTML.
- `Sheet`: focus stays behind the dialog, Tab escapes it, and focus isn't returned on close.
- `Tabs`: no arrow-key navigation; every tab is a Tab stop.
- `Field` errors aren't linked to inputs (`aria-describedby`, `aria-invalid`).
- No reduced-motion handling (press scaling, pulse, transitions).

### 10. Fonts

Inter loads from `fonts.googleapis.com` as a render-blocking stylesheet: an extra DNS + TLS +
CSS round trip, then font files, before first paint on a cold load. Once the designer picks the
typeface: self-host a Latin subset as woff2, `preload` the regular weight, `font-display: swap`,
and a `size-adjust`ed fallback to avoid a layout shift on swap.

### Responsiveness

No horizontal overflow at 320, 360, 768, 1024 or 1440 px on any screen. Observations for the
designer (layout, not bugs):
- At 1024–1440 px content is a 768 px column; the top bar holds only "Notifications".
- The desktop Demo button floats at the right edge over the page background.
- At 360 px the group tabs scroll horizontally ("Members" is cut off) and activity titles wrap
  to two lines next to amounts.
- At 320 px the logo drops "Lumina" (intended) and stat labels truncate.

## Plan

**Foundations (no visual change, open now):**
1. #14 Route code splitting, idle prefetch, vendor chunks.
2. #15 Typed component library on CSS-variable tokens, with the accessibility fixes above.
3. #16 Visual snapshot tests at 360 and 1440 px on freshly seeded data.
4. State fixes: error states with retry on every list, skeletons, Profile layout shift, no
   nested interactive elements. Small, intended visual changes, with screenshots.

**After the owner picks the designer's direction:**
5. Tokens from `docs/design/system.md` into `tokens.css` and the Tailwind theme (type scale,
   spacing, elevation, colour), and self-hosted font. One PR; the visual snapshots show the
   whole-app effect.
6. Rebuild screens from `docs/design/screens/` in demo-path order: home → group → contribute
   → approvals → loans → savings → sign-up, then notifications, profile and ops. One PR per
   screen with phone and desktop before/after screenshots and a design review.
7. Split `Group.tsx` and `Ops.tsx` into per-tab modules as they are rebuilt.

**Budgets kept in CI from here on:** entry JS ≤ 90 KB gzip; CLS < 0.1 on every screen; zero
axe AA violations; DEMO.md walkthrough green at iPhone and desktop sizes.
