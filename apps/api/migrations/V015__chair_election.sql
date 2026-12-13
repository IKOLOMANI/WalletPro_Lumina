-- V015: forming a group (owner request, 12 Dec; docs/design/screens/create-group.md).
-- The creator is the founder, not the chair. Members elect the chair; the chair nominates the
-- Treasurer and Secretary, who accept or decline. The group is active when all three accept.

-- The chair election is a proposal of kind elect_chair, with candidates and secret ballots.
alter table proposals drop constraint proposals_kind_check;
alter table proposals add constraint proposals_kind_check check (kind in ('remove_member','replace_official','loan','elect_chair'));
alter table proposals
  add column phase                text check (phase in ('nominating','voting')),
  add column round                int not null default 1,
  add column nominations_close_at timestamptz;

create table election_candidates (
  proposal_id  uuid not null references proposals(id),
  user_id      uuid not null references users(id),
  nominated_by uuid not null references users(id),
  status       text not null default 'nominated' check (status in ('nominated','accepted','declined','eliminated')),
  created_at   timestamptz not null default app_now(),
  responded_at timestamptz,
  primary key (proposal_id, user_id)
);

-- One ballot per member per round. Who voted for whom is stored only to enforce one vote and
-- allow changing it; the API returns counts and the member's own choice, never other people's.
create table election_ballots (
  proposal_id  uuid not null references proposals(id),
  round        int not null,
  voter_id     uuid not null references users(id),
  candidate_id uuid references users(id),        -- null = "No" when there is a single candidate
  created_at   timestamptz not null default app_now(),
  updated_at   timestamptz not null default app_now(),
  primary key (proposal_id, round, voter_id)
);

-- Treasurer and Secretary nominations: show "Grace declined" and expire unanswered ones.
alter table official_seats
  add column nominated_by        uuid references users(id),
  add column last_declined_by    uuid references users(id),
  add column last_declined_at    timestamptz,
  add column last_decline_reason text;

-- When contributions are due: day of the month (monthly) or ISO weekday 1-7 (weekly).
alter table groups add column due_day smallint check (due_day between 1 and 31);

-- The rules still to be confirmed by the owner, with the defaults the design suggests.
insert into platform_settings (key, value) values
  ('chair_nomination_hours', '24'),           -- how long nominations stay open
  ('chair_election_founder_days', '7'),       -- after this, any member may start the election
  ('chair_election_change_vote', 'true'),     -- members may change their vote until it closes
  ('chair_election_runoff_hours', '24'),      -- tie: runoff between the tied candidates
  ('official_nomination_hours', '72')         -- an unanswered Treasurer/Secretary nomination expires
on conflict (key) do nothing;

-- Existing groups keep their current officials: nothing to migrate.
