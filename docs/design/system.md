# WalletPro design system — "Lumina"

Status: **direction approved by the owner (9 Dec 2026):** Lumina indigo + sunrise gold palette, Savings and Loans merged into one **Money** tab (group Loans and Pots move to the group menu), **Plus Jakarta Sans**. Component details may still be refined in design review. Mock-ups: [`mockups/`](mockups/)
(open `home.html`, `group.html`, `approvals.html`; screenshots in `mockups/screenshots/`).
Problems this fixes: [`audit.md`](audit.md).

## 1. Direction in one paragraph

**Attractive and simple.** Every screen has **one hero number** (what's in the pot, what I owe,
what needs my approval) and **one obvious next action**. Everything else steps back. The look is
a deep **Lumina indigo** for trust and authority, with **sunrise gold** for warmth and for
"this needs you", on a warm off-white canvas. M-Pesa keeps its own green and is the *only* green
button, so paying is unmistakable. Big, friendly type (Plus Jakarta Sans), rounded shapes, soft
depth, plain English with Kenyan context.

Principles
1. **One thing first.** One hero figure and one primary button per screen. If two things compete, one moves to a secondary row or a sheet.
2. **Every shilling is visible.** Amounts are always `KES 12,345`; balances explain themselves (available / on hold / lent out).
3. **Colour has a job.** Indigo = the app and its primary actions. Gold = needs your attention. Green = money in, success. M-Pesa green = pay with M-Pesa. Red = money out of your control / destructive. Never decoration.
4. **Thumb-first.** 48 px targets, primary actions in the lower half on mobile, no horizontal scrolling.
5. **Calm, not cute.** No emoji, no illustrations inside money flows. Warmth comes from colour, type and copy.

## 2. Tokens

Source of truth: [`mockups/tokens.css`](mockups/tokens.css) and [`mockups/tailwind.config.cjs`](mockups/tailwind.config.cjs).
The frontend copies these into `apps/web/src/index.css` and `apps/web/tailwind.config.ts`.
Colours are RGB channels so Tailwind opacity modifiers work (`bg-brand-500/50`).

### Colour

| Token | Hex | Use |
|---|---|---|
| `brand-50` | `#EEF0FB` | selected nav pill, info backgrounds |
| `brand-100` | `#DCE0F7` | avatar fill, step numbers |
| `brand-200` | `#B9C0EE` | secondary text **on** indigo |
| `brand-300` | `#8E99E0` | chart segment on indigo |
| `brand-500` | `#4250BD` | glow, focus ring |
| `brand-600` | `#3240A6` | links, icons, group avatar, tab indicator |
| `brand-700` | `#283489` | **primary button**, active tab text |
| `brand-800` | `#1F286B` | hero cards |
| `brand-900` | `#171D4F` | desktop sidebar |
| `brand-950` | `#0F1336` | text on gold |
| `gold-50` | `#FFF8E6` | "needs you" card, expiry banner |
| `gold-100` | `#FDEDC4` | avatar fill |
| `gold-300` | `#F8CE6E` | border of "needs you" card, text on indigo |
| `gold-400` | `#F5B941` | **accent button on indigo hero**, badges, "your turn" ring |
| `gold-800` | `#7A4A00` | text on gold-50 (≥ 7:1) |
| `pos-50 / 500 / 700` | `#E7F6EE / #16A35A / #0E7A43` | money in, paid, approved (text uses 700) |
| `neg-50 / 500 / 700` | `#FEEDEC / #E5483B / #B42318` | errors, reject, overdue (text uses 700) |
| `mpesa` | `#23852F` | **M-Pesa buttons only** (white text 4.7:1) |
| `canvas` | `#F9F8F6` | page background |
| `surface` | `#FFFFFF` | cards, sheets |
| `sunken` | `#F3F2EF` | progress track, quote boxes, inputs |
| `line` | `#E9E7E2` | dividers, input borders |
| `ink` / `ink-2` / `ink-3` | `#181715 / #524F4A / #6B6862` | text: primary / secondary / tertiary (all ≥ 4.9:1 on canvas) |

