alter table app_state add column if not exists clock_kind text not null default 'drill';
alter table app_state add column if not exists auth jsonb not null default '{"limitWan":2000,"kind":"演示","basis":"没有批准文件。2000 万元只作演示口径，不是正式授权。","log":[]}'::jsonb;
