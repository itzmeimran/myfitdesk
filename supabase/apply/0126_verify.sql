-- 0126 Smart Access: enroll from MyFitDesk after reading the device — read-only
-- verification. Paste into the SQL Editor of each project. Returns ONE result
-- table of PASS/FAIL rows. Changes nothing.

with checks(section, check_name, ok) as (
  values
  ('prerequisites', '0125 is applied (the candidate list exists)',
    to_regprocedure('public.list_device_id_candidates(uuid)') is not null),
  ('schema', 'devices record when their user list was last read',
    exists (select 1 from information_schema.columns where table_schema = 'public'
              and table_name = 'biometric_devices' and column_name = 'users_synced_at')),
  ('schema', 'the command list includes sync_users',
    exists (select 1 from pg_constraint where conrelid = to_regclass('public.biometric_device_commands') and contype = 'c'
              and pg_get_constraintdef(oid) like '%sync_users%')),
  ('schema', 'the ledger source list includes synced',
    exists (select 1 from pg_constraint where conrelid = to_regclass('public.biometric_enrollment_ids') and contype = 'c'
              and pg_get_constraintdef(oid) like '%synced%')),
  ('queue', 'a member with no ID on an unread device is told to wait, and allocation only follows a read',
    exists (select 1 from pg_proc where oid = to_regprocedure('public.queue_biometric_command(text,uuid,uuid,integer)')
              and pg_get_functiondef(oid) like '%users_synced_at%' and pg_get_functiondef(oid) like '%allocate_biometric_enrollment(p_member_id%')),
  ('queue', 'queueing is SECURITY DEFINER with a pinned search_path, open to signed-in users and closed to anon',
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.queue_biometric_command(text,uuid,uuid,integer)')
              and p.prosecdef and p.proconfig::text like '%search_path%')
    and has_function_privilege('authenticated', to_regprocedure('public.queue_biometric_command(text,uuid,uuid,integer)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.queue_biometric_command(text,uuid,uuid,integer)'), 'execute')),
  ('completion', 'a finished read marks the device as read',
    exists (select 1 from pg_proc where oid = to_regprocedure('public.complete_biometric_command(text,bigint,integer,text)')
              and pg_get_functiondef(oid) like '%users_synced_at%')),
  ('ids', 'noting IDs takes a source and records which device holds each one; it is closed to clients',
    to_regprocedure('public.biometric_note_device_ids(text,text[],text)') is not null
    and to_regprocedure('public.biometric_note_device_ids(text,text[])') is null
    and not has_function_privilege('authenticated', to_regprocedure('public.biometric_note_device_ids(text,text[],text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.biometric_note_device_ids(text,text[],text)'), 'execute')
    and has_function_privilege('service_role', to_regprocedure('public.biometric_note_device_ids(text,text[],text)'), 'execute')),
  ('candidates', 'only numbers that turned up on their own are offered, not the list read from the device',
    exists (select 1 from pg_proc where oid = to_regprocedure('public.list_device_id_candidates(uuid)')
              and pg_get_functiondef(oid) like '%source = ''discovered''%'))
)
select section, check_name, case when coalesce(ok, false) then 'PASS' else 'FAIL' end as result
from checks
order by (case when coalesce(ok, false) then 1 else 0 end), section, check_name;