Dark mode: redefine only the role tokens (`canvas`, `surface`, `sunken`, `line`, `ink*`) as in `tokens.css`; hero cards stay indigo. Ship light first; dark mode is a later ticket.

Removed: `--good`, `--warn`, `--bad`, `--muted`, `--sub`, `mpesa: #2e7d32`. Map: `good→pos`, `bad→neg`, `warn→gold`, `sub→ink-2/ink-3`, `muted→sunken`.

### Type

Family: **Plus Jakarta Sans** (400, 500, 600, 700, 800), **self-hosted** as woff2 with `font-display: swap`
(fixes audit 2.13). Fallback `system-ui`. Numbers always tabular (`font-feature-settings: 'tnum'` on body).

| Token | Size / line | Weight | Use |
|---|---|---|---|
| `text-money-xl` | 40 / 44, −2% | 800 | the one hero amount per screen |
| `text-money-lg` | 28 / 32, −1.5% | 800 | secondary amounts (group card, request amount) |
| `text-title` | 24 / 30 | 800 | page title |
| `text-heading` | 18 / 25 | 700 | section heading, mobile top-bar title |
| `text-body` | 16 / 24 | 400–700 | default, list titles (600) |
| `text-small` | 14 / 20 | 400–700 | secondary lines, buttons in groups of 3 |
| `text-caption` | 13 / 18 | 500 | metadata, timestamps, nav labels — **smallest size allowed** |

Rules: no text under 13 px (the only exception is a 12 px number inside a count badge). No uppercase labels;
sentence case everywhere. Max two weights per component.

### Spacing, layout

- 4 px grid: `1`=4, `2`=8, `3`=12, `4`=16, `5`=20, `6`=24, `8`=32, `10`=40.
- Page gutter: 16 px mobile, 40 px desktop. Gap between sections: 20 px mobile, 32 px desktop.
- Card padding: 16 px (list cards), 20 px (hero/request cards), 28 px hero on desktop.
- Desktop (≥ 1024 px): indigo sidebar 288 px; content max-width 1152 px in **two columns** (summary + actions left, lists right). No centred phone column.
- Mobile: bottom nav 64 px + safe area; content gets `pb-24`.

### Radius

`sm` 8 (badges, M-Pesa chip) · `md` 12 (buttons, inputs, list icons tiles) · `lg` 16 (cards) · `xl` 24 (hero cards, request card, sheets) · `full` (pills, avatars, filter chips).

### Elevation

| Token | Use |
|---|---|
| `shadow-e1` | list cards, secondary buttons, chips |
| `shadow-e2` | group card, request card, primary M-Pesa button |
| `shadow-e3` | indigo hero cards only (indigo-tinted) |
| sheet | `shadow-e3` + 40% ink scrim |

No borders on cards (shadow does the work), except the gold "needs you" card.

### Icons

Lucide (already installed), **stroke 1.75**, sizes 16 (inline), 20 (buttons, list), 24 (nav, top bar). Icons in lists sit in a 40 px circle tinted by meaning (`pos-50` money in, `sunken` neutral, `gold-50` pending, `brand-50` group). Logo mark: gold tile with the `sun` icon (placeholder until a real logo is drawn).

**Product name: WalletPro Lumina** (owner decision, 10 Dec 2026). Wordmark = "WalletPro" in 800 + " Lumina" in 500, next to the gold tile: desktop sidebar, welcome screen, sign-in, website header and footer, page titles and link previews. Mobile app top bars under 400 px may show the tile alone or "WalletPro"; never drop the tile. In running text, "WalletPro" is the accepted short form after the first mention.

### Motion

150 ms ease-out for press/hover; 250 ms for sheets (slide up) and tab indicator. Amount changes after M-Pesa confirms: count-up over 400 ms. Respect `prefers-reduced-motion` (no count-up, fades only).

