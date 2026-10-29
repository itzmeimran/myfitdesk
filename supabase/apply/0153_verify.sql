-- 0153 verify. Read-only: one PASS/FAIL table.
with
  rep as (select to_regprocedure('public.biometric_device_report_offline(text)') as oid),
  chk as (select to_regprocedure('public.biometric_device_checkin(text,text,boolean)') as oid),
  lmd as (select to_regprocedure('public.list_member_devices(uuid)') as oid)
select * from (values
  ('biometric_devices.offline_reported_at exists',
     exists(select 1 from information_schema.columns where table_schema='public' and table_name='biometric_devices' and column_name='offline_reported_at')),
  ('the relay report function exists', (select oid is not null from rep)),
  ('anon cannot run the report', not coalesce((select has_function_privilege('anon', oid, 'execute') from rep), true)),
  ('authenticated cannot run the report', not coalesce((select has_function_privilege('authenticated', oid, 'execute') from rep), true)),
  ('service_role can run the report', coalesce((select has_function_privilege('service_role', oid, 'execute') from rep), false)),
  ('check-in clears the report and always records a returning device',
     coalesce((select pg_get_functiondef(oid) like '%offline_reported_at = case when v_heartbeat then null%' and pg_get_functiondef(oid) like '%or v_dev.offline_reported_at is not null%' from chk), false)),
  ('check-in is still service_role only',
     coalesce((select not has_function_privilege('anon', oid, 'execute') and not has_function_privilege('authenticated', oid, 'execute') and has_function_privilege('service_role', oid, 'execute') from chk), false)),
  ('"online" respects the relay report',
     coalesce((select pg_get_functiondef(oid) like '%offline_reported_at is null%' from lmd), false)),
  ('list_member_devices is still callable by signed-in users, not anon',
     coalesce((select has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute') from lmd), false))
) v(check_name, passed)
order by 1;
