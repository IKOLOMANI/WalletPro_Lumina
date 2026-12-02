-- V007: group loans (BL-060..068)
create table platform_settings (
  key        text primary key,
  value      jsonb not null,
  updated_by uuid references users(id),
  updated_at timestamptz not null default app_now()
);
insert into platform_settings (key, value) values
  ('loan_caps', '{"max_annual_rate_bps": 3600, "max_term_months": 24, "max_penalty_monthly_bps": 500}'),
  ('wht_rate_bps', '1500'),
  ('default_savings_rate_bps', '700'),
  ('approval_ttl_hours', '72'),
  ('vote_ttl_hours', '72'),
  ('invite_ttl_days', '7');
create trigger audit_platform_settings after insert or update on platform_settings for each row execute function audit_row();

create table group_loan_rules (
  group_id            uuid primary key references groups(id),
  annual_rate_bps     int not null,
  method              text not null check (method in ('flat','reducing')),
  max_term_months     int not null,
  penalty_monthly_bps int not null,
  updated_by          uuid references users(id),
  updated_at          timestamptz not null default app_now()
);
create trigger audit_group_loan_rules after insert or update on group_loan_rules for each row execute function audit_row();

create table loans (
  id                  uuid primary key default gen_random_uuid(),
  group_id            uuid not null references groups(id),
  borrower_id         uuid not null references users(id),
  principal           bigint not null check (principal > 0),
  annual_rate_bps     int not null,
  method              text not null check (method in ('flat','reducing')),
  term_months         int not null check (term_months > 0),
  penalty_monthly_bps int not null,
  purpose             text not null,
  offset_consent      boolean not null default false,
  status              text not null default 'voting' check (status in
                      ('voting','vote_failed','awaiting_release','release_rejected','release_expired','active','repaid')),
  proposal_id         uuid references proposals(id),
  outflow_request_id  uuid references outflow_requests(id),
  overdue_flag        boolean not null default false,
  disbursed_at        timestamptz,
  created_at          timestamptz not null default app_now()
);
create index on loans (group_id, status);
create index on loans (borrower_id);
alter table proposals add constraint proposals_loan_fk foreign key (loan_id) references loans(id);
alter table outflow_requests add constraint outflow_loan_fk foreign key (loan_id) references loans(id);

create table loan_installments (
  loan_id        uuid not null references loans(id),
  n              int not null,
  due_date       date not null,
  principal_due  bigint not null,
  interest_due   bigint not null,
  principal_paid bigint not null default 0,
  interest_paid  bigint not null default 0,
  penalty_due    bigint not null default 0,
  penalty_paid   bigint not null default 0,
  primary key (loan_id, n)
);

create table loan_repayments (
  id            uuid primary key default gen_random_uuid(),
  loan_id       uuid not null references loans(id),
  amount        bigint not null check (amount > 0),
  penalty_part  bigint not null,
  interest_part bigint not null,
  principal_part bigint not null,
  source        text not null check (source in ('mpesa','savings_offset')),
  ledger_txn_id uuid references ledger_transactions(id),
  created_at    timestamptz not null default app_now(),
  check (penalty_part + interest_part + principal_part = amount)
);

create trigger audit_loans after insert or update of status, overdue_flag on loans for each row execute function audit_row();
create trigger audit_loan_repayments after insert on loan_repayments for each row execute function audit_row();