### Mapping from the current `apps/web` tokens (PR #15)

Use the names on the right so markup from the mock-ups lifts 1:1. Channel format: RGB (as in `mockups/tokens.css`).

| Today | Lumina | Today | Lumina |
|---|---|---|---|
| `bg` | `canvas` | `good` / `good-soft` | `pos-700` / `pos-50` (+ `pos-500` for fills) |
| `surface` | `surface` | `warn` / `warn-soft` | `gold-800` / `gold-50` (+ `gold-300/400`) |
| `muted` | `sunken` | `bad` / `bad-soft` | `neg-700` / `neg-50` (+ `neg-500`) |
| `line` | `line` | `mpesa` | `mpesa` `#23852F` (+ `mpesa-50`) |
| `ink` | `ink` | `radius-control` 14 px | `rounded-md` 12 px |
| `sub` | `ink-2` (secondary) and `ink-3` (metadata) | `radius-card` 20 px | `rounded-lg` 16 px; heroes and sheets `rounded-xl` 24 px |
| `brand` | `brand-700` (buttons), full scale `brand-50…950` | `shadow-card` | `shadow-e1` / `e2` / `e3` |
| `brand-soft` | `brand-50` / `brand-100` | `control-sm/md/lg` 36/44/48 | 44 / 48 / 56 px |
| `brand-fg` | `white` | `font-sans` | `"Plus Jakarta Sans"` (self-hosted subset woff2, 400–800) |

Type scale tokens: `text-money-xl`, `text-money-lg`, `text-title`, `text-heading`, `text-body`, `text-small`, `text-caption` (see the Type table above). Spacing: Tailwind's default 4 px scale, with the values listed under Spacing.

## 3. Copy

- Plain English, short sentences, second person. "Approve KES 8,000", not "Submit approval".
- Money: `KES 8,000` (no decimals) for whole shillings; `KES 10,352.91` only where cents are real (loan balances, interest). Never `KES 0.00` — show `KES 0`. Signs: `+KES 5,000` money in, `−KES 5,000` (true minus) money out.
- Phones: display `0712 345 678`; masked `0700 ••• 003`. `+254…` only in inputs' help text.
- Dates: `9 Dec, 14:31`; group headers "Today, 9 Dec", "Yesterday", "Mon 7 Dec". Never `mm/dd/yyyy`.
- Roles: Chairperson, Treasurer, Secretary, Member. "Chama" is fine in copy.
- Greeting: time-based ("Good morning / afternoon / evening, Wanjiku").
- Errors say what happened and what to do: "We couldn't load this loan. Check your connection and try again." + Retry.

## 4. Components

Each lists anatomy, sizes and every state. "Target" = minimum hit area 48 × 48.

### Button
| Variant | Look | Use |
|---|---|---|
| `primary` | `bg-brand-700`, white, 600–700 weight | the one main action (Approve, Send to vote, Create account) |
| `mpesa` | `bg-mpesa`, white, with white "M-PESA" chip (sm radius, mpesa text, 12 px 800) | any action that triggers an M-Pesa prompt; the **only** green button |
| `accent` | `bg-gold-400`, `text-brand-950` | primary action **on an indigo hero** only (Save) |
| `on-dark` | `bg-white/10`, white | secondary action on an indigo hero |
| `secondary` | `bg-surface shadow-e1`, ink text, brand-600 icon | secondary row (Borrow / Payout / Invite) |
| `ghost` | text `brand-600`, no fill | "See all", "New group", "Statement" |
| `danger-ghost` | text `neg-700`, no fill | Reject, Cancel request — **always opens a confirm sheet** (label ends with "…") |
| `danger` | `bg-neg-700`, white | only inside that confirm sheet |

