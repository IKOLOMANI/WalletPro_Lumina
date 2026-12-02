-- V002: double-entry ledger (BL-002, BL-031, BL-033, BL-044)
-- Amounts are integer cents (KES x 100). Every transaction's entries sum to zero.
-- Balance of an account = sum of its entries; accounts.balance is a cache kept by trigger.

create table accounts (
  id             uuid primary key default gen_random_uuid(),
  kind           text not null check (kind in ('group_wallet','group_pot','personal_wallet','savings','system')),
  code           text unique,                     -- system accounts only
  name           text not null,
  owner_user_id  uuid references users(id),
  owner_group_id uuid,                            -- FK added in V004
  allow_negative boolean not null default false,
  status         text not null default 'active' check (status in ('active','frozen','closed')),
  balance        bigint not null default 0,
  created_at     timestamptz not null default app_now(),
  check (allow_negative or balance >= 0)
);
create index on accounts (owner_user_id);
create index on accounts (owner_group_id);

insert into accounts (kind, code, name, allow_negative) values
  ('system','MPESA_FLOAT','M-Pesa float (paybill)', true),
  ('system','BANK_FLOAT','Bank settlement account', true),
  ('system','INTEREST_EXPENSE','Interest paid to savers', true),
  ('system','WHT_PAYABLE','Withholding tax payable', true),
  ('system','SUSPENSE','Suspense', true);

create table ledger_transactions (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in (
                    'contribution','savings_deposit','savings_withdrawal','payout','payout_refund',
                    'member_transfer','pot_transfer','loan_disbursement','loan_repayment','savings_offset',
                    'interest_credit','reversal','adjustment')),
  idempotency_key text not null unique,
  description     text not null,
  group_id        uuid,
  user_id         uuid references users(id),
  reverses_id     uuid unique references ledger_transactions(id),
  external_ref    text,                            -- e.g. M-Pesa receipt
  created_at      timestamptz not null default app_now()
);
create index on ledger_transactions (group_id, created_at desc);
create index on ledger_transactions (external_ref);

create table ledger_entries (
  id             bigserial primary key,
  transaction_id uuid not null references ledger_transactions(id),
  account_id     uuid not null references accounts(id),
  amount         bigint not null check (amount <> 0),
  created_at     timestamptz not null default app_now()
);
create index on ledger_entries (account_id, id desc);
create index on ledger_entries (transaction_id);

-- Keep the cached balance in step with entries. The CHECK on accounts rejects overdrafts.
create function ledger_apply_entry() returns trigger language plpgsql as $$
begin
  update accounts set balance = balance + new.amount where id = new.account_id;
  if (select status from accounts where id = new.account_id) <> 'active' then
    raise exception 'account % is not active', new.account_id using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger ledger_entries_apply after insert on ledger_entries
  for each row execute function ledger_apply_entry();

-- At commit, every transaction must have >= 2 lines summing to zero.
create function ledger_check_balanced() returns trigger language plpgsql as $$
declare s bigint; n int;
begin
  select coalesce(sum(amount),0), count(*) into s, n from ledger_entries where transaction_id = new.transaction_id;
  if s <> 0 then
    raise exception 'ledger transaction % does not balance (sum %)', new.transaction_id, s using errcode = 'P0002';
  end if;
  if n < 2 then
    raise exception 'ledger transaction % needs at least two entries', new.transaction_id using errcode = 'P0002';
  end if;
  return null;
end $$;
create constraint trigger ledger_entries_balanced after insert on ledger_entries
  deferrable initially deferred for each row execute function ledger_check_balanced();

-- A reversal must cancel a posted original in full (checked at commit).
create function ledger_check_reversal() returns trigger language plpgsql as $$
declare mismatch int;
begin
  if new.reverses_id is null then return null; end if;
  select count(*) into mismatch from (
    select account_id, sum(amount) s from ledger_entries
     where transaction_id in (new.id, new.reverses_id) group by account_id
  ) x where s <> 0;
  if mismatch > 0 then
    raise exception 'reversal % does not exactly cancel %', new.id, new.reverses_id using errcode = 'P0003';
  end if;
  return null;
end $$;
create constraint trigger ledger_reversal_exact after insert on ledger_transactions
  deferrable initially deferred for each row execute function ledger_check_reversal();

-- Append-only: no updates or deletes on ledger rows.
create function forbid_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = 'P0004';
end $$;
create trigger ledger_transactions_append_only before update or delete on ledger_transactions
  for each row execute function forbid_change();
create trigger ledger_entries_append_only before update or delete on ledger_entries
  for each row execute function forbid_change();

-- BL-044: holds against an account for pending requests. available = balance - active holds.
create table reservations (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references accounts(id),
  amount      bigint not null check (amount > 0),
  reason      text not null,
  ref_id      uuid,
  status      text not null default 'active' check (status in ('active','released','consumed')),
  created_at  timestamptz not null default app_now(),
  closed_at   timestamptz
);
create index on reservations (account_id) where status = 'active';

create view account_availability as
  select a.id, a.balance,
         coalesce((select sum(r.amount) from reservations r where r.account_id = a.id and r.status = 'active'),0) as reserved,
         a.balance - coalesce((select sum(r.amount) from reservations r where r.account_id = a.id and r.status = 'active'),0) as available
    from accounts a;
