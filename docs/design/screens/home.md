# Home (owner requirements, 12 Dec 2026)

Replaces the earlier Home spec. The **app shell** (4-item nav, sidebar, Demo placement) is unchanged; see the end of this file.

**Goal:** in 3 seconds a member sees **their own money**, **their groups' money**, and **what they can do next**:
send, pay a group, lend, and who has paid.

Owner requirements covered: personal wallet balance · group wallets listed in order · send money to a person or a
group · send to a group · lend to a peer on the lender's terms · group payment notifications (paid / not paid) ·
more than one personal wallet.

## Layout (mobile, top to bottom)

1. **Header:** avatar 44 (opens Profile) · "Good afternoon" / first name · bell 48 (unread dot).
2. **Wallet hero** (indigo, `money-xl`):
   - Label = the selected wallet's name with a switcher, "**Main wallet ▾**". Tapping it opens the **wallet switcher sheet**: each personal wallet with its balance, then "All wallets" with the total, then **+ New wallet** (see `wallets.md`).
   - Amount = that wallet's balance. Under it, in caption size: "All wallets **KES 32,500**" (only when there's more than one wallet).
   - Buttons (row of 3): **Add money** (accent gold: M-Pesa deposit sheet) · **Send** (on-dark) · **Withdraw** (on-dark: to M-Pesa).
   - Swipe left/right on the hero also changes the wallet (dots under the buttons show how many). Optional; the switcher is the accessible path.
3. **Quick actions:** 4 equal 72 px tiles, each an icon in a tinted circle plus a label:
   - **Send**: to a person or a group (`send-money.md`)
   - **Pay a group**: shortcut to Send, with "Group" preselected (`send-money.md` §Group)
   - **Lend**: peer-to-peer lending (`p2p-lend.md`)
   - **Wallets**: the list of personal wallets (`wallets.md`)
4. **Needs-you card** (gold, at most one; same rules as before, in this order): approval needed → loan offer to accept or decline → vote open (chair election or loan) → you haven't paid this period → peer-loan repayment due within 7 days → identity check pending.
5. **Contributions this period** (the payment-status summary, `payment-status.md`): one row per group, "**Umoja Women Chama** · December · **4 of 5 paid** · You ✓ paid", with a progress bar. Tap opens the group's payment status. "You haven't paid" rows lead, in gold.
6. **My groups**, listed **in order**:
   1. groups that need your action (approval, vote, unpaid contribution),
   2. then groups you pinned,
   3. then the rest by most recent activity.

   Each card: group avatar, name, your role, the **group wallet balance** (`money-lg`) and a status chip ("Active", "Choosing a chair", "Waiting for officials"). A long-press (or the ⋮ on desktop) offers **Pin to top**.
7. **Recent activity:** your own movements across wallets, groups and peer loans, grouped by day. 5 rows, then "See all".

**Desktop (≥ 1024):** two columns. Left (1.15fr): hero, quick actions, needs-you, contributions this period, my groups. Right: recent activity. The wallet switcher opens as a popover.

## Copy

- Wallet hero empty: "KES 0" with the line "Add money with M-Pesa to send, pay your group or lend."
- Quick action labels are exactly: **Send · Pay a group · Lend · Wallets**.
- Group status chips: "Active" (pos) · "Choosing a chair" (gold) · "Waiting for officials" (gold) · "Closed" (sunken).

## States

- **Loading:** a hero skeleton (indigo with lighter bars), 4 tile skeletons, 2 group cards.
- **New user with no groups:** the My groups section becomes the empty state "You're not in a group yet": **Start a group** · ghost **Join with a link**. Contributions this period is hidden.
- **Wallet balance failed to load:** the hero shows "We couldn't load your wallet" with **Try again** inside the hero (white text). Never show KES 0 on an error.
- **Identity not verified:** Send, Lend and Add money are disabled, and the needs-you card reads "Finish verifying your identity to move money" → `/verify`.

## API needs

- **[API]** Several personal wallets per user (`wallets.md`). `GET /api/wallets` returns them in order, with balances and a total.
- **[API]** Per-group contribution status for the current period: `paid_count`, `member_count`, `me_paid` and the period label (`payment-status.md`).
- **[API]** A group sort key: needs-action flag, pinned flag, last activity. Pin and unpin are per user.
- **[API]** Peer-loan offers in the needs-you feed.

## Acceptance checks

- H1 At 360 × 800 the hero, the 4 quick actions and the needs-you card are all visible without scrolling.
- H2 The wallet switcher lists every personal wallet with its balance and the total. Switching updates the hero without reloading the page.
- H3 Groups are ordered: needs-action, then pinned, then most recent activity. Pinning moves a group up straight away.
- H4 "Contributions this period" shows the group, the period, "X of Y paid" and your own status. Unpaid groups come first.
- H5 Quick actions open the right flow with the right preselection (Pay a group → Group tab).
- H6 An error never shows KES 0.

---

## App shell (unchanged)

4-item bottom nav **Home · Groups · Approvals · Money**, indigo sidebar on desktop, and the "WalletPro Lumina" wordmark rule in `system.md`. Demo tools go in the sidebar (desktop) and in Profile or the header pill (mobile).