Sizes: `lg` 56 px (one primary per screen, 17 px bold), `md` 48 px (default), `sm` 44 px (filter chips, buttons inside cards). Nothing tappable is under 44 px **visually**; invisible hit-area padding is not a substitute. Radius `md`.
Stand-alone text links ("See all", "New group", "Sign in", "Statement") are `ghost` buttons: 48 px tall (44 px minimum), padded horizontally to ≥ 44 px wide. Links inside a sentence are exempt.
States: default · hover (−6% lightness) · pressed (scale .98) · focus (2 px `brand-500` ring, 2 px offset) · loading (spinner replaces icon, label stays, width fixed) · disabled (`bg-sunken text-ink-3`, no opacity trick; pair with a helper line saying *why*).

### Money amount
`<Money value cents size="xl|lg|md" sign? />`. "KES" in the same weight, a thin space before the number. `xl` 40 px only in heroes; `lg` 28 px in cards; `md` 16 px bold in lists. In lists right-aligned, colour `pos-700` for money in, `ink` for money out, `ink-3` for pending. Never truncate an amount; truncate the title instead.

### Wallet card (SCRUM-104)
The member's own money, styled like a debit card. It's the hero on Home and at the top of the Wallet tab. Mock-up: `mockups/wallet-home.html` (screenshots `wallet-home-m/-s/-d.png`); built by `walletCard()` in `mockups/build.js`.

- **Shape:** aspect ratio **1.586 : 1** (ID-1 card); full width on mobile (328 × 207 px at 360), max **440 px** wide on desktop. Radius 20 px, `shadow-e3`.
- **Surface:** a gradient from `brand-700` (top-left) through `brand-800` to `brand-950` (bottom-right), a soft `white/10` glow top-left, and a pattern of 4 thin concentric **gold-400 / 20%** rings coming in from the bottom-right (the Lumina sun). No photos, no noise.
- **Content** (p 20 px, `justify-between`, top to bottom):
  1. **Mark:** 28 px gold tile with the sun + "WalletPro **Lumina**" (15 px, 800/500). Right: a "My wallet" pill (`white/10`, caption, `brand-100`). **This pill becomes the wallet switcher** ("My wallet ▾") when SCRUM-102 ships: same position, add a chevron and a 48 px target.
  2. **Chip mark:** 40 × 30 px, rounded 7 px, `gold-300 → gold-500` gradient with fine `brand-950/30` contact lines. Decorative (`aria-hidden`); it's a generic chip, not any network's.
  3. **Balance:** label "Balance" (caption, `brand-200`), then the amount in **30 px / 800 white**, tabular. Right: a **show/hide eye**, a 44 px circle `white/10` with `eye-off` (shown) / `eye` (hidden), `aria-label` "Hide balance" / "Show balance" and `aria-pressed`.
  4. **Holder and number:** the holder's name in **capitals** with 0.12 em tracking (13 px, 600, `brand-100`). Right: the masked wallet number "•••• 4821" (last 4 digits, same style).
- **When money is on hold** (a withdrawal in progress; SCRUM-104 AT5 "the available balance drops at once"): the big number is the **available** amount (what the member can actually use), the label changes from "Balance" to "**Available**", and a caption under the number reads "**KES 300 on hold**" (13 px, `gold-300`; 8.4:1 on `brand-800`). Example: KES 8,000 in total with KES 300 held shows **KES 7,700**, "KES 300 on hold". When the hold ends the label returns to "Balance". Same on Home and the Wallet tab; the Wallet tab also shows the on-hold chip.
- **Hidden balance:** the amount becomes "KES ••••••" and is remembered per device (`localStorage`; default: shown). The masked number stays.
- **Actions under the card** (not on it): a two-column row with **Add money** (`primary`, plus icon) and **Withdraw** (`secondary`, arrow-up-right), each 48 px.
- **Loading:** a card-shaped skeleton (same ratio and radius) in `brand-800` with two `white/10` shimmer bars where the balance and name sit. The action buttons render disabled.
- **Error:** same card shape. Line 1 "We couldn't load your wallet" (white, 16/700), line 2 the reason (`brand-200`), and **Try again** as a white 44 px button. **Never show KES 0 on an error.**
- **Not verified:** the card shows the balance, but Add money and Withdraw are disabled, with the helper line "Finish verifying your identity to add or withdraw money" linking to `/verify`.
- **Contrast (checked):** white 10.8:1 on `brand-700` (lightest corner); `brand-200` labels 6.1:1; `brand-100` name and number 8.3:1; `brand-950` on the gold tile 10.2:1. All pass WCAG AA.
- **Must not:** use Visa, Mastercard or any bank's logo, colours or card-number style (no 16-digit number, no expiry, no CVV, no contactless symbol, no network marks). It's a **wallet** card, not a payment card.

