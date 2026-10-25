-- 0122 Smart Access Phase 2A (enrollment-ID ledger and device command queue) —
-- read-only verification. Paste into the SQL Editor of each project. Returns
-- ONE result table of PASS/FAIL rows. Changes nothing.

with checks(section, check_name, ok) as (
  values
  ('prerequisites', '0113, 0115 and 0121 are applied',
    to_regclass('public.biometric_integrations') is not null
    and to_regclass('public.staff_biometric_enrollments') is not null
    and to_regclass('public.biometric_devices') is not null),

  ('schema', 'ledger, device-users and command tables exist',
    (select count(*) from pg_tables where schemaname = 'public'
      and tablename in ('biometric_enrollment_ids', 'biometric_device_users', 'biometric_device_commands')) = 3),
  ('schema', 'integrations have an enrollment_id_floor (1 to 999999; the default is 1001 until 0124 moves it to 1)',
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'biometric_integrations'
              and column_name = 'enrollment_id_floor' and column_default in ('1001', '1'))
    and exists (select 1 from pg_constraint where conname = 'biometric_integrations_floor_check')),
  ('schema', 'an ID is unique per gym integration (ledger)',
    exists (select 1 from pg_constraint where conname = 'biometric_enrollment_ids_key' and contype = 'u')),
  ('schema', 'ledger has the face / fingerprint / card status columns',
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'biometric_enrollment_ids'
      and column_name in ('face_status', 'face_enrolled_at', 'fingerprint_status', 'fingerprint_enrolled_at',
                          'card_status', 'card_enrolled_at', 'holder', 'member_id', 'staff_membership_id',
                          'source', 'origin_device_serial', 'enrollment_number')) = 12),
  ('schema', 'a double click cannot queue the same command twice',
    exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'biometric_device_commands_one_outstanding')),
  -- 0130 added the delete_user kind, but only the archive trigger writes it; a signed-in user cannot queue one.
  ('schema', 'a signed-in user cannot queue a delete',
    exists (select 1 from pg_constraint where conrelid = to_regclass('public.biometric_device_commands') and contype = 'c'
              and pg_get_constraintdef(oid) like '%info%query_user%upsert_user%enroll_face%enroll_fingerprint%')
    and not exists (select 1 from pg_proc where oid = to_regprocedure('public.queue_biometric_command(text, uuid, uuid, integer)')
                      and pg_get_functiondef(oid) like '%delete_user%')),

  ('rls', 'RLS enabled AND forced on all three tables',
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relrowsecurity and c.relforcerowsecurity
        and c.relname in ('biometric_enrollment_ids', 'biometric_device_users', 'biometric_device_commands')) = 3),
  ('rls', 'only select policies exist on the three tables (no client writes)',
    (select count(*) from pg_policies where schemaname = 'public'
      and tablename in ('biometric_enrollment_ids', 'biometric_device_users', 'biometric_device_commands')) = 3
    and not exists (select 1 from pg_policies where schemaname = 'public'
      and tablename in ('biometric_enrollment_ids', 'biometric_device_users', 'biometric_device_commands') and cmd <> 'SELECT')),
  ('rls', 'every read requires smart_access_active',
    (select count(*) from pg_policies where schemaname = 'public'
      and tablename in ('biometric_enrollment_ids', 'biometric_device_users', 'biometric_device_commands')
      and qual like '%smart_access_active%') = 3),
  ('rls', 'authenticated and anon cannot write any of the three tables',
    not has_table_privilege('authenticated', to_regclass('public.biometric_enrollment_ids'), 'insert')
    and not has_table_privilege('authenticated', to_regclass('public.biometric_enrollment_ids'), 'update')
    and not has_table_privilege('authenticated', to_regclass('public.biometric_device_commands'), 'insert')
    and not has_table_privilege('authenticated', to_regclass('public.biometric_device_commands'), 'update')
    and not has_table_privilege('authenticated', to_regclass('public.biometric_device_users'), 'insert')
    and not has_table_privilege('anon', to_regclass('public.biometric_enrollment_ids'), 'select')
    and not has_table_privilege('anon', to_regclass('public.biometric_device_commands'), 'select')),

  ('triggers', 'ledger follows member and staff mappings',
    exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where c.relname = 'member_biometric_enrollments' and t.tgname = 'biometric_ledger_member_mapping')
    and exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where c.relname = 'staff_biometric_enrollments' and t.tgname = 'biometric_ledger_staff_mapping')),
  ('triggers', 'ledger IDs are immutable; queued commands are audited',
    exists (select 1 from pg_trigger where tgname = 'biometric_enrollment_ids_immutable_keys')
    and exists (select 1 from pg_trigger where tgname = 'audit_biometric_device_commands')),
  ('functions', 'all seven public functions exist, SECURITY DEFINER with a pinned search_path',
    (select count(distinct p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef
        and p.proname in ('allocate_biometric_enrollment', 'queue_biometric_command', 'cancel_biometric_command', 'list_member_devices',
                          'claim_next_biometric_command', 'complete_biometric_command', 'biometric_note_device_ids')
        and exists (select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%')) = 7),
  ('functions', 'signed-in users can allocate, queue and cancel; anon cannot',
    to_regprocedure('public.allocate_biometric_enrollment(uuid,uuid)') is not null
    and has_function_privilege('authenticated', to_regprocedure('public.allocate_biometric_enrollment(uuid,uuid)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.queue_biometric_command(text,uuid,uuid,integer)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.cancel_biometric_command(uuid)'), 'execute')
    and has_function_privilege('authenticated', to_regprocedure('public.list_member_devices(uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.list_member_devices(uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.allocate_biometric_enrollment(uuid,uuid)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.queue_biometric_command(text,uuid,uuid,integer)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.cancel_biometric_command(uuid)'), 'execute')),
  ('functions', 'claim, complete and note-ids are service_role only (anon, authenticated, PUBLIC revoked)',
    to_regprocedure('public.claim_next_biometric_command(text)') is not null
    and has_function_privilege('service_role', to_regprocedure('public.claim_next_biometric_command(text)'), 'execute')
    and has_function_privilege('service_role', to_regprocedure('public.complete_biometric_command(text,bigint,integer,text)'), 'execute')
    and has_function_privilege('service_role', (select p.oid from pg_proc p where p.proname = 'biometric_note_device_ids' and p.pronamespace = 'public'::regnamespace order by p.pronargs desc limit 1), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.claim_next_biometric_command(text)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('public.complete_biometric_command(text,bigint,integer,text)'), 'execute')
    and not has_function_privilege('authenticated', (select p.oid from pg_proc p where p.proname = 'biometric_note_device_ids' and p.pronamespace = 'public'::regnamespace order by p.pronargs desc limit 1), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.claim_next_biometric_command(text)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('public.complete_biometric_command(text,bigint,integer,text)'), 'execute')
    and not has_function_privilege('anon', (select p.oid from pg_proc p where p.proname = 'biometric_note_device_ids' and p.pronamespace = 'public'::regnamespace order by p.pronargs desc limit 1), 'execute')),
  ('functions', 'the command-text builder is not callable by clients',
    to_regprocedure('app.biometric_command_text(text,text,text,integer)') is not null
    and not has_function_privilege('authenticated', to_regprocedure('app.biometric_command_text(text,text,text,integer)'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('app.biometric_command_text(text,text,text,integer)'), 'execute'))
)
select section, check_name, case when coalesce(ok, false) then 'PASS' else 'FAIL' end as result
from checks
order by (case when coalesce(ok, false) then 1 else 0 end), section, check_name;
