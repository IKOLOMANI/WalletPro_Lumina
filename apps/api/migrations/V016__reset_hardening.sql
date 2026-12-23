-- V016: harden passcode reset before go-live (Lead review of #33).
-- A daily cap on reset codes per phone/email (5 codes x 5 guesses = at most 25 guesses a day
-- against a 6-digit code) and a hold on withdrawals for 24 hours after a reset, so a stolen
-- reset can't drain a wallet before the real member notices the SMS.
-- (V015 is reserved by the group formation pull request.)

alter table users add column passcode_reset_at timestamptz;

insert into platform_settings (key, value) values
  ('passcode_reset_daily_cap', '5'),
  ('passcode_reset_withdrawal_hold_hours', '24')
on conflict (key) do nothing;
