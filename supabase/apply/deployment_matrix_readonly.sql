-- Read-only deployment audit for the cross-environment execution board.
-- Run with an explicit project reference. This checks live catalog landmarks;
-- it deliberately does not rely on Supabase migration-history rows because
-- several serial migrations were applied manually through the SQL Editor.

with definitions as (
  select
    coalesce(pg_get_functiondef(to_regprocedure('public.accept_biometric_relay_request(text,uuid,timestamptz)')), '') as relay_admission,
    coalesce(pg_get_functiondef(to_regprocedure('app.biometric_validity_supported(uuid)')), '') as validity_support,
    coalesce(pg_get_functiondef(to_regprocedure('app.biometric_command_identity_guard()')), '') as identity_guard
), checks(serial, check_name, applied) as (
  values
    ('0117', 'expiry tracking tables and RPCs',
      to_regclass('public.expiry_reminders') is not null
      and to_regclass('public.expiry_reminder_events') is not null
      and to_regclass('public.expiry_reminder_settings') is not null
      and to_regprocedure('public.list_expiry_reminders(uuid,uuid,text,text,text,integer,integer)') is not null),
    ('0119', 'fast notification-read isolation policy',
      to_regprocedure('app.notification_gym_isolated(uuid)') is not null
      and exists (
        select 1 from pg_policies
        where schemaname = 'public' and tablename = 'notification_reads'
          and policyname = 'gym_deletion_child_isolation'
          and qual like '%notification_gym_isolated%'
      )),
    ('0120', 'daily Expiry Watch contact log',
      to_regclass('public.expiry_watch_contacts') is not null),
    ('0143', 'fingerprint installing status is allowed',
      exists (
        select 1 from pg_constraint
        where conrelid = to_regclass('public.biometric_device_enrollments')
          and conname = 'biometric_device_enrollments_fingerprint_status_check'
          and pg_get_constraintdef(oid) like '%installing%'
      )),
    ('0145', 'device enrollment status is published to Realtime',
      exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public'
          and tablename = 'biometric_device_enrollments'
      )),
    ('0156', 'unregistered signed relay serials are admitted for discovery',
      (select relay_admission like '%if exists (select 1 from public.biometric_devices d where d.serial = v_serial)%'
          and relay_admission like '%return ''inactive''%'
       from definitions)),
    ('0157+', 'active AC Push date sync is supported without per-device approval',
      (select (validity_support like '%push_dialect = ''acc''%'
          or validity_support like '%push_dialect=''acc''%')
          and validity_support not like '%validity_update_verified_at%'
       from definitions)),
    ('0159', 'two-day platform grace default and existing rows',
      coalesce((
        select pg_get_expr(d.adbin, d.adrelid) = '2'
        from pg_attribute a
        join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = to_regclass('public.organization_subscriptions')
          and a.attname = 'grace_days'
      ), false)
      and not exists (
        select 1 from public.organization_subscriptions where grace_days is distinct from 2
      )),
    ('0160-0161', 'staff enrollment/removal helpers survive later guard replacements',
      to_regprocedure('app.queue_staff_identity_removal(uuid)') is not null
      and to_regprocedure('public.queue_staff_biometric_command(text,uuid,uuid,integer)') is not null
      and to_regprocedure('public.remove_staff_door_access(uuid,uuid)') is not null
      and (select identity_guard like '%e.staff_membership_id is not null%'
          and identity_guard like '%delete_authorization%'
          and identity_guard like '%enroll_fingerprint%'
          and identity_guard like '%new.member_id is null%'
        from definitions)),
    ('0163', 'staff attendance Realtime and read-only browser access',
      exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public'
          and tablename = 'staff_attendance_events'
      )
      and has_table_privilege('authenticated', 'public.staff_attendance_events', 'select')
      and not has_table_privilege('authenticated', 'public.staff_attendance_events', 'insert,update,delete')),
    ('0165', 'signup email OTP table and service-only RPCs',
      to_regclass('public.signup_email_otps') is not null
      and to_regprocedure('public.issue_signup_email_otp(uuid,text,text,integer,integer)') is not null
      and to_regprocedure('public.verify_signup_email_otp(text,text)') is not null
      and not has_function_privilege('authenticated',
        'public.verify_signup_email_otp(text,text)', 'execute')),
    ('0166-0167', 'model-aware X990 validity commands and repaired insert guard',
      to_regprocedure('app.biometric_validity_text_for(uuid,text,date,date,text)') is not null
      and (select identity_guard like '%biometric_upsert_text_for_device%' from definitions)),
    ('0168', 'plan-group access schedules',
      to_regclass('public.plan_group_access_windows') is not null
      and to_regprocedure('public.save_plan_group_access_schedule(uuid,text,integer,integer,jsonb)') is not null
      and to_regprocedure('app.member_access_decision_at(uuid,timestamptz)') is not null),
    ('0169', 'member attendance branch/date query index',
      to_regclass('public.member_attendance_events_branch_ts_idx') is not null),
    ('0170', 'Lead board server pagination and exact aggregates',
      to_regprocedure('public.lead_board_page(uuid,uuid,text,text,text,date,integer,integer)') is not null
      and to_regclass('public.leads_branch_created_idx') is not null
      and has_function_privilege(
        'authenticated',
        'public.lead_board_page(uuid,uuid,text,text,text,date,integer,integer)',
        'execute'
      )
      and not has_function_privilege(
        'anon',
        'public.lead_board_page(uuid,uuid,text,text,text,date,integer,integer)',
        'execute'
      ))
)
select serial, check_name, case when coalesce(applied, false) then 'PASS' else 'MISSING' end as result
from checks
order by serial;
