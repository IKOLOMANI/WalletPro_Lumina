-- V022: A unique account number for every group (SCRUM-105).
-- Format: GRP-<6 digits>-<Luhn check digit>, e.g. GRP-482913-7. The 6 digits are random (not a counter, so
-- not guessable) and the database enforces uniqueness. The number is assigned when the group row is
-- created, can never change, and groups are never deleted, so a number is never reused.
-- luhn_digit() comes from V017 (wallet numbers).

create function next_group_account_number() returns text language plpgsql volatile as $$
declare
  digits text;
  candidate text;
begin
  loop
    -- 100000..999999 from a cryptographically random source
    digits := (100000 + (('x' || encode(gen_random_bytes(4), 'hex'))::bit(32)::bigint % 900000))::text;
    candidate := 'GRP-' || digits || '-' || luhn_digit(digits)::text;
    exit when not exists (select 1 from groups where account_number = candidate);
  end loop;
  return candidate;
end $$;

alter table groups add column account_number text;

-- Backfill existing groups (each gets one; re-running changes nothing because only NULLs are filled).
update groups set account_number = next_group_account_number() where account_number is null;

alter table groups alter column account_number set not null;
alter table groups alter column account_number set default next_group_account_number();
alter table groups add constraint groups_account_number_key unique (account_number);
alter table groups add constraint groups_account_number_format check (account_number ~ '^GRP-[0-9]{6}-[0-9]$');

-- The number is permanent: it can't be changed, and a group row can't be deleted (so it can't be reissued).
create function groups_account_number_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'groups cannot be deleted: their account numbers are never reused';
  end if;
  if new.account_number is distinct from old.account_number then
    raise exception 'a group account number can never change';
  end if;
  return new;
end $$;
create trigger groups_account_number_guard before update of account_number or delete on groups
  for each row execute function groups_account_number_guard();
