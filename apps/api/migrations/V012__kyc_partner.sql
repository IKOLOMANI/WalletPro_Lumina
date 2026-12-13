-- V012: KYC partner adapter (SCRUM-14 / BL-013). Which provider ran each check, its job id and raw
-- result code, plus two outcomes the simulator never produced:
--   review -> the partner was unsure (e.g. partial match); goes straight to manual review
--   error  -> the partner could not run the check (ID authority down); the attempt is not counted
alter table kyc_checks
  add column provider        text not null default 'simulator',
  add column provider_job_id text,
  add column result_code     text,
  add column last_polled_at  timestamptz;
alter table kyc_checks drop constraint kyc_checks_status_check;
alter table kyc_checks add constraint kyc_checks_status_check check (status in ('pending','passed','failed','review','error'));
create index kyc_checks_pending_partner on kyc_checks (created_at) where status = 'pending' and provider <> 'simulator';
