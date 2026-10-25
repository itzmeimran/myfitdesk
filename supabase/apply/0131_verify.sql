-- 0131 Smart Access: the command queue speaks the device's door-control mode — read-only verification.
-- Paste into the SQL Editor of each project. Returns ONE result table of PASS/FAIL rows.
-- Changes nothing.

with checks(section, check_name, ok) as (
  values
  ('prerequisites', '0122, 0126, 0127 and 0130 are applied (queue, device read, prepare, archive-removes)',
    to_regclass('public.biometric_device_commands') is not null
    and exists (select 1 from information_schema.columns where table_schema = 'public'
                  and table_name = 'biometric_devices' and column_name = 'users_synced_at')
    and to_regprocedure('public.prepare_device_for_enrollment(uuid)') is not null
    and exists (select 1 from pg_trigger where tgrelid = 'public.members'::regclass
                  and tgname = 'biometric_member_archive_sync' and not tgisinternal)),
  ('schema', 'each device records which language it speaks (default tna)',
    exists (select 1 from information_schema.columns where table_schema = 'public'
              and table_name = 'biometric_devices' and column_name = 'push_dialect'
              and is_nullable = 'NO' and column_default like '%tna%')
    and exists (select 1 from pg_constraint where conrelid = to_regclass('public.biometric_devices')
                  and conname = 'biometric_devices_push_dialect_check')),
  ('schema', 'the command kinds include authorize_user and delete_authorization',
    exists (select 1 from pg_constraint
             where conrelid = to_regclass('public.biometric_device_commands') and contype = 'c'
               and pg_get_constraintdef(oid) like '%authorize_user%'
               and pg_get_constraintdef(oid) like '%delete_authorization%'
               and pg_get_constraintdef(oid) like '%delete_user%')),
  ('function', 'the command text is written for either language, in one place',
    to_regprocedure('app.biometric_command_text_for(text, text, text, text, integer)') is not null
    and not has_function_privilege('anon', to_regprocedure('app.biometric_command_text_for(text, text, text, text, integer)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('app.biometric_command_text_for(text, text, text, text, integer)'), 'execute')),
  ('function', 'the door-control texts are the ones measured on the real device',
    exists (select 1 from pg_proc where oid = to_regprocedure('app.biometric_command_text_for(text, text, text, text, integer)')
              and pg_get_functiondef(oid) like '%DATA UPDATE user CardNo=%'
              and pg_get_functiondef(oid) like '%DATA UPDATE userauthorize Pin=%'
              and pg_get_functiondef(oid) like '%DATA DELETE user Pin=%')),
  ('function', 'only the receiver can record a device''s language',
    to_regprocedure('public.biometric_device_note_dialect(text, text)') is not null
    and not has_function_privilege('anon', to_regprocedure('public.biometric_device_note_dialect(text, text)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.biometric_device_note_dialect(text, text)'), 'execute')
    and has_function_privilege('service_role', to_regprocedure('public.biometric_device_note_dialect(text, text)'), 'execute')),
  ('function', 'queueing writes the device''s own language and queues the door permission after a new person',
    exists (select 1 from pg_proc where oid = to_regprocedure('public.queue_biometric_command(text, uuid, uuid, integer)')
              and pg_get_functiondef(oid) like '%biometric_command_text_for%'
              and pg_get_functiondef(oid) like '%authorize_user%')),
  ('function', 'clients still cannot queue a delete: queue_biometric_command does not know the kinds',
    not exists (select 1 from pg_proc where oid = to_regprocedure('public.queue_biometric_command(text, uuid, uuid, integer)')
                  and (pg_get_functiondef(oid) like '%delete_user%' or pg_get_functiondef(oid) like '%delete_authorization%'))),
  ('function', 'a face enrolment refused as "device busy" is asked again, and the refusals are put in words',
    exists (select 1 from pg_proc where oid = to_regprocedure('public.complete_biometric_command(text, bigint, integer, text)')
              and pg_get_functiondef(oid) like '%p_return_code = -12%'
              and pg_get_functiondef(oid) like '%already on the device%')),
  ('function', 'archiving removes the door permission as well on a door-control device',
    exists (select 1 from pg_proc where oid = to_regprocedure('app.biometric_member_archive_sync()')
              and pg_get_functiondef(oid) like '%delete_authorization%')),
  ('function', 'the claim and result functions are still service-role only',
    not has_function_privilege('anon', to_regprocedure('public.claim_next_biometric_command(text)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.claim_next_biometric_command(text)'), 'execute')
    and has_function_privilege('service_role', to_regprocedure('public.claim_next_biometric_command(text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.complete_biometric_command(text, bigint, integer, text)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.complete_biometric_command(text, bigint, integer, text)'), 'execute')
    and has_function_privilege('service_role', to_regprocedure('public.complete_biometric_command(text, bigint, integer, text)'), 'execute')),
  ('data', 'devices that have announced door-control mode (informational: 0 is fine before the app is deployed)',
    true)
)
select section, check_name, case when coalesce(ok, false) then 'PASS' else 'FAIL' end as result
from checks
order by (case when coalesce(ok, false) then 1 else 0 end), section, check_name;
