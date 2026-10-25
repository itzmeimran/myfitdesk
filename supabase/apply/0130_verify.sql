-- 0130 Smart Access: archiving a member removes them from the device — read-only verification.
-- Paste into the SQL Editor of each project. Returns ONE result table of PASS/FAIL rows.
-- Changes nothing.

with checks(section, check_name, ok) as (
  values
  ('prerequisites', '0122 and 0126 are applied (the queue, the ledger and the user-list read exist)',
    to_regclass('public.biometric_device_commands') is not null
    and exists (select 1 from information_schema.columns where table_schema = 'public'
                  and table_name = 'biometric_devices' and column_name = 'users_synced_at')),
  ('schema', 'the command kinds include delete_user',
    exists (select 1 from pg_constraint
             where conrelid = to_regclass('public.biometric_device_commands') and contype = 'c'
               and pg_get_constraintdef(oid) like '%delete_user%'
               and pg_get_constraintdef(oid) like '%sync_users%')),
  ('function', 'the command text builder writes a delete for one named ID',
    exists (select 1 from pg_proc where oid = to_regprocedure('app.biometric_command_text(text, text, text, integer)')
              and pg_get_functiondef(oid) like '%DATA DELETE USERINFO PIN=%')),
  ('function', 'a signed-in user cannot queue a delete: queue_biometric_command does not know the kind',
    to_regprocedure('public.queue_biometric_command(text, uuid, uuid, integer)') is not null
    and not exists (select 1 from pg_proc where oid = to_regprocedure('public.queue_biometric_command(text, uuid, uuid, integer)')
                      and pg_get_functiondef(oid) like '%delete_user%')),
  ('trigger', 'archiving a member queues the delete, restoring cancels it',
    exists (select 1 from pg_trigger where tgrelid = 'public.members'::regclass
              and tgname = 'biometric_member_archive_sync' and not tgisinternal and tgenabled <> 'D')),
  ('function', 'the archive trigger function is closed to the public, anon and signed-in users',
    to_regprocedure('app.biometric_member_archive_sync()') is not null
    and not has_function_privilege('anon', to_regprocedure('app.biometric_member_archive_sync()'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('app.biometric_member_archive_sync()'), 'execute')),
  ('function', 'the device asks again for a delete it took but never answered',
    exists (select 1 from pg_proc where oid = to_regprocedure('public.claim_next_biometric_command(text)')
              and pg_get_functiondef(oid) like '%kind = ''delete_user''%')),
  ('function', 'a confirmed delete clears what MyFitDesk knew about the device',
    exists (select 1 from pg_proc where oid = to_regprocedure('public.complete_biometric_command(text, bigint, integer, text)')
              and pg_get_functiondef(oid) like '%kind = ''delete_user''%')),
  ('function', 'the claim and result functions are still service-role only',
    to_regprocedure('public.claim_next_biometric_command(text)') is not null
    and to_regprocedure('public.complete_biometric_command(text, bigint, integer, text)') is not null
    and not has_function_privilege('anon', to_regprocedure('public.claim_next_biometric_command(text)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.claim_next_biometric_command(text)'), 'execute')
    and has_function_privilege('service_role', to_regprocedure('public.claim_next_biometric_command(text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.complete_biometric_command(text, bigint, integer, text)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.complete_biometric_command(text, bigint, integer, text)'), 'execute')
    and has_function_privilege('service_role', to_regprocedure('public.complete_biometric_command(text, bigint, integer, text)'), 'execute')),
  ('data', 'no delete command is stuck waiting longer than 30 days',
    not exists (select 1 from public.biometric_device_commands
                 where kind = 'delete_user' and status = 'queued' and created_at < now() - interval '30 days'))
)
select section, check_name, case when coalesce(ok, false) then 'PASS' else 'FAIL' end as result
from checks
order by (case when coalesce(ok, false) then 1 else 0 end), section, check_name;
