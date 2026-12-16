-- V020: Group payment status and reminders (SCRUM-101).
-- Status is computed from the ledger (contributions to the group wallet in the period), so there is
-- nothing to keep in sync. This table only rate-limits manual reminders (once a day per member).

create table payment_reminders (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references groups(id),
  user_id     uuid not null references users(id),
  sent_by     uuid not null references users(id),
  day         date not null,
  period      text not null,
  created_at  timestamptz not null default app_now(),
  unique (group_id, user_id, day)
);
create trigger audit_payment_reminders after insert on payment_reminders for each row execute function audit_row();

-- Owner decisions still open (safe defaults): reminder timing, and whether members see each other's amounts.
insert into platform_settings (key, value) values
  ('contribution_reminder_days_before', '3'),
  ('payment_status_amounts_visible_to_members', 'false')
on conflict (key) do nothing;
