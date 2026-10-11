-- 0113 Smart Access — read-only verification. Paste into the SQL Editor of
-- each project (dev and prod). Returns ONE result table of PASS/FAIL rows.
-- Changes nothing.
--
-- If the "tracking trigger is AFTER INSERT/UPDATE" or "activation stamp
-- trigger exists" rows FAIL, the project got an early draft of 0113: run
-- supabase/apply/0113_repair_tracking_trigger.sql (safe to run either way).
--
-- The 1032 rows check the platform-admin functions from AdminMyFitdesk; they
-- FAIL until that migration is applied, which is expected.

with checks(section, check_name, ok) as (
  values
  ('schema', 'platform_packages.includes_smart_access exists (default false)',
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'platform_packages'
            and column_name = 'includes_smart_access' and column_default = 'false')),
  ('schema', 'no package includes Smart Access yet (nothing switched on)',
    not exists (select 1 from public.platform_packages where includes_smart_access)),
  ('schema', 'all 8 Smart Access tables exist',
    (select count(*) from pg_tables where schemaname = 'public' and tablename in (
      'biometric_integrations', 'biometric_integration_credentials', 'biometric_tracking_periods', 'smart_access_requests',
      'member_biometric_enrollments', 'member_attendance_events', 'biometric_sync_jobs', 'biometric_sync_job_items')) = 8),
  ('rls', 'RLS enabled AND forced on all 8 tables',
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relrowsecurity and c.relforcerowsecurity and c.relname in (
      'biometric_integrations', 'biometric_integration_credentials', 'biometric_tracking_periods', 'smart_access_requests',
      'member_biometric_enrollments', 'member_attendance_events', 'biometric_sync_jobs', 'biometric_sync_job_items')) = 8),
  ('rls', 'credentials table has NO policies (service role only)',
    not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'biometric_integration_credentials')),
  ('rls', 'requests: no client insert/update/delete policy',
    not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'smart_access_requests' and cmd <> 'SELECT')),
  ('rls', 'enrollment and attendance reads require smart_access_active',
    (select count(*) from pg_policies where schemaname = 'public'
      and policyname in ('member_biometric_enrollments_select', 'member_attendance_events_select')
      and qual like '%smart_access_active%') = 2),
  ('constraints', 'enrollment ID unique per integration',
    exists (select 1 from pg_constraint where conname = 'member_biometric_enrollments_enrollment_key')),
  ('constraints', 'one mapping per member per integration',
    exists (select 1 from pg_constraint where conname = 'member_biometric_enrollments_member_key')),
  ('constraints', 'one live request per gym',
    exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'smart_access_requests_one_live')),
  ('constraints', 'attendance replay dedupe indexes exist',
    (select count(*) from pg_indexes where schemaname = 'public'
      and indexname in ('member_attendance_events_external_uq', 'member_attendance_events_natural_uq')) = 2),
  ('triggers', 'tracking trigger is AFTER INSERT/UPDATE',
    exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where c.relname = 'biometric_integrations' and t.tgname = 'biometric_tracking_period_sync'
        and (t.tgtype & 2) = 0)),
  ('triggers', 'activation stamp trigger exists (BEFORE)',
    exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where c.relname = 'biometric_integrations' and t.tgname = 'biometric_integration_stamp_activation'
        and (t.tgtype & 2) = 2)),
  ('triggers', 'audit triggers on enrollments, requests, integrations',
    (select count(*) from pg_trigger where tgname in
      ('audit_member_biometric_enrollments', 'audit_smart_access_requests', 'audit_biometric_integrations')) = 3),
  ('functions', 'gym-side functions exist',
    to_regprocedure('public.smart_access_state(uuid)') is not null
    and to_regprocedure('public.request_smart_access(uuid,text)') is not null
    and to_regprocedure('public.cancel_smart_access_request(uuid)') is not null
    and to_regprocedure('public.create_member_with_biometric_enrollment(uuid,uuid,text,text,text,text,text,text)') is not null
    and to_regprocedure('public.ingest_biometric_attendance(uuid,jsonb,timestamptz)') is not null),
  ('privileges', 'anon cannot execute any gym-side function',
    not coalesce((select bool_or(has_function_privilege('anon', p, 'execute')) from unnest(array[
      to_regprocedure('public.smart_access_state(uuid)'), to_regprocedure('public.request_smart_access(uuid,text)'),
      to_regprocedure('public.cancel_smart_access_request(uuid)'),
      to_regprocedure('public.create_member_with_biometric_enrollment(uuid,uuid,text,text,text,text,text,text)'),
      to_regprocedure('public.ingest_biometric_attendance(uuid,jsonb,timestamptz)')]) p where p is not null), true)),
  ('privileges', 'ingest is service-role only',
    to_regprocedure('public.ingest_biometric_attendance(uuid,jsonb,timestamptz)') is not null
    and not has_function_privilege('authenticated', to_regprocedure('public.ingest_biometric_attendance(uuid,jsonb,timestamptz)'), 'execute')
    and has_function_privilege('service_role', to_regprocedure('public.ingest_biometric_attendance(uuid,jsonb,timestamptz)'), 'execute')),
  ('data', 'no gym is active yet',
    not exists (select 1 from public.biometric_integrations where is_enabled)),
  ('1032 (admin repo)', 'platform-admin Smart Access functions exist',
    to_regprocedure('public.admin_review_smart_access_request(uuid,boolean,text,text)') is not null
    and to_regprocedure('public.admin_update_biometric_integration(uuid,text,boolean,text,text)') is not null
    and to_regprocedure('public.admin_issue_biometric_ingest_token(uuid,text)') is not null
    and to_regprocedure('public.admin_set_package_smart_access(uuid,boolean,text)') is not null),
  ('1032 (admin repo)', 'anon cannot execute any admin Smart Access function',
    not coalesce((select bool_or(has_function_privilege('anon', p, 'execute')) from unnest(array[
      to_regprocedure('public.admin_review_smart_access_request(uuid,boolean,text,text)'),
      to_regprocedure('public.admin_update_biometric_integration(uuid,text,boolean,text,text)'),
      to_regprocedure('public.admin_issue_biometric_ingest_token(uuid,text)'),
      to_regprocedure('public.admin_set_package_smart_access(uuid,boolean,text)')]) p where p is not null), true))
)
select section, check_name, case when ok then 'PASS' else 'FAIL' end as result
from checks
order by case when ok then 1 else 0 end, section, check_name;
