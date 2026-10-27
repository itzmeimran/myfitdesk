-- Read-only schema/guard checks. The trial is armed separately.
with checks(name,pass) as (
 values
 ('private trial table exists',to_regclass('app.biometric_fingerprint_trials') is not null),
 ('trial table has RLS',exists(select 1 from pg_class
   where oid=to_regclass('app.biometric_fingerprint_trials') and relrowsecurity)),
 ('trial table not client writable',not has_table_privilege('authenticated',
   to_regclass('app.biometric_fingerprint_trials'),'insert,update,delete')),
 ('one-use trial consumed at queue insert',
   pg_get_functiondef('app.reject_paused_fingerprint_enrollment()'::regprocedure)
     like '%t.consumed_at is null and t.expires_at > now()%'
   and pg_get_functiondef('app.reject_paused_fingerprint_enrollment()'::regprocedure)
     like '%set consumed_at = clock_timestamp(), command_id = new.id%'),
 ('requires previously saved fingerprint',
   pg_get_functiondef('app.reject_paused_fingerprint_enrollment()'::regprocedure)
     like '%e.fingerprint_enrolled_at is not null%'),
 ('new fingerprint requests remain paused',exists(select 1 from public.biometric_devices
   where serial='NYU7252101091' and fingerprint_enrollment_paused_at is not null))
)
select name,case when pass then 'PASS' else 'FAIL' end result from checks;
