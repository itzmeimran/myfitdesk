-- Read-only verification after migration and dev-device pause.
with checks(name, pass) as (
  values
  ('pause column exists', exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='biometric_devices'
      and column_name='fingerprint_enrollment_paused_at'
  )),
  ('queue insert guard exists', exists (
    select 1 from pg_trigger
    where tgrelid='public.biometric_device_commands'::regclass
      and tgname='reject_paused_fingerprint_enrollment' and not tgisinternal
  )),
  ('guard checks fingerprint kind and device pause',
    pg_get_functiondef('app.reject_paused_fingerprint_enrollment()'::regprocedure)
      like '%new.kind = ''enroll_fingerprint''%'
    and pg_get_functiondef('app.reject_paused_fingerprint_enrollment()'::regprocedure)
      like '%d.fingerprint_enrollment_paused_at is not null%'
  ),
  ('known dev device paused', exists (
    select 1 from public.biometric_devices
    where serial='NYU7252101091' and firmware='ZAM70-NF24HA-Ver3.3.11'
      and fingerprint_enrollment_paused_at is not null
  )),
  ('no active fingerprint command on known device', not exists (
    select 1 from public.biometric_device_commands
    where device_serial='NYU7252101091' and kind='enroll_fingerprint'
      and status in ('queued','sent')
  ))
)
select name, case when pass then 'PASS' else 'FAIL' end result from checks;
