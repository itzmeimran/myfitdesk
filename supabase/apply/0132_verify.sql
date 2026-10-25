-- 0132 Smart Access: the door enforces each member's membership dates — read-only verification.
-- Paste into the SQL Editor of each project. Returns ONE result table of PASS/FAIL rows.
-- Changes nothing.

with checks(section, check_name, ok) as (
  values
  ('prerequisites', '0131 is applied (door-control mode in the queue) and member_subscriptions exists',
    to_regclass('public.member_subscriptions') is not null
    and exists (select 1 from information_schema.columns where table_schema = 'public'
                  and table_name = 'biometric_devices' and column_name = 'push_dialect')
    and to_regprocedure('app.biometric_command_text_for(text, text, text, text, integer)') is not null),
  ('schema', 'the command kinds include set_validity',
    exists (select 1 from pg_constraint
             where conrelid = to_regclass('public.biometric_device_commands') and contype = 'c'
               and pg_get_constraintdef(oid) like '%set_validity%'
               and pg_get_constraintdef(oid) like '%delete_authorization%')),
  ('schema', 'one of each command waits, except a date update may queue while the last is with the device',
    exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'biometric_device_commands_one_outstanding'
              and indexdef like '%set_validity%')
    and exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'biometric_device_commands_one_queued_validity')),
  ('function', 'the window of a member is computed in one place, from active terms that are not over',
    to_regprocedure('app.member_door_window(uuid)') is not null
    and exists (select 1 from pg_proc where oid = to_regprocedure('app.member_door_window(uuid)')
                  and pg_get_functiondef(oid) like '%status = ''active''%'
                  and pg_get_functiondef(oid) like '%end_date >= v_today%')),
  ('function', 'dates go to the device as YYYYMMDD, 0 meaning no limit',
    to_regprocedure('app.biometric_door_date(date)') is not null
    and exists (select 1 from pg_proc where oid = to_regprocedure('app.biometric_door_date(date)')
                  and pg_get_functiondef(oid) like '%YYYYMMDD%')),
  ('function', 'the row sent to the device carries StartTime and EndTime',
    exists (select 1 from pg_proc where oid = to_regprocedure('app.biometric_user_row_text(text, text, date, date)')
              and pg_get_functiondef(oid) like '%StartTime=%' and pg_get_functiondef(oid) like '%EndTime=%')),
  ('function', 'a new person is created with their window already in the row',
    exists (select 1 from pg_proc where oid = to_regprocedure('public.queue_biometric_command(text, uuid, uuid, integer)')
              and pg_get_functiondef(oid) like '%biometric_upsert_text%')),
  ('function', 'a change to a term queues the new window, and cannot stop a sale',
    exists (select 1 from pg_trigger where tgrelid = 'public.member_subscriptions'::regclass
              and tgname = 'biometric_subscription_validity_sync' and not tgisinternal)
    and exists (select 1 from pg_proc where oid = to_regprocedure('app.biometric_subscription_validity_sync()')
                  and pg_get_functiondef(oid) like '%exception when others%')),
  ('function', 'a date update the device took but never answered is asked again',
    exists (select 1 from pg_proc where oid = to_regprocedure('public.claim_next_biometric_command(text)')
              and pg_get_functiondef(oid) like '%''delete_user'', ''set_validity''%')),
  ('function', 'clients still cannot queue the internal kinds: queue_biometric_command does not know set_validity',
    not exists (select 1 from pg_proc where oid = to_regprocedure('public.queue_biometric_command(text, uuid, uuid, integer)')
                  and (pg_get_functiondef(oid) like '%''set_validity''%' or pg_get_functiondef(oid) like '%delete_user%'))),
  ('privileges', 'the internal functions are closed to anon and signed-in users',
    not has_function_privilege('anon', to_regprocedure('app.queue_member_validity(uuid, text)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('app.queue_member_validity(uuid, text)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('app.member_door_window(uuid)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('app.biometric_user_row_text(text, text, date, date)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('app.biometric_upsert_text(text, text, text, uuid)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('app.biometric_subscription_validity_sync()'), 'execute')),
  ('privileges', 'the backfill is for signed-in owners only, never anon',
    to_regprocedure('public.queue_validity_backfill(uuid)') is not null
    and not has_function_privilege('anon', to_regprocedure('public.queue_validity_backfill(uuid)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.queue_validity_backfill(uuid)'), 'execute')),
  ('privileges', 'the claim function is still service-role only',
    not has_function_privilege('anon', to_regprocedure('public.claim_next_biometric_command(text)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.claim_next_biometric_command(text)'), 'execute')
    and has_function_privilege('service_role', to_regprocedure('public.claim_next_biometric_command(text)'), 'execute'))
)
select section, check_name, case when coalesce(ok, false) then 'PASS' else 'FAIL' end as result
from checks
order by (case when coalesce(ok, false) then 1 else 0 end), section, check_name;