### Hero card
Indigo-800, radius `xl`, `shadow-e3`, one soft `brand-500/50` blur glow top-right. Contents: label (`text-small brand-200`) → amount (`money-xl`) → one supporting line or breakdown → up to two buttons (`accent` + `on-dark`). One per screen.

### Balance breakdown (group wallet)
Stacked bar (10 px, gap 4 px, full radius): white = available, gold = on hold. Legend below in two columns (dot + label `brand-200`, amount bold white). "Lent out" is **not** part of the wallet balance; show it below a divider: "Plus KES 10,000 lent to members". Trust line: shield icon + "Every payout needs all 3 officials".

### Card / list
Surface, radius `lg`, `shadow-e1`. List rows: 40 px tinted icon circle · title (16/600, truncate) + caption (13, `ink-3`) · amount right. Row padding 16 × 14; dividers `line`. Group rows under date headers (caption, `ink-3`, 16 px top padding). Whole row is the target.

### "Needs you" card
`gold-50` background, `gold-300` border, 48 px `gold-400` icon circle with `brand-950` icon, title 16/700, one-line caption, chevron. Appears at most once per screen, above lists. Links straight to the item.

### Tabs
Underline tabs, equal width, 48 px tall, `text-small` on mobile / `text-body` desktop, active = `brand-700` bold + 3 px `brand-600` indicator; inactive `ink-3`. **Max 4 tabs** — never scroll. Count badge = gold pill. Group screen tabs: Activity · Requests · Votes · Members (Loans and Pots move to the group menu `⋮` and to Members/Money screens; see screen specs).

### Filter chips
40 px pills; selected `bg-brand-800 text-white`, others `bg-surface shadow-e1 ink-2`. Use for Approvals (Needs you · Waiting · Done) and history filters. Month picker is a chip with calendar icon opening a month sheet (replaces native date inputs).

### Inputs
56 px tall, radius `md`, `bg-surface`, 1.5 px `line` border; focus border `brand-600` + ring. Label above (14/600), helper below (13 `ink-3`), error below (13 `neg-700`, with icon) and border `neg-500`.
Amount input: "KES" prefix 18/700 `ink-3`, value 24/800; prefilled with the agreed contribution; quick chips below (`KES 1,000` `KES 5,000` `Other`). Phone input: fixed "+254" segment is **not** used; accept `07…`/`01…` and format as you type `0712 345 678`.
Checkbox/consent: 24 px box inside a full-width 48 px+ tappable row.

### Bottom sheet
Radius `xl` top corners, 36×4 px grab handle, title 18/700 on one line (shorten: "Contribute", not "Contribute to Umoja Women Chama" — group name goes in the caption), close button 48 px. Primary action pinned to the bottom, above safe area. Scrim 40%. Esc / swipe-down closes. Desktop: centred dialog 480 px.

### Badges / status
Pill, 13/600, radius full, soft background + 700 text: `Active`/`Paid`/`Approved` (pos), `Awaiting approvals`/`Expires in 2 days` (gold), `Rejected`/`Failed`/`Overdue` (neg), `Expired`/`Draft` (sunken + ink-2). Always text, never colour alone.

