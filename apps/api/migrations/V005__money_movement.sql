-- V005: M-Pesa (simulated), outflow requests and approvals, payouts, notifications (BL-030..045)
create table mpesa_stk_requests (
  id                  uuid primary key default gen_random_uuid(),
  checkout_request_id text not null unique,
  user_id             uuid not null references users(id),
  phone               text not null,
  amount              bigint not null check (amount > 0),
  purpose             text not null check (purpose in ('group_contribution','savings_deposit','loan_repayment')),
  group_id            uuid references groups(id),
  savings_account_id  uuid,
  loan_id             uuid,
  status              text not null default 'pending' check (status in ('pending','succeeded','failed')),
  result_code         int,
  result_desc         text,
  receipt             text unique,
  callback_count      int not null default 0,
  ledger_txn_id       uuid references ledger_transactions(id),
  created_at          timestamptz not null default app_now(),
  completed_at        timestamptz
);
create index on mpesa_stk_requests (user_id, created_at desc);

-- What the payment partner says happened. Used by daily reconciliation (BL-071).
create table partner_statement_lines (
  id          uuid primary key default gen_random_uuid(),
  channel     text not null check (channel in ('mpesa_c2b','mpesa_b2c','bank')),
  receipt     text not null unique,
  amount      bigint not null,
  occurred_at timestamptz not null default app_now(),
  note        text
);

create table outflow_requests (
  id                uuid primary key default gen_random_uuid(),
  group_id          uuid not null references groups(id),
  source_account_id uuid not null references accounts(id),
  kind              text not null check (kind in ('payout_mpesa','payout_bank','member_transfer','loan_disbursement','pot_withdrawal')),
  amount            bigint not null check (amount > 0),
  recipient_user_id uuid references users(id),
  recipient_phone   text,
  bank_details      jsonb,
  reason            text not null,
  loan_id           uuid,
  status            text not null default 'pending'
                    check (status in ('pending','approved','rejected','expired','processing','paid','failed')),
  reservation_id    uuid references reservations(id),
  ledger_txn_id     uuid references ledger_transactions(id),
  failure_reason    text,
  created_by        uuid not null references users(id),
  created_at        timestamptz not null default app_now(),
  expires_at        timestamptz not null,
  decided_at        timestamptz
);
create index on outflow_requests (group_id, created_at desc);

create table approvals (
  request_id uuid not null references outflow_requests(id),
  seat       text not null check (seat in ('chairperson','treasurer','secretary')),
  user_id    uuid not null references users(id),
  decision   text not null check (decision in ('approve','reject')),
  reason     text,
  created_at timestamptz not null default app_now(),
  primary key (request_id, seat),
  unique (request_id, user_id),
  check (decision = 'approve' or coalesce(length(trim(reason)),0) > 0)
);

create table payouts (
  id             uuid primary key default gen_random_uuid(),
  request_id     uuid references outflow_requests(id),
  channel        text not null check (channel in ('mpesa_b2c','bank')),
  amount         bigint not null,
  destination    text not null,
  status         text not null default 'processing' check (status in ('processing','succeeded','failed')),
  partner_ref    text unique,
  failure_reason text,
  created_at     timestamptz not null default app_now(),
  completed_at   timestamptz
);

create table notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id),
  kind       text not null,
  title      text not null,
  body       text not null,
  link       text,
  dedupe_key text unique,
  read_at    timestamptz,
  created_at timestamptz not null default app_now()
);
create index on notifications (user_id, created_at desc);

-- Simulated SMS / email / push deliveries; a real provider replaces the sender later.
create table message_outbox (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references users(id),
  channel    text not null check (channel in ('sms','email','push')),
  recipient  text not null,
  body       text not null,
  status     text not null default 'sent',
  created_at timestamptz not null default app_now()
);
create index on message_outbox (recipient, created_at desc);

create trigger audit_outflow_requests after insert or update of status on outflow_requests for each row execute function audit_row();
create trigger audit_approvals after insert on approvals for each row execute function audit_row();
create trigger audit_payouts after insert or update of status on payouts for each row execute function audit_row();
