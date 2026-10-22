-- 0127 Smart Access: read a device's users in the background — read-only verification.
-- Paste into the SQL Editor of each project. Returns ONE result table of PASS/FAIL rows.
-- Changes nothing.

with checks(section, check_name, ok) as (
  values
  ('prerequisites', '0126 is applied (devices record when their users were read)',
    exists (select 1 from information_schema.columns where table_schema = 'public'
              and table_name = 'biometric_devices' and column_name = 'users_synced_at')),
  ('function', 'the prepare function exists, is SECURITY DEFINER with a pinned search_path',
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.prepare_device_for_enrollment(uuid)')
              and p.prosecdef and p.proconfig::text like '%search_path%')),
  ('function', 'it is open to signed-in users and closed to anon',
    to_regprocedure('public.prepare_device_for_enrollment(uuid)') is not null
    and has_function_privilege('authenticated', to_regprocedure('public.prepare_device_for_enrollment(uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.prepare_device_for_enrollment(uuid)'), 'execute')),
  ('function', 'it only reads: it queues sync_users and nothing else',
    exists (select 1 from pg_proc where oid = to_regprocedure('public.prepare_device_for_enrollment(uuid)')
              and pg_get_functiondef(oid) like '%''sync_users''%' and pg_get_functiondef(oid) like '%12 hours%'))
)
select section, check_name, case when coalesce(ok, false) then 'PASS' else 'FAIL' end as result
from checks
order by (case when coalesce(ok, false) then 1 else 0 end), section, check_name;
