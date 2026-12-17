# Create a group, elect the chair, nominate officials (owner requirement, 12 Dec 2026)

**Change:** the person who creates a group is **not** automatically the Chairperson. The **members vote for the
Chair**. The new Chair then **nominates the Treasurer and the Secretary**, who **accept or reject**. The group
becomes **Active** (money can move) only when all three seats are filled, as today.

## Stages (shown as a stepper on the group screen until Active)

```
1 Invite members  →  2 Elect a chair  →  3 Treasurer & Secretary  →  Active
```

The group screen shows this stepper in place of the wallet hero, with the current step highlighted, plus a one-line
explanation and the one action for that step. Members can't contribute or move money until the group is Active
(existing rule).

### 1. Create and invite (`/groups/new`)
- Fields: **Group name**, **What is it for?**, **Contribution** (KES) + **How often** (Weekly / Monthly) + **Due day** (day of month, or weekday). The due day is new; it drives `payment-status.md`.
- An info card under the fields: "**Your members will vote for a Chairperson.** The Chair then chooses a Treasurer and a Secretary. Money can move once all three have accepted."
- **Create group**, then the **Invite members** sheet (link + phone, as now).
- The creator is shown as "**Founder**". That's a label only, with no official powers: before a Chair exists, the founder can invite members and start the election, nothing else.
- The minimum to start the election is **3 members** including the founder (three seats must be filled). Until then: "Invite at least 2 more people to start electing a Chair."

### 2. Elect a chair
**Start:** once there are ≥ 3 members, the founder sees **Start chair election** (any member can start it if the founder hasn't within **TBC by owner**, suggest 7 days). Starting opens a **nomination window** (**TBC by owner**, suggest 24 hours).

**Nominations:**
- Any member can **stand** ("I'd like to be Chair") or **nominate another member**. A nominee must **accept** to appear on the ballot ("Otieno nominated you for Chairperson. **Accept** · **Decline**").
- The election card on the group screen and in Votes shows the candidates as they accept, with the time left.
- With **one candidate** when the window closes, they still face a yes/no vote (keeps the "members decide" rule). With **none**, the window reopens and members are notified.

**Voting:**
- A ballot card in **Group → Votes** (same component as loan votes): each candidate as a large 56 px row with avatar, name, and "Nominated by Amina" or "Standing". Pick one, then **Cast my vote**, confirmed with the passcode.
- One vote per member. The founder and candidates vote too. You can change your vote until the vote closes (**TBC by owner**; suggest yes).
- **Secret ballot:** show the counts and turnout, never who voted for whom (**TBC by owner**; the spec assumes secret).
- The window and quorum come from the existing settings: voting window `vote_ttl_hours` (currently 72 h) and the group's quorum (default 50% of members). A live bar shows "**3 of 5 voted** · needs 3 to count".
- **Result:** the candidate with the most votes wins if quorum is met. **Tie:** a runoff between the tied candidates for 24 h (**TBC by owner**). Quorum not met: "Not enough members voted", and the founder can restart.
- Result notification to all: "Wanjiku Kamau was elected Chairperson of Umoja Women Chama (4 of 5 votes)."
- The elected Chair must **accept** the seat (consistent with the other seats). If they decline, the runner-up is offered the seat; if none, the election restarts.

### 3. Treasurer and Secretary
- The Chair sees two seat cards, **Treasurer** and **Secretary**, each with **Nominate**. Nominating opens a member picker (members only, and not the Chair).
- The nominee gets: "Wanjiku (Chairperson) nominated you as Treasurer of Umoja Women Chama. The Treasurer approves every payout with the Chair and Secretary." **Accept** · **Decline**, with an optional reason.
- Declined: the seat card shows "Grace declined" and **Nominate someone else**. Pending: "Waiting for Grace to reply · nominated 2h ago" with **Withdraw nomination**.
- Nominations expire after **TBC by owner** (suggest 72 h, like other requests); the Chair is notified.
- When both have accepted: the group becomes **Active**. Everyone is notified ("Umoja Women Chama is active. Officials: Wanjiku (Chair), Otieno (Treasurer), Amina (Secretary)."), and the stepper is replaced by the wallet hero with a one-time celebration banner.

## Later changes of officials

Unchanged: the existing **replace_official** member vote. Re-electing a Chair uses the same election flow (stage 2) started from Group ⋮ → Officials.

## Copy

- Status chips: "Inviting members" · "Choosing a chair" · "Choosing officials" · "Active".
- Never call the founder an official. On the members list, the founder shows "Founder" (sunken badge) until they hold a seat.

## States

Each stage: loading, empty (no candidates yet: "No one is standing yet. **Stand for Chair** or nominate someone."), error (Try again). The stepper shows a check for each completed stage, with the date.

## API needs

- **[API]** Group creation **without** an automatic chairperson seat; the creator gets a `founder` flag. Group statuses: `inviting | electing_chair | choosing_officials | active`.
- **[API]** A chair election as a new proposal kind (`elect_chair`) with candidates: start, stand/nominate, accept candidacy, cast or change a vote, close, tie runoff, winner accepts. It reuses `vote_ttl_hours` and the group `quorum_bps`. Votes are stored without exposing who voted for whom.
- **[API]** Treasurer and Secretary nominations restricted to the Chair (the existing `officials/nominate` and `respond` endpoints, with the permission changed), plus withdraw and expiry.
- **[API]** A `due_day` on groups.
- **TBC by owner (governance):** the nomination window, who can start the election if the founder doesn't, secret ballot, changing votes, the tie rule, and nomination expiry. Existing **demo data** has creators as Chair, so a migration note is needed for existing groups: they keep their current officials.

## Acceptance checks

- C1 Creating a group never gives the creator a seat; they're shown as Founder.
- C2 The election can't start with fewer than 3 members. Candidates appear only after accepting.
- C3 Every member gets one vote. The tally shows counts and turnout, not who voted for whom.
- C4 The winner needs quorum and the most votes; ties and no-quorum follow the stated rules; the winner must accept.
- C5 Only the Chair can nominate the Treasurer and Secretary. Nominees can accept or decline. A decline lets the Chair nominate someone else.
- C6 The group becomes Active only when all three seats are accepted. Contributions and payouts are blocked until then, with the stepper explaining why.
