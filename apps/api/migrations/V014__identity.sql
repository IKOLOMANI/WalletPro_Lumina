-- V014: sign-up and sign-in (owner request, 12 Dec).
-- Separate first name and surname, verified email, and WebAuthn passkeys for biometric sign-in.
-- (V010-V013 are reserved by the open integrations pull requests.)

alter table users
  add column first_name             text,
  add column surname                text,
  add column other_names            text,
  add column email_verified_at      timestamptz,
  -- National ID check at sign-up (docs/design/screens/signup.md step 4).
  add column id_check_status        text check (id_check_status in ('matched','pending')),
  add column id_checked_at          timestamptz,
  -- Set when the member registers a passkey or taps "Not now" on the biometrics step.
  add column biometrics_prompted_at timestamptz;

-- Split existing names: the last word is the surname. A trailing label in brackets, like the
-- demo's "(Ops)", is not part of the name. A one-word name becomes the first name only.
with n as (select id, btrim(regexp_replace(regexp_replace(full_name, '\s*\(.*\)\s*$', ''), '\s+', ' ', 'g')) as name from users where full_name is not null)
update users u
   set first_name = case when n.name ~ '\s' then regexp_replace(n.name, '\s+\S+$', '') else n.name end,
       surname    = case when n.name ~ '\s' then substring(n.name from '(\S+)$') end
  from n where n.id = u.id;

-- A verified email belongs to one account; unverified addresses may repeat until someone verifies.
create unique index users_verified_email on users (lower(email)) where email_verified_at is not null;

create table email_verifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id),
  email       text not null,
  code_hash   text not null,
  token_hash  text not null unique,             -- the "Verify my email" link
  attempts    int not null default 0,
  expires_at  timestamptz not null,
  consumed_at timestamptz,
  created_at  timestamptz not null default app_now()
);
create index on email_verifications (user_id, created_at desc);
create index on email_verifications (lower(email)) where consumed_at is null;

-- Failed sign-ins for identifiers that match no account, so they lock exactly like real ones
-- and the response never reveals whether an account exists.
create table login_failures (
  identifier_hash text primary key,
  failures        int not null default 0,
  locked_until    timestamptz,
  updated_at      timestamptz not null default app_now()
);

-- Forgotten passcode: a code by SMS or email, then a one-time token to set the new passcode.
create table passcode_resets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references users(id),         -- null when the identifier matched no account
  identifier_hash text not null,                 -- for resend limits, whether or not it matched
  channel     text not null check (channel in ('sms','email')),
  code_hash   text not null,
  attempts    int not null default 0,
  expires_at  timestamptz not null,
  verified_at timestamptz,
  token_hash  text unique,
  consumed_at timestamptz,
  created_at  timestamptz not null default app_now()
);
create index on passcode_resets (identifier_hash, created_at desc);

create table webauthn_credentials (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id),
  credential_id text not null unique,            -- base64url, as the browser reports it
  public_key    bytea not null,                  -- COSE public key
  counter       bigint not null default 0,
  transports    text[] not null default '{}',
  name          text not null default 'Passkey',
  created_at    timestamptz not null default app_now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);
create index on webauthn_credentials (user_id) where revoked_at is null;

create table webauthn_challenges (
  id          uuid primary key default gen_random_uuid(),
  purpose     text not null check (purpose in ('register','login')),
  user_id     uuid references users(id),
  challenge   text not null,
  expires_at  timestamptz not null,
  consumed_at timestamptz,
  created_at  timestamptz not null default app_now()
);

create trigger audit_webauthn_credentials after insert or update of revoked_at on webauthn_credentials
  for each row execute function audit_row();

-- Existing members have already been through the old sign-up: don't send them back to new steps.
update users set id_check_status = 'matched', id_checked_at = created_at where national_id_hash is not null;
update users set biometrics_prompted_at = created_at where pin_hash is not null;
