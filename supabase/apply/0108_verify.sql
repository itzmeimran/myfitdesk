-- Read-only verification. Run explicitly against the intended dev/prod project.
-- Do not print cron commands, Vault secret values, HTTP headers or message bodies.
select jobname, schedule, active,
  command like 'select app.dispatch_whatsapp_work(%' as dispatch_timer,
  command = 'select app.recover_whatsapp_dispatch();' as database_only_recovery
from cron.job where jobname in ('drain-whatsapp-queue', 'process-whatsapp-scheduled-campaigns',
  'discover-owner-whatsapp-notifications', 'recover-whatsapp-dispatch') order by jobname;

select lane, request_id is not null as request_in_flight, requested_at, wake_at,
  retry_not_before, failures, last_status, last_error from app.whatsapp_dispatch order by lane;

select count(*) as owner_due_records,
  count(*) filter (where claimed_at is not null) as claimed_owners,
  min(least(daily_at,credit_at)) as next_owner_due from app.whatsapp_owner_due;

select t.tgname, t.tgenabled from pg_trigger t
where t.tgname in ('whatsapp_queue_insert_wake','whatsapp_queue_update_wake','whatsapp_queue_delete_wake',
  'whatsapp_campaign_wake','whatsapp_owner_settings_wake','whatsapp_owner_credit_wake') order by t.tgname;

select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='app' and c.relname in ('whatsapp_dispatch','whatsapp_owner_due');

select routine, has_function_privilege('authenticated', routine, 'execute') as authenticated_can_execute,
  has_function_privilege('service_role', routine, 'execute') as service_can_execute
from (values ('public.claim_due_owner_whatsapp_organizations(integer)'),
  ('public.finish_owner_whatsapp_organizations(jsonb,boolean)'),
  ('public.queue_claimed_whatsapp_campaign(uuid,jsonb,jsonb,integer,integer)'),
  ('public.claim_due_broadcast_campaigns(integer)'),
  ('public.release_broadcast_campaign_claim(uuid,timestamptz)'),
  ('public.whatsapp_monthly_statistics(uuid,timestamptz,timestamptz)'),
  ('public.whatsapp_queue_health(uuid)')) r(routine);

select indexname from pg_indexes where schemaname in ('app','public')
  and indexname like 'whatsapp_%due%'
union all select indexname from pg_indexes where schemaname='public' and indexname like 'whatsapp_dispatch_%';
