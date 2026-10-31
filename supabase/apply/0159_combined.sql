-- Manual delivery copy of migration 0159_platform_grace_two_days.sql.
-- Safe to re-run: both statements are idempotent.

alter table public.organization_subscriptions
  alter column grace_days set default 2;

update public.organization_subscriptions
set grace_days = 2
where grace_days is distinct from 2;
