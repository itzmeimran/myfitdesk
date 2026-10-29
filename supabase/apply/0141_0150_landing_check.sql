-- Read-only: did migrations 0141-0150 (RFID card, member-code IDs, installation status, live status,
-- date/name sync, fingerprint pause, letter-ID cards) land on THIS database?
-- Paste into the Supabase SQL Editor of the project you want to check. One result table; passed=false is a gap.
with checks(migration, name, passed) as (
  values
  ('0141', 'enroll_card accepted as a command kind',
    exists (select 1 from pg_constraint where conrelid='public.biometric_device_commands'::regclass
      and conname='biometric_device_commands_kind_check' and pg_get_constraintdef(oid) like '%enroll_card%')),
  ('0141', 'card_retry_failed_at column',
    exists (select 1 from information_schema.columns where table_schema='public'
      and table_name='biometric_device_enrollments' and column_name='card_retry_failed_at')),
  ('0141', 'queue_card_enrollment function', to_regprocedure('public.queue_card_enrollment(uuid,uuid)') is not null),
  ('0141', 'card cancel-after-user-failure trigger',
    exists (select 1 from pg_trigger where tgrelid='public.biometric_device_commands'::regclass
      and tgname='biometric_cancel_card_after_user_failure' and not tgisinternal)),
  ('0142', 'allocator prefers the member code',
    coalesce((select pg_get_functiondef(p.oid) like '%member_code%' from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname='allocate_biometric_enrollment' limit 1), false)),
  ('0143', 'fingerprint status allows installing',
    exists (select 1 from pg_constraint where conrelid='public.biometric_device_enrollments'::regclass
      and conname='biometric_device_enrollments_fingerprint_status_check' and pg_get_constraintdef(oid) like '%installing%')),
  ('0144', 'existing-credential target check function',
    exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='app' and p.proname='biometric_existing_credential_target_ready')),
  ('0144', 'write gate uses the existing-credential check',
    coalesce((select pg_get_functiondef(p.oid) like '%biometric_existing_credential_target_ready%' from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='app' and p.proname='biometric_write_inventory_allowed' limit 1), false)),
  ('0145', 'device enrollments published to realtime',
    exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public'
      and tablename='biometric_device_enrollments')),
  ('0146', 'biometric_validity_trials table',
    exists (select 1 from information_schema.tables where table_schema in ('public','app') and table_name='biometric_validity_trials')),
  ('0146', 'validity trial gate function',
    exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='app' and p.proname='biometric_validity_trial_allowed')),
  ('0147', 'fingerprint_enrollment_paused_at column',
    exists (select 1 from information_schema.columns where table_schema='public'
      and table_name='biometric_devices' and column_name='fingerprint_enrollment_paused_at')),
  ('0147', 'paused-fingerprint trigger on commands',
    exists (select 1 from pg_trigger where tgrelid='public.biometric_device_commands'::regclass
      and tgname='reject_paused_fingerprint_enrollment' and not tgisinternal)),
  ('0148', 'biometric_fingerprint_trials table',
    exists (select 1 from information_schema.tables where table_schema in ('public','app') and table_name='biometric_fingerprint_trials')),
  ('0148', 'one open trial per device index',
    exists (select 1 from pg_indexes where indexname='biometric_fingerprint_trials_one_open_per_device')),
  ('0149', 'biometric_name_trials table',
    exists (select 1 from information_schema.tables where table_schema in ('public','app') and table_name='biometric_name_trials')),
  ('0149', 'desired_name / confirmed_name columns',
    (select count(*) = 2 from information_schema.columns where table_schema='public'
      and table_name='biometric_device_enrollments' and column_name in ('desired_name','confirmed_name'))),
  ('0149', 'device_name column on commands',
    exists (select 1 from information_schema.columns where table_schema='public'
      and table_name='biometric_device_commands' and column_name='device_name')),
  ('0149', 'name_update_firmware column on devices',
    exists (select 1 from information_schema.columns where table_schema='public'
      and table_name='biometric_devices' and column_name='name_update_firmware')),
  ('0149', 'member rename trigger',
    exists (select 1 from pg_trigger where tgrelid='public.members'::regclass
      and tgname='biometric_member_name_sync' and not tgisinternal)),
  ('0150', 'card function accepts letter device IDs',
    coalesce((select pg_get_functiondef(to_regprocedure('public.queue_card_enrollment(uuid,uuid)')) like '%[A-Za-z0-9][A-Za-z0-9_-]{0,31}%'
      and pg_get_functiondef(to_regprocedure('public.queue_card_enrollment(uuid,uuid)')) not like '%[0-9]{1,9}%'), false)),
  ('0150', 'card function: anon refused, authenticated allowed',
    coalesce(not has_function_privilege('anon','public.queue_card_enrollment(uuid,uuid)','execute')
      and has_function_privilege('authenticated','public.queue_card_enrollment(uuid,uuid)','execute'), false))
)
select migration, name, passed from checks order by migration, name;
