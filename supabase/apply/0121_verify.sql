-- 0121 Smart Access Phase 1 (biometric device registry) — read-only
-- verification. Paste into the SQL Editor of each project. Returns ONE result
-- table of PASS/FAIL rows. Changes nothing.
--
-- The "1034" rows check the platform-admin functions from AdminMyFitdesk; they
-- FAIL until that migration is applied, which is expected before then.

with checks(section, check_name, ok) as (
  values
  ('0113/0115', 'prerequisites exist (integrations table, ingest function)',
    to_regclass('public.biometric_integrations') is not null
    and to_regprocedure('public.ingest_biometric_attendance(uuid,jsonb,timestamptz)') is not null),

  ('schema', 'biometric_devices and biometric_unclaimed_devices exist',
    (select count(*) from pg_tables where schemaname = 'public'
      and tablename in ('biometric_devices', 'biometric_unclaimed_devices')) = 2),
  ('schema', 'biometric_devices has all 13 columns',
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'biometric_devices'
      and column_name in ('id', 'serial', 'organization_id', 'integration_id', 'branch_id', 'label', 'firmware',
                          'status', 'first_seen_at', 'last_seen_at', 'covered_until', 'created_at', 'updated_at')) = 13),
  ('schema', 'a serial can belong to only one gym (unique)',
    exists (select 1 from pg_constraint where conname = 'biometric_devices_serial_key' and contype = 'u')),
  ('schema', 'composite FKs tie the device to its own gym (integration and branch)',
    (select count(*) from pg_constraint c where c.conrelid = to_regclass('public.biometric_devices')
      and c.contype = 'f' and array_length(c.conkey, 1) = 2) = 2),

  ('rls', 'RLS enabled AND forced on both tables',
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relrowsecurity and c.relforcerowsecurity
        and c.relname in ('biometric_devices', 'biometric_unclaimed_devices')) = 2),
  ('rls', 'unclaimed table has NO policies (service role and admin RPCs only)',
    to_regclass('public.biometric_unclaimed_devices') is not null
    and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'biometric_unclaimed_devices')),
  ('rls', 'devices: owner-only select, gated on smart_access_active, no write policy',
    (select count(*) from pg_policies where schemaname = 'public' and tablename = 'biometric_devices') = 1
    and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'biometric_devices'
      and policyname = 'biometric_devices_select_owner' and cmd = 'SELECT'
      and qual like '%is_owner%' and qual like '%smart_access_active%')),
  ('rls', 'anon and authenticated cannot write devices or read unclaimed',
    not has_table_privilege('authenticated', to_regclass('public.biometric_devices'), 'insert')
    and not has_table_privilege('authenticated', to_regclass('public.biometric_devices'), 'update')
    and not has_table_privilege('authenticated', to_regclass('public.biometric_devices'), 'delete')
    and not has_table_privilege('anon', to_regclass('public.biometric_devices'), 'select')
    and not has_table_privilege('authenticated', to_regclass('public.biometric_unclaimed_devices'), 'select')
    and not has_table_privilege('anon', to_regclass('public.biometric_unclaimed_devices'), 'select')),

  ('triggers', 'device keys are immutable (serial, gym, integration)',
    exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where c.relname = 'biometric_devices' and t.tgname = 'biometric_devices_immutable_keys')),
  ('triggers', 'device audit trigger skips poll-only columns',
    exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where c.relname = 'biometric_devices' and t.tgname = 'audit_biometric_devices'
        and pg_get_triggerdef(t.oid) like '%UPDATE OF label, status, branch_id%')),
  ('triggers', 'integration audit trigger no longer fires on every sync-time update',
    exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where c.relname = 'biometric_integrations' and t.tgname = 'audit_biometric_integrations'
        and pg_get_triggerdef(t.oid) like '%UPDATE OF configuration_status, is_enabled, integration_name, activated_at%')),

  ('functions', 'biometric_device_checkin exists, SECURITY DEFINER with a pinned search_path',
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.biometric_device_checkin(text,text,boolean)')
      and p.prosecdef and exists (select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%'))),
  ('functions', 'checkin is service_role only (anon, authenticated and PUBLIC all revoked)',
    to_regprocedure('public.biometric_device_checkin(text,text,boolean)') is not null
    and has_function_privilege('service_role', to_regprocedure('public.biometric_device_checkin(text,text,boolean)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.biometric_device_checkin(text,text,boolean)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.biometric_device_checkin(text,text,boolean)'), 'execute')),

  ('1034', 'admin device functions exist',
    to_regprocedure('public.admin_list_unclaimed_biometric_devices()') is not null
    and to_regprocedure('public.admin_list_biometric_devices(uuid)') is not null
    and to_regprocedure('public.admin_link_biometric_device(text,uuid,uuid,text,text)') is not null
    and to_regprocedure('public.admin_update_biometric_device(uuid,text,uuid,text,text)') is not null
    and to_regprocedure('public.admin_unlink_biometric_device(uuid,text)') is not null),
  ('1034', 'admin device functions are closed to anon',
    to_regprocedure('public.admin_link_biometric_device(text,uuid,uuid,text,text)') is not null
    and not has_function_privilege('anon', to_regprocedure('public.admin_link_biometric_device(text,uuid,uuid,text,text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.admin_unlink_biometric_device(uuid,text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.admin_list_unclaimed_biometric_devices()'), 'execute'))
)
select section, check_name, case when coalesce(ok, false) then 'PASS' else 'FAIL' end as result
from checks
order by (case when coalesce(ok, false) then 1 else 0 end), section, check_name;
