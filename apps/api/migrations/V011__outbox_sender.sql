-- V011: outbox sender worker and provider delivery status (SCRUM-11 / BL-010, SCRUM-29 / BL-035).
-- Simulated rows keep status 'sent' as before. With a provider configured, rows start 'queued':
--   queued -> sending -> sent (accepted by the provider) -> delivered | failed (delivery report)
--   queued -> sending -> queued (transient error, retried with backoff) ... -> failed (gave up)
alter table message_outbox
  add column provider            text not null default 'simulator',
  add column attempts            int not null default 0,
  add column next_attempt_at     timestamptz,
  add column expires_at          timestamptz,
  add column last_error          text,
  add column provider_message_id text unique,
  add column sent_at             timestamptz,
  add column delivered_at        timestamptz,
  add column updated_at          timestamptz;
alter table message_outbox add constraint message_outbox_status_check
  check (status in ('queued','sending','sent','delivered','failed','expired'));
create index message_outbox_due on message_outbox (next_attempt_at) where status in ('queued','sending');
