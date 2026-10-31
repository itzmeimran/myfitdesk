-- Platform subscriptions retain full write access for two days after their
-- current period ends. Apply the shorter window to both existing and future
-- subscriptions so access is resolved consistently from the same policy.

alter table public.organization_subscriptions
  alter column grace_days set default 2;

update public.organization_subscriptions
set grace_days = 2
where grace_days is distinct from 2;
