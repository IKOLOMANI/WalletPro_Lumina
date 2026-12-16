-- V019: Send money from a personal wallet to a registered person or to a group (SCRUM-98, SCRUM-99).
-- Each transfer is one post() between ledger accounts; this table is the member-facing record
-- (reference, note, who, which wallet) and the base for per-day limits.

alter table ledger_transactions drop constraint ledger_transactions_kind_check;
alter table ledger_transactions add constraint ledger_transactions_kind_check check (kind in (
  'contribution','savings_deposit','savings_withdrawal','payout','payout_refund',
  'member_transfer','pot_transfer','loan_disbursement','loan_repayment','savings_offset',
  'interest_credit','reversal','adjustment','wallet_deposit','wallet_withdrawal','wallet_transfer',
  'p2p_transfer'));

create table wallet_transfers (
  id               uuid primary key default gen_random_uuid(),
  ref              text not null unique,
  from_user_id     uuid not null references users(id),
  from_account_id  uuid not null references accounts(id),
  to_user_id       uuid references users(id),
  to_group_id      uuid references groups(id),
  to_pot_id        uuid references group_pots(id),
  to_account_id    uuid not null references accounts(id),
  purpose          text check (purpose in ('contribution','pot','other')),
  amount           bigint not null check (amount > 0),
  note             text check (note is null or char_length(note) <= 60),
  idempotency_key  text not null,
  ledger_txn_id    uuid not null references ledger_transactions(id),
  created_at       timestamptz not null default app_now(),
  check ((to_user_id is not null) <> (to_group_id is not null)),
  unique (from_user_id, idempotency_key)
);
create index wallet_transfers_from on wallet_transfers (from_user_id, created_at desc);
create index wallet_transfers_to_user on wallet_transfers (to_user_id, created_at desc);
create trigger audit_wallet_transfers after insert on wallet_transfers for each row execute function audit_row();
