-- V004: groups, members, officials, invitations, proposals and votes (BL-020..026)
create table groups (
  id                     uuid primary key default gen_random_uuid(),
  name                   text not null check (length(trim(name)) between 3 and 80),
  purpose                text not null,
  contribution_amount    bigint not null check (contribution_amount > 0),
  contribution_frequency text not null check (contribution_frequency in ('weekly','monthly')),
  status                 text not null default 'pending_officials'
                         check (status in ('pending_officials','active','closed')),
  per_txn_limit          bigint not null default 25000000,      -- KES 250,000
  wallet_account_id      uuid references accounts(id),
  created_by             uuid not null references users(id),
  created_at             timestamptz not null default app_now(),
  activated_at           timestamptz
);
alter table accounts add constraint accounts_owner_group_fk foreign key (owner_group_id) references groups(id);

create table group_members (
  group_id  uuid not null references groups(id),
  user_id   uuid not null references users(id),
  status    text not null default 'active' check (status in ('active','left','removed')),
  joined_at timestamptz not null default app_now(),
  left_at   timestamptz,
  primary key (group_id, user_id)
);
create index on group_members (user_id);

-- Three official seats per group. A seat is vacant, nominated (awaiting acceptance) or accepted.
create table official_seats (
  group_id     uuid not null references groups(id),
  seat         text not null check (seat in ('chairperson','treasurer','secretary')),
  user_id      uuid references users(id),
  status       text not null default 'vacant' check (status in ('vacant','nominated','accepted')),
  nominated_at timestamptz,
  accepted_at  timestamptz,
  primary key (group_id, seat),
  check ((status = 'vacant') = (user_id is null))
);
create unique index official_one_seat_per_user on official_seats (group_id, user_id) where user_id is not null;

create table invitations (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references groups(id),
  invited_by  uuid not null references users(id),
  kind        text not null check (kind in ('phone','link')),
  phone       text,
  token       text not null unique,
  status      text not null default 'pending' check (status in ('pending','accepted','declined','revoked')),
  expires_at  timestamptz not null,
  created_at  timestamptz not null default app_now(),
  responded_by uuid references users(id),
  responded_at timestamptz,
  check ((kind = 'phone') = (phone is not null))
);
create index on invitations (phone) where status = 'pending';

-- Proposals cover governance (remove member, replace official) and loan votes.
create table proposals (
  id               uuid primary key default gen_random_uuid(),
  group_id         uuid not null references groups(id),
  kind             text not null check (kind in ('remove_member','replace_official','loan')),
  subject_user_id  uuid references users(id),
  seat             text check (seat in ('chairperson','treasurer','secretary')),
  replacement_user_id uuid references users(id),
  loan_id          uuid,
  quorum_bps       int not null default 5000,
  status           text not null default 'open' check (status in ('open','passed','failed')),
  created_by       uuid not null references users(id),
  created_at       timestamptz not null default app_now(),
  closes_at        timestamptz not null,
  decided_at       timestamptz,
  result           jsonb
);
create index on proposals (group_id, status);

create table votes (
  proposal_id uuid not null references proposals(id),
  user_id     uuid not null references users(id),
  in_favour   boolean not null,
  created_at  timestamptz not null default app_now(),
  primary key (proposal_id, user_id)
);

create trigger audit_groups after insert or update of status on groups for each row execute function audit_row();
create trigger audit_group_members after insert or update on group_members for each row execute function audit_row();
create trigger audit_official_seats after update on official_seats for each row execute function audit_row();
create trigger audit_proposals after insert or update of status on proposals for each row execute function audit_row();
