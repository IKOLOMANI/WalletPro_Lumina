-- V013: import real M-Pesa statements into partner_statement_lines for reconciliation (SCRUM-51 / BL-071).
create table statement_imports (
  id          uuid primary key default gen_random_uuid(),
  source      text not null check (source in ('mpesa_org_portal_csv')),
  file_name   text,
  imported_by uuid references users(id),
  rows_total  int not null,
  inserted    int not null,
  duplicates  int not null,
  skipped     int not null,
  fees        bigint not null default 0,
  period_from timestamptz,
  period_to   timestamptz,
  created_at  timestamptz not null default app_now()
);

-- 'simulator' lines are played by the demo partner; imported lines carry the import and the
-- M-Pesa receipt (the line's `receipt` is the ledger reference it reconciles against).
alter table partner_statement_lines
  add column source        text not null default 'simulator',
  add column import_id     uuid references statement_imports(id),
  add column mpesa_receipt text;
create index on partner_statement_lines (mpesa_receipt);
create trigger audit_statement_imports after insert or update on statement_imports for each row execute function audit_row();
