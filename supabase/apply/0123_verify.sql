-- 0123 Smart Access device history (and AdminMyFitdesk 1035) — read-only
-- verification. Paste into the SQL Editor of each project. Returns ONE result
-- table of PASS/FAIL rows. Changes nothing.
--
-- The "1035" rows check the platform-admin functions from AdminMyFitdesk; they
-- FAIL until that migration is applied, which is expected before then.

with checks(section, check_name, ok) as (
  values
  ('prerequisites', '0121 and 0122 are applied (devices, commands)',
    to_regclass('public.biometric_devices') is not null
    and to_regclass('public.biometric_device_commands') is not null),

  ('schema', 'the history table exists with every column',
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'biometric_device_history'
      and column_name in ('id', 'organization_id', 'device_id', 'serial', 'event', 'details', 'reason', 'actor_id', 'at')) = 9),
  ('schema', 'history belongs to a gym (foreign key to organizations, so gym deletion finds it)',
    exists (select 1 from pg_constraint where conrelid = to_regclass('public.biometric_device_history')
              and contype = 'f' and confrelid = 'public.organizations'::regclass)),
  ('schema', 'every history row needs an event from the fixed list and a reason',
    exists (select 1 from pg_constraint where conrelid = to_regclass('public.biometric_device_history') and contype = 'c'
              and pg_get_constraintdef(oid) like '%serial_changed%' and pg_get_constraintdef(oid) like '%unlinked%')
    and exists (select 1 from information_schema.columns where table_schema = 'public'
              and table_name = 'biometric_device_history' and column_name = 'reason' and is_nullable = 'NO')),

  ('rls', 'RLS enabled AND forced, with no policy at all (admin functions and the service role only)',
    exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relname = 'biometric_device_history' and c.relrowsecurity and c.relforcerowsecurity)
    and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'biometric_device_history')),
  ('rls', 'signed-in users and anon cannot read or write history',
    not has_table_privilege('authenticated', to_regclass('public.biometric_device_history'), 'select')
    and not has_table_privilege('authenticated', to_regclass('public.biometric_device_history'), 'insert')
    and not has_table_privilege('anon', to_regclass('public.biometric_device_history'), 'select')),

  ('triggers', 'every link, unlink and change of serial, branch, status or label is recorded',
    exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where c.relname = 'biometric_devices' and t.tgname = 'biometric_devices_history'
        and pg_get_triggerdef(t.oid) like '%INSERT OR DELETE OR UPDATE OF serial, branch_id, status, label%')),
  ('triggers', 'a serial can change only through the admin function (setting-gated), the gym never',
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('app.biometric_devices_immutable_keys()')
              and pg_get_functiondef(p.oid) like '%app.allow_device_serial_change%'
              and pg_get_functiondef(p.oid) like '%organization_id%')),
  ('triggers', 'the history function is SECURITY DEFINER with a pinned search_path and not callable by clients',
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('app.biometric_devices_record_history()')
              and p.prosecdef and exists (select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%'))
    and not has_function_privilege('authenticated', to_regprocedure('app.biometric_devices_record_history()'), 'execute')),

  ('1035', 'the serial-change and history functions exist',
    to_regprocedure('public.admin_change_biometric_device_serial(uuid,text,text)') is not null
    and to_regprocedure('public.admin_list_biometric_device_history(uuid,uuid,integer)') is not null),
  ('1035', 'link, update and unlink pass their reason on to the history',
    exists (select 1 from pg_proc where oid = to_regprocedure('public.admin_link_biometric_device(text,uuid,uuid,text,text)')
              and pg_get_functiondef(oid) like '%app.device_reason%')
    and exists (select 1 from pg_proc where oid = to_regprocedure('public.admin_update_biometric_device(uuid,text,uuid,text,text)')
              and pg_get_functiondef(oid) like '%app.device_reason%')
    and exists (select 1 from pg_proc where oid = to_regprocedure('public.admin_unlink_biometric_device(uuid,text)')
              and pg_get_functiondef(oid) like '%app.device_reason%')),
  ('1035', 'the new admin functions are open to signed-in users (permission checked inside) and closed to anon',
    to_regprocedure('public.admin_change_biometric_device_serial(uuid,text,text)') is not null
    and has_function_privilege('authenticated', to_regprocedure('public.admin_change_biometric_device_serial(uuid,text,text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.admin_change_biometric_device_serial(uuid,text,text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.admin_list_biometric_device_history(uuid,uuid,integer)'), 'execute'))
)
select section, check_name, case when coalesce(ok, false) then 'PASS' else 'FAIL' end as result
from checks
order by (case when coalesce(ok, false) then 1 else 0 end), section, check_name;
