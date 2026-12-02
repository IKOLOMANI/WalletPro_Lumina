-- V003: append-only audit log (BL-004). The app sets app.actor_id per transaction.
create table audit_log (
  id          bigserial primary key,
  occurred_at timestamptz not null default app_now(),
  actor_id    uuid,
  action      text not null,
  entity_type text not null,
  entity_id   text,
  details     jsonb not null default '{}'::jsonb,
  reason      text
);
create index on audit_log (entity_type, entity_id);
create index on audit_log (occurred_at desc);
create trigger audit_log_append_only before update or delete on audit_log
  for each row execute function forbid_change();

create function audit_actor() returns uuid language sql stable as $$
  select nullif(current_setting('app.actor_id', true), '')::uuid
$$;

-- Generic row-change auditor for money and membership tables.
create function audit_row() returns trigger language plpgsql as $$
begin
  insert into audit_log (actor_id, action, entity_type, entity_id, details)
  values (audit_actor(), lower(tg_op), tg_table_name,
          coalesce((to_jsonb(new)->>'id'), (to_jsonb(new)->>'group_id') || ':' || coalesce(to_jsonb(new)->>'user_id', to_jsonb(new)->>'seat')),
          case when tg_op = 'UPDATE' then jsonb_build_object('before', to_jsonb(old), 'after', to_jsonb(new))
               else to_jsonb(new) end);
  return new;
end $$;

create trigger audit_ledger_transactions after insert on ledger_transactions
  for each row execute function audit_row();
create trigger audit_reservations after insert or update on reservations
  for each row execute function audit_row();
create trigger audit_accounts after update of status on accounts
  for each row execute function audit_row();
