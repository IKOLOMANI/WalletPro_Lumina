-- V018: Multiple personal wallets (SCRUM-102). Each wallet is its own personal_wallet ledger
-- account; user_wallets holds what the member sees (name, colour, target) and which one is Main.

create table user_wallets (
  account_id     uuid primary key references accounts(id),
  user_id        uuid not null references users(id),
  name           text not null check (char_length(name) between 2 and 30),
  colour         text,
  target_amount  bigint check (target_amount is null or target_amount > 0),
  target_date    date,
  is_main        boolean not null default false,
  position       int not null default 0,
  created_at     timestamptz not null default app_now(),
  closed_at      timestamptz
);
create unique index user_wallets_one_main on user_wallets (user_id) where is_main;
create unique index user_wallets_name_unique on user_wallets (user_id, lower(name)) where closed_at is null;
create index user_wallets_user on user_wallets (user_id);
create trigger audit_user_wallets after insert or update or delete on user_wallets for each row execute function audit_row();

-- Every existing personal wallet becomes that member's Main.
insert into user_wallets (account_id, user_id, name, is_main, position)
select id, owner_user_id, 'Main', true, 0 from accounts where kind = 'personal_wallet';

-- More than one personal_wallet account per user is now allowed.
drop index one_personal_wallet_per_user;

-- Moves between a member's own wallets.
alter table ledger_transactions drop constraint ledger_transactions_kind_check;
alter table ledger_transactions add constraint ledger_transactions_kind_check check (kind in (
  'contribution','savings_deposit','savings_withdrawal','payout','payout_refund',
  'member_transfer','pot_transfer','loan_disbursement','loan_repayment','savings_offset',
  'interest_credit','reversal','adjustment','wallet_deposit','wallet_withdrawal','wallet_transfer'));

-- An M-Pesa top-up can go to a chosen wallet (null = Main).
alter table mpesa_stk_requests add column wallet_account_id uuid references accounts(id);
