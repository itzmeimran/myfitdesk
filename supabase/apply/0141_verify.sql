-- Read-only checks after applying 0141 to the selected project.
with checks as (
  select 'card_command_kind' as name,
    exists (select 1 from pg_constraint where conrelid='public.biometric_device_commands'::regclass
      and conname='biometric_device_commands_kind_check' and pg_get_constraintdef(oid) like '%enroll_card%') as passed
  union all
  select 'card_queue_rpc', to_regprocedure('public.queue_card_enrollment(uuid,uuid)') is not null
  union all
  select 'card_queue_authenticated_only',
    not has_function_privilege('anon','public.queue_card_enrollment(uuid,uuid)','execute')
    and has_function_privilege('authenticated','public.queue_card_enrollment(uuid,uuid)','execute')
  union all
  select 'card_retry_evidence_column',
    exists (select 1 from information_schema.columns where table_schema='public'
      and table_name='biometric_device_enrollments' and column_name='card_retry_failed_at')
  union all
  select 'card_command_guard',
    exists (select 1 from pg_trigger where tgrelid='public.biometric_device_commands'::regclass
      and tgname='biometric_command_identity_guard' and not tgisinternal)
)
select name,passed from checks order by name;
