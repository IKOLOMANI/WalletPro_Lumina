-- V016: My wallet (SCRUM-104). A member's own money is their personal_wallet account, loaded
-- from M-Pesa or a bank and withdrawn to M-Pesa or a bank. No individual savings for members.

-- New ledger kinds for wallet loads and withdrawals.
alter table ledger_transactions drop constraint ledger_transactions_kind_check;
alter table ledger_transactions add constraint ledger_transactions_kind_check check (kind in (
  'contribution','savings_deposit','savings_withdrawal','payout','payout_refund',
  'member_transfer','pot_transfer','loan_disbursement','loan_repayment','savings_offset',
  'interest_credit','reversal','adjustment','wallet_deposit','wallet_withdrawal'));

-- STK push can load the wallet.
alter table mpesa_stk_requests drop constraint mpesa_stk_requests_purpose_check;
alter table mpesa_stk_requests add constraint mpesa_stk_requests_purpose_check
  check (purpose in ('group_contribution','savings_deposit','loan_repayment','wallet_deposit'));

-- Stable wallet number: 10 digits, "70" + 7-digit sequence + Luhn check digit. It is also the
-- reference for bank pay-ins.
create sequence wallet_number_seq start 4821;
create function luhn_digit(digits text) returns int language sql immutable as $$
  select (10 - (sum(case when (length(digits) - i) % 2 = 0
                         then (case when d * 2 > 9 then d * 2 - 9 else d * 2 end)
                         else d end) % 10)) % 10
    from (select i, substr(digits, i, 1)::int as d from generate_series(1, length(digits)) i) s
$$;
create function next_wallet_number() returns text language sql volatile as $$
  select base || luhn_digit(base)::text from (select '70' || lpad(nextval('wallet_number_seq')::text, 7, '0') as base) b
$$;
alter table accounts add column wallet_number text unique;
update accounts set wallet_number = next_wallet_number() where kind = 'personal_wallet' and wallet_number is null;

-- Withdrawals from the wallet: funds are held with a reservation until the rail answers.
create table wallet_withdrawals (
  id               uuid primary key default gen_random_uuid(),
  ref              text not null unique,
  user_id          uuid not null references users(id),
  account_id       uuid not null references accounts(id),
  amount           bigint not null check (amount > 0),
  method           text not null check (method in ('mpesa','bank')),
  destination      text not null,                 -- phone, or bank account number
  bank_code        text,
  account_name     text,
  client_ref       text,
  reservation_id   uuid references reservations(id),
  status           text not null default 'processing' check (status in ('processing','succeeded','failed')),
  receipt          text,
  failure_reason   text,
  ledger_txn_id    uuid references ledger_transactions(id),
  created_at       timestamptz not null default app_now(),
  completed_at     timestamptz,
  unique (user_id, client_ref)
);
create index on wallet_withdrawals (user_id, created_at desc);
create trigger audit_wallet_withdrawals after insert or update of status on wallet_withdrawals
  for each row execute function audit_row();

-- Incoming bank transfers (simulated until a bank partner is signed). Idempotent on the bank's ref.
create table bank_credits (
  id               uuid primary key default gen_random_uuid(),
  transaction_ref  text not null unique,
  reference        text not null,                 -- what the payer typed: the wallet number
  amount           bigint not null check (amount > 0),
  payer_name       text,
  paid_at          timestamptz,
  status           text not null check (status in ('credited','unmatched')),
  account_id       uuid references accounts(id),
  ledger_txn_id    uuid references ledger_transactions(id),
  received_at      timestamptz not null default app_now()
);
create trigger audit_bank_credits after insert on bank_credits for each row execute function audit_row();

-- Owner decision 13 Dec: no individual savings for members (group savings come later).
-- A consented loan offset may draw on the member's wallet; off unless the owner turns it on.
insert into platform_settings (key, value) values
  ('member_savings_enabled', 'false'),
  ('loan_offset_from_wallet', 'false')
on conflict (key) do nothing;
