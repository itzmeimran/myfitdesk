-- 0154 verify. Read-only: one PASS/FAIL table.
with
  rdy as (select to_regprocedure('app.biometric_inventory_ready(uuid)') as oid),
  ref as (select to_regprocedure('app.refresh_biometric_inventories()') as oid)
select * from (values
  ('a complete read counts for 1 hour',
     coalesce((select pg_get_functiondef(oid) like '%interval ''1 hour''%' and pg_get_functiondef(oid) not like '%interval ''5 minutes''%' from rdy), false)),
  ('a read still in flight keeps the copy "not ready"',
     coalesce((select pg_get_functiondef(oid) like '%kind=''sync_users'' and c.status in (''queued'',''sent'')%' from rdy), false)),
  ('the background refresh function exists', (select oid is not null from ref)),
  ('anon cannot run the refresh', not coalesce((select has_function_privilege('anon', oid, 'execute') from ref), true)),
  ('authenticated cannot run the refresh', not coalesce((select has_function_privilege('authenticated', oid, 'execute') from ref), true)),
  ('service_role can run the refresh', coalesce((select has_function_privilege('service_role', oid, 'execute') from ref), false)),
  ('the refresh only touches idle, online devices',
     coalesce((select pg_get_functiondef(oid) like '%last_seen_at >= now() - interval ''3 minutes''%' and pg_get_functiondef(oid) like '%status in (''queued'', ''sent'')%' from ref), false)),
  ('the 10-minute job is scheduled and active',
     exists(select 1 from cron.job where jobname = 'refresh-biometric-inventories' and schedule = '*/10 * * * *' and active))
) v(check_name, passed)
order by 1;
