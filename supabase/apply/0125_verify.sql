-- 0125 Smart Access: the device decides a person's enrollment ID — read-only
-- verification. Paste into the SQL Editor of each project. Returns ONE result
-- table of PASS/FAIL rows. Changes nothing.

with checks(section, check_name, ok) as (
  values
  ('prerequisites', '0122 is applied (the queue function exists)',
    to_regprocedure('public.queue_biometric_command(text,uuid,uuid,integer)') is not null),
  ('queue', 'queueing no longer allocates an ID: a member with none is told to add them on the device',
    exists (select 1 from pg_proc where oid = to_regprocedure('public.queue_biometric_command(text,uuid,uuid,integer)')
              and pg_get_functiondef(oid) like '%has no device ID yet%'
              and pg_get_functiondef(oid) not like '%allocate_biometric_enrollment(p_member_id%')),
  ('queue', 'queueing is still SECURITY DEFINER with a pinned search_path, open to signed-in users and closed to anon',
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.queue_biometric_command(text,uuid,uuid,integer)')
              and p.prosecdef and p.proconfig::text like '%search_path%')
    and has_function_privilege('authenticated', to_regprocedure('public.queue_biometric_command(text,uuid,uuid,integer)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.queue_biometric_command(text,uuid,uuid,integer)'), 'execute')),
  ('candidates', 'the candidate list exists, is SECURITY DEFINER with a pinned search_path',
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.list_device_id_candidates(uuid)')
              and p.prosecdef and p.proconfig::text like '%search_path%')),
  ('candidates', 'the candidate list is open to signed-in users and closed to anon',
    to_regprocedure('public.list_device_id_candidates(uuid)') is not null
    and has_function_privilege('authenticated', to_regprocedure('public.list_device_id_candidates(uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.list_device_id_candidates(uuid)'), 'execute'))
)
select section, check_name, case when coalesce(ok, false) then 'PASS' else 'FAIL' end as result
from checks
order by (case when coalesce(ok, false) then 1 else 0 end), section, check_name;
