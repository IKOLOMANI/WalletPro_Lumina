-- V008: reconciliation, monitoring, data requests, job runs (BL-071..073)
create table recon_runs (
  id          uuid primary key default gen_random_uuid(),
  run_date    date not null,
  matched     int not null,
  exceptions  int not null,
  created_at  timestamptz not null default app_now()
);

create table recon_exceptions (
  id          uuid primary key default gen_random_uuid(),
  run_id      uuid not null references recon_runs(id),
  kind        text not null check (kind in ('missing_in_ledger','missing_at_partner','amount_mismatch')),
  receipt     text not null,
  ledger_amount  bigint,
  partner_amount bigint,
  status      text not null default 'open' check (status in ('open','resolved')),
  resolution  text,
  resolved_by uuid references users(id),
  created_at  timestamptz not null default app_now(),
  resolved_at timestamptz,
  unique (receipt, kind)
);

create table monitoring_alerts (
  id          uuid primary key default gen_random_uuid(),
  rule        text not null,
  user_id     uuid references users(id),
  group_id    uuid references groups(id),
  ledger_txn_id uuid references ledger_transactions(id),
  details     text not null,
  status      text not null default 'open' check (status in ('open','dismissed','reported')),
  created_at  timestamptz not null default app_now(),
  unique (rule, ledger_txn_id)
);

create table str_reports (
  id         uuid primary key default gen_random_uuid(),
  alert_id   uuid not null references monitoring_alerts(id),
  filed_by   uuid not null references users(id),
  narrative  text not null,
  reference  text not null unique,
  created_at timestamptz not null default app_now()
);

create table data_requests (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users(id),
  kind         text not null check (kind in ('export','erasure')),
  status       text not null default 'open' check (status in ('open','completed','refused')),
  note         text,
  created_at   timestamptz not null default app_now(),
  completed_at timestamptz
);

create table job_runs (
  id       bigserial primary key,
  job      text not null,
  run_at   timestamptz not null default app_now(),
  details  jsonb not null default '{}'::jsonb
);

create trigger audit_recon_exceptions after update of status on recon_exceptions for each row execute function audit_row();
create trigger audit_monitoring_alerts after update of status on monitoring_alerts for each row execute function audit_row();
create trigger audit_str_reports after insert on str_reports for each row execute function audit_row();
create trigger audit_kyc_reviews after insert on kyc_reviews for each row execute function audit_row();
create trigger audit_data_requests after insert or update of status on data_requests for each row execute function audit_row();
