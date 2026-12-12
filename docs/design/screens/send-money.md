# Send money: to a person or a group (owner requirements, 12 Dec 2026)

**Goal:** send money to **another registered WalletPro member** or **pay into a group** in under 20 seconds,
always seeing exactly who receives it before confirming.

Entry points: Home **Send** (Person tab), Home **Pay a group** (Group tab), wallet detail **Send** (that wallet
preselected), and the group screen's Contribute (which keeps its own M-Pesa flow, `contribute.md`).

## Flow (one full-screen flow on mobile, a 520 px dialog on desktop)

**Step 1: To whom?** Segmented control **Person | Group** at the top.

- **Person:**
  - Search field "Name or phone number".
  - Under it: **Recent** (the last 5 people you sent to), then **People in your groups** (A–Z, with group chips).
  - Typing a full phone number looks up the account. Found: a row with avatar, **registered name** ("Wanjiku K. Kamau") and the masked phone `0712 ••• 678`. Not on WalletPro: "**0712 345 678** isn't on WalletPro Lumina yet. **Invite them**" (invite by SMS; you can't send money to someone unregistered).
  - Only identity-verified members can receive. Unverified: "This member hasn't finished verifying their identity, so they can't receive money yet."
- **Group:** your groups, in the same order as Home. Each row shows the group name, your role and, if your contribution for this period is due, a gold "December contribution due · KES 5,000" chip. Picking a group asks **What is it for?**:
  - **Contribution**: prefilled with the agreed amount for this period
  - **A pot**: pick the pot
  - **Other payment into the group wallet**: reason required

**Step 2: How much?**
- Amount input (formats as you type), with quick chips where useful (the agreed contribution, KES 500 / 1,000 / 5,000).
- **From:** a wallet picker (default Main; shows each wallet's balance) **or M-Pesa** ("Pay with M-Pesa: we'll send a prompt to your phone"). M-Pesa uses the existing STK flow.
- **Note** (optional for a person, required for "Other payment" to a group): "What's it for?", up to 60 chars, shown to the recipient.
- Over-balance: "You have KES 12,500 in Main. Choose another wallet, use M-Pesa or lower the amount."

**Step 3: Check and confirm** (review card)
- "You're sending **KES 2,000**"
- To: avatar plus the **full registered name** and the masked phone, or the group name plus "Contribution · December".
- From: Main wallet (KES 12,500 → KES 10,500 after) or M-Pesa 0712 ••• 678.
- Fee: "**Free**" or the fee amount (**fee schedule TBC by owner**; whatever the fee is, show it here before confirming).
- Note: "School shoes".
- Primary **Send KES 2,000** opens **Confirm with passcode** (keypad sheet), or biometrics if enabled (`signin.md`). M-Pesa source: the STK prompt replaces the passcode.

**Step 4: Result**
- **Sent:** a green check, "KES 2,000 sent to Wanjiku Kamau", the reference `WP7K2Q9`, the time, then **Done** and ghost **Send again**. The recipient gets a notification and SMS: "Otieno Ochieng sent you KES 2,000 · 'School shoes'". For a group, every member is notified as for contributions.
- **Failed:** a neg circle, the reason in plain words, "No money was taken from your wallet", then **Try again**.
- **M-Pesa pending:** the same "Check your phone" states as `contribute.md`.

## Limits and safety (display only; values TBC by owner)

- Single transfer and daily limits: **TBC by owner** (show "Daily limit left: KES …" under the amount once defined).
- A transfer to someone you've never sent to before shows a gold notice on the review card: "First time sending to this person. Check the name is right."
- The review card says "Check the name before you send. If you made a mistake, contact support." (Whether and how a sent transfer can be reversed is **TBC by owner**.)

## States

- People search: loading rows; nothing found ("No members match 'Wanj'. Try a phone number."); error ("We couldn't search right now").
- Every step keeps what was entered when going Back.

## API needs

- **[API]** `GET /api/people/search?q=` returns registered, verified members (name, masked phone, avatar initials), scoped to protect privacy: exact phone match, or members of your groups.
- **[API]** `POST /api/transfers` with `{ toUserId | toGroupId + purpose (contribution | pot:id | other), amount, fromWalletId | mpesa, note, idempotencyKey }`, passcode-confirmed, through `post()`.
- **[API]** Recipient notification and SMS; a reference number per transfer.
- **TBC by owner:** fees, single and daily limits, and whether peer-to-peer transfers can be sent to unverified members (the spec assumes not).

## Acceptance checks

- M1 The review card always shows the full registered name (person) or group name and purpose before confirming.
- M2 Unregistered numbers can only be invited, never paid. Unverified members can't receive.
- M3 Over-balance amounts are blocked with the available balance shown.
- M4 Confirming needs the passcode or biometrics (or the M-Pesa PIN when paying from M-Pesa).
- M5 A group contribution sent this way counts towards "X of Y paid" for the period (`payment-status.md`).
- M6 Success shows a reference. The recipient and, for groups, all members are notified.