### Approval seat trail
Vertical stepper, one row per official: 40 px circle + name (16/600, never truncated) + caption "Role · status". States: approved (pos-500 fill, white check), **you, waiting** (gold-400 2 px ring, gold-50 fill, "You", caption in gold-800), waiting (sunken, initials, "not yet"), rejected (neg-50 fill, neg-700 x, reason in caption). 2 px `line` connector. Under it: `primary lg` "Approve KES 8,000" and `danger-ghost` "Reject…". Already approved → replace buttons with a pos-50 note "You approved · 9 Dec, 14:31".

### Contribution progress
Card: title "December contributions" + "4 of 5 paid" (pos-700). 8 px progress bar (pos-500 on sunken). Up to 6 avatars (44 px) with a pos check badge when paid, dashed `n-300` outline when not; more than 6 → "+3" avatar. Tap opens Members filtered to unpaid (officials can "Remind").

### Avatars
Initials, 40/44 px, colour picked deterministically from {brand-100/brand-800, gold-100/gold-800, pos-50/pos-700, neg-50/neg-700} by name hash. Group avatar: rounded-`md` square, `brand-600`, white 800 initials.

### Progress / loading
Skeletons (sunken blocks with 1.2 s shimmer) in the shape of the final layout — hero, three list rows. No full-page spinner after the first paint. Buttons show their own spinner.
Skeletons reserve the final height of what they stand in for (e.g. the consents list on Profile), so nothing shifts when data arrives (target CLS < 0.05). Shimmer off with `prefers-reduced-motion`.

### Empty states
Centred in the card: 56 px tinted icon circle, title 16/700, one sentence, optional one button. Copy depends on the viewer (e.g. Approvals for an official with nothing pending: "You're all caught up. New payout and loan requests will appear here.").

### Error state
**A failed request never shows the empty state.** "Nothing waiting for you" is only for a successful, empty response; a failed one shows this error state in the same place (whole page) or as an inline row in that section (partial failure).
Card with `neg-50` icon circle, "We couldn't load this page", one-line reason, `primary` **Try again** + `ghost` **Go home**, and a small reference code (`ref 3F2A`) for support. Inline form errors per field; toast only for background events.

### Navigation
Header icon buttons (bell, avatar, back, `⋮`) are 48 × 48 px. Tabs are 48 px tall.
Mobile: top area belongs to the page (greeting or back + title + `⋮`); bottom nav **4 items**: Home · Groups · Approvals · **Wallet** (owner, 13 Dec: no personal savings; the Wallet tab holds the wallet card, transactions and Loans). Active item: indigo-100 pill behind the icon, indigo-700 label. Badge: gold pill.
Desktop: indigo-900 sidebar with gold logo tile, 48 px items, active `bg-white/10`; user card at the bottom; notifications bell top-right of content. Ops users get an extra "Operations" item under a divider. Demo button: bottom-left inside the sidebar on desktop, inside the profile sheet on mobile (not floating over content).

## 5. Accessibility checklist (applies to every component)
- Text contrast ≥ 4.5:1 (tokens above are chosen for it); large amounts ≥ 3:1.
- Targets ≥ 48 × 48 px; 8 px between adjacent targets.
- Focus visible on everything (`brand-500` ring).
- Status never by colour alone (text + icon).
- Works at 200% text size: amounts may wrap below labels; nothing overlaps.
- `aria-live="polite"` on the M-Pesa waiting state and on balance changes.

## 6. Rollout order (for the frontend engineer)
1. Tokens + font + `Button`, `Money`, `Card`, `Badge`, `Avatar`, skeleton, error state (no screen changes yet beyond the new look).
2. App shell: 4-item bottom nav, indigo sidebar, Demo button placement.
3. Home → Group → Contribute sheet → Approvals/Request (demo path, in that order).
4. Loans, Savings (Money tab), Sign-up/Sign-in.
5. Ops console (desktop-first; same tokens, denser tables allowed at 14 px).
