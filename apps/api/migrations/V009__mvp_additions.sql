-- V009: small additions found while building the MVP
alter table loan_installments add column penalty_periods int not null default 0;
alter table mpesa_stk_requests add column pot_id uuid references group_pots(id);
create unique index one_personal_wallet_per_user on accounts (owner_user_id) where kind = 'personal_wallet';
-- BL-094: interest is only credited to balances once finance signs off the funding model.
insert into platform_settings (key, value) values ('interest_crediting_enabled', 'false');
