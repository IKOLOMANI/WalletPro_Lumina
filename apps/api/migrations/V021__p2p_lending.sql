-- V021: Peer-to-peer lending on the lender's terms (SCRUM-100).
-- An offer holds the lender's money (reserve()) until the borrower accepts, declines, or it expires or is
-- withdrawn. Accepting posts lender wallet -> borrower wallet once and creates the loan and its schedule.
-- Rate, period and fee limits are config (not final: legal to confirm). The feature is OFF unless
-- platform_settings.p2p_lending_enabled is true.

alter table ledger_transactions drop constraint ledger_transactions_kind_check;
alter table ledger_transactions add constraint ledger_transactions_kind_check check (kind in (
  'contribution','savings_deposit','savings_withdrawal','payout','payout_refund',
  'member_transfer','pot_transfer','loan_disbursement','loan_repayment','savings_offset',
  'interest_credit','reversal','adjustment','wallet_deposit','wallet_withdrawal','wallet_transfer',
  'p2p_transfer','p2p_loan_disbursement','p2p_loan_repayment'));

create table p2p_offers (
  id               uuid primary key default gen_random_uuid(),
  ref              text not null unique,
  lender_id        uuid not null references users(id),
  borrower_id      uuid not null references users(id),
  from_account_id  uuid not null references accounts(id),
  principal        bigint not null check (principal > 0),
  rate_bps         int not null check (rate_bps >= 0),          -- % of the principal for the WHOLE period, in basis points
  term_count       int not null check (term_count > 0),
  term_unit        text not null check (term_unit in ('weeks','months')),
  repayment        text not null check (repayment in ('single','instalments')),
  late_fee_bps     int not null default 0 check (late_fee_bps >= 0), -- one-off % of a missed instalment; 0 = none
  note             text check (note is null or char_length(note) <= 120),
  status           text not null default 'offered' check (status in ('offered','accepted','declined','expired','withdrawn')),
  reservation_id   uuid references reservations(id),
  expires_at       timestamptz not null,
  decided_at       timestamptz,
  decline_reason   text check (decline_reason is null or char_length(decline_reason) <= 200),
  idempotency_key  text not null,
  created_at       timestamptz not null default app_now(),
  check (lender_id <> borrower_id),
  unique (lender_id, idempotency_key)
);
create index p2p_offers_borrower on p2p_offers (borrower_id, status);
create index p2p_offers_lender on p2p_offers (lender_id, status);
create trigger audit_p2p_offers after insert or update of status on p2p_offers for each row execute function audit_row();

create table p2p_loans (
  id              uuid primary key default gen_random_uuid(),
  offer_id        uuid not null unique references p2p_offers(id),
  lender_id       uuid not null references users(id),
  borrower_id     uuid not null references users(id),
  lender_account_id   uuid not null references accounts(id),
  borrower_account_id uuid not null references accounts(id),
  principal       bigint not null,
  interest_total  bigint not null check (interest_total >= 0),
  late_fee_bps    int not null default 0,
  status          text not null default 'active' check (status in ('active','repaid')),
  overdue_flag    boolean not null default false,
  disbursed_txn_id uuid not null references ledger_transactions(id),
  disbursed_at    timestamptz not null default app_now(),
  repaid_at       timestamptz
);
create index p2p_loans_lender on p2p_loans (lender_id, status);
create index p2p_loans_borrower on p2p_loans (borrower_id, status);
create trigger audit_p2p_loans after insert or update of status, overdue_flag on p2p_loans for each row execute function audit_row();

create table p2p_installments (
  id          uuid primary key default gen_random_uuid(),
  loan_id     uuid not null references p2p_loans(id),
  n           int not null,
  due_date    date not null,
  amount_due  bigint not null check (amount_due > 0),
  late_fee    bigint not null default 0 check (late_fee >= 0),
  amount_paid bigint not null default 0 check (amount_paid >= 0),
  paid_at     timestamptz,
  unique (loan_id, n)
);

create table p2p_payments (
  id             uuid primary key default gen_random_uuid(),
  loan_id        uuid not null references p2p_loans(id),
  amount         bigint not null check (amount > 0),
  ledger_txn_id  uuid not null references ledger_transactions(id),
  created_at     timestamptz not null default app_now()
);

create table p2p_reminders (
  loan_id   uuid not null references p2p_loans(id),
  day       date not null,
  sent_by   uuid not null references users(id),
  primary key (loan_id, day)
);

insert into platform_settings (key, value) values ('p2p_lending_enabled', 'false') on conflict (key) do nothing;
