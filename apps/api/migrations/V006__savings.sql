-- V006: savings products, accounts, accrual and statements (BL-050..054, BL-093)
create table savings_products (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  description text not null default '',
  min_balance bigint not null default 0 check (min_balance >= 0),
  lock_days   int not null default 0 check (lock_days >= 0),
  active      boolean not null default true,
  created_at  timestamptz not null default app_now()
);

-- Rates are effective-dated; a change applies from effective_from only (BL-051).
create table savings_product_rates (
  id              uuid primary key default gen_random_uuid(),
  product_id      uuid not null references savings_products(id),
  annual_rate_bps int not null check (annual_rate_bps between 0 and 3000),
  effective_from  date not null,
  created_by      uuid references users(id),
  created_at      timestamptz not null default app_now(),
  unique (product_id, effective_from)
);
create trigger savings_rates_append_only before update or delete on savings_product_rates
  for each row execute function forbid_change();

create table savings_accounts (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users(id),
  product_id   uuid not null references savings_products(id),
  account_id   uuid not null unique references accounts(id),
  opened_at    timestamptz not null default app_now(),
  locked_until timestamptz,
  unique (user_id, product_id)
);

create table interest_accruals (
  savings_account_id uuid not null references savings_accounts(id),
  accrual_date       date not null,
  balance            bigint not null,
  annual_rate_bps    int not null,
  amount             bigint not null,      -- cents, rounded to 2 decimals of KES
  primary key (savings_account_id, accrual_date)
);

create table interest_credits (
  id                 uuid primary key default gen_random_uuid(),
  savings_account_id uuid not null references savings_accounts(id),
  period_month       date not null,       -- first day of month
  gross              bigint not null,
  tax                bigint not null,
  net                bigint not null,
  wht_rate_bps       int not null,
  ledger_txn_id      uuid references ledger_transactions(id),
  created_at         timestamptz not null default app_now(),
  unique (savings_account_id, period_month)
);

-- BL-054: group savings pots with a target and deadline.
create table group_pots (
  id            uuid primary key default gen_random_uuid(),
  group_id      uuid not null references groups(id),
  account_id    uuid not null unique references accounts(id),
  name          text not null,
  target_amount bigint not null check (target_amount > 0),
  deadline      date not null,
  created_by    uuid not null references users(id),
  created_at    timestamptz not null default app_now()
);

create trigger audit_savings_products after insert or update on savings_products for each row execute function audit_row();
create trigger audit_savings_rates after insert on savings_product_rates for each row execute function audit_row();
