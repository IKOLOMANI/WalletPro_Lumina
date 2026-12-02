-- V001: demo clock, users, OTP, sessions, consents, KYC  (BL-010..015, BL-070, BL-072)
create extension if not exists pgcrypto;

-- A single-row clock offset so demos can "fast-forward" time for expiry,
-- interest accrual and overdue loans. Production keeps offset_seconds = 0.
create table demo_clock (
  id boolean primary key default true check (id),
  offset_seconds bigint not null default 0
);
insert into demo_clock default values;

create function app_now() returns timestamptz
language sql stable as $$
  select now() + make_interval(secs => (select offset_seconds from demo_clock))
$$;

create table users (
  id                  uuid primary key default gen_random_uuid(),
  phone               text not null unique check (phone ~ '^\+2547[0-9]{8}$|^\+2541[0-9]{8}$'),
  full_name           text,
  email               text,
  -- BL-070: national ID kept as a keyed hash (for duplicate checks) plus AES-GCM ciphertext
  national_id_hash    text unique,
  national_id_enc     bytea,
  national_id_last4   text,
  date_of_birth       date,
  pin_hash            text,
  pin_failed_attempts int not null default 0,
  pin_locked_until    timestamptz,
  kyc_status          text not null default 'not_started'
                      check (kyc_status in ('not_started','pending','verified','failed','in_review','rejected')),
  kyc_attempts        int not null default 0,
  roles               text[] not null default '{}',   -- platform roles: ops, admin
  status              text not null default 'active' check (status in ('active','closed')),
  created_at          timestamptz not null default app_now()
);

create table otp_challenges (
  id          uuid primary key default gen_random_uuid(),
  phone       text not null,
  code_hash   text not null,
  attempts    int not null default 0,
  expires_at  timestamptz not null,
  consumed_at timestamptz,
  created_at  timestamptz not null default app_now()
);
create index on otp_challenges (phone, created_at desc);

create table sessions (
  id           uuid primary key default gen_random_uuid(),
  token_hash   text not null unique,
  user_id      uuid not null references users(id),
  stage        text not null check (stage in ('registration','full')),
  created_at   timestamptz not null default app_now(),
  last_seen_at timestamptz not null default app_now(),
  revoked_at   timestamptz
);
create index on sessions (user_id);

create table consents (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id),
  purpose     text not null check (purpose in ('terms','privacy','kyc_processing','marketing','credit_check')),
  granted     boolean not null,
  version     text not null default '2026-12',
  recorded_at timestamptz not null default app_now()
);
create index on consents (user_id, purpose, recorded_at desc);

create table kyc_checks (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references users(id),
  attempt        int not null,
  partner_ref    text not null unique,
  status         text not null default 'pending' check (status in ('pending','passed','failed')),
  failure_reason text,
  created_at     timestamptz not null default app_now(),
  decided_at     timestamptz
);

create table kyc_reviews (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id),
  reviewer_id uuid not null references users(id),
  decision    text not null check (decision in ('approve','reject')),
  reason      text not null check (length(trim(reason)) > 0),
  created_at  timestamptz not null default app_now()
);
