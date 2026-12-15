-- V010: Safaricom Daraja adapter (SCRUM-24 / BL-030, SCRUM-33 / BL-043).
-- Which provider handled each request, the extra Daraja references, and the status-query bookkeeping.
alter table mpesa_stk_requests
  add column provider            text not null default 'simulator' check (provider in ('simulator','daraja')),
  add column merchant_request_id text,
  add column resolved_by         text check (resolved_by in ('callback','status_query')),
  add column query_count         int not null default 0,
  add column last_query_at       timestamptz,
  -- Daraja rows are committed before the push: sending -> sent (CheckoutRequestID known) | refused
  add column push_state          text check (push_state in ('sending','sent','refused'));
create index mpesa_stk_pending_daraja on mpesa_stk_requests (created_at) where status = 'pending' and provider = 'daraja';

-- B2C payouts are sent after the debit commits. send_state tracks the hand-off to Daraja:
--   queued  -> not yet sent (safe to send)
--   sending -> a send was attempted; if it never got an answer we do NOT resend (no double payouts)
--   sent    -> Daraja accepted it; the result callback settles it
alter table payouts
  add column provider                 text not null default 'simulator' check (provider in ('simulator','daraja')),
  add column send_state               text check (send_state in ('queued','sending','sent')),
  add column send_attempts            int not null default 0,
  add column conversation_id          text,
  add column mpesa_receipt            text unique,
  add column timed_out_at             timestamptz,
  add column attention_at             timestamptz; -- operations alerted (once)
create index payouts_queued on payouts (created_at) where send_state in ('queued','sending');

-- Every callback Daraja delivers, accepted or not, for operations and dispute handling.
create table mpesa_callbacks (
  id          bigserial primary key,
  kind        text not null check (kind in ('stk','b2c_result','b2c_timeout')),
  ref         text,
  source_ip   text,
  outcome     text not null,
  body        jsonb not null,
  received_at timestamptz not null default app_now()
);
create index on mpesa_callbacks (ref);
create trigger mpesa_callbacks_append_only before update or delete on mpesa_callbacks
  for each row execute function forbid_change();
