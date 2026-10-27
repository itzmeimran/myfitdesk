-- Read-only checks after 0140 is applied to the selected project.
with checks as (
  select 'retry_rpc_exists' as name,
         to_regprocedure('public.retry_stale_biometric_enrollment(text,uuid,uuid,integer)') is not null as passed
  union all
  select 'retry_rpc_owner_staff_only',
         not has_function_privilege('anon', 'public.retry_stale_biometric_enrollment(text,uuid,uuid,integer)', 'execute')
         and has_function_privilege('authenticated', 'public.retry_stale_biometric_enrollment(text,uuid,uuid,integer)', 'execute')
  union all
  select 'attendance_realtime_publication', exists (
    select 1 from pg_publication_tables where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'member_attendance_events'
  )
)
select name, passed from checks order by name;
