-- 0129 Smart Access: a failed re-enroll keeps the enrolled credential — read-only verification.
-- Paste into the SQL Editor of each project. Returns ONE result table of PASS/FAIL rows.
-- Changes nothing.

with checks(section, check_name, ok) as (
  values
  ('prerequisites', '0122 is applied (the enrollment ledger exists)',
    to_regclass('public.biometric_enrollment_ids') is not null),
  ('columns', 'face_retry_failed_at and fingerprint_retry_failed_at exist',
    (select count(*) from information_schema.columns where table_schema = 'public'
        and table_name = 'biometric_enrollment_ids'
        and column_name in ('face_retry_failed_at', 'fingerprint_retry_failed_at')) = 2),
  ('function', 'the credential setter keeps an enrolled credential when told "failed"',
    exists (select 1 from pg_proc where oid = to_regprocedure('app.biometric_set_credential(uuid, text, text, text, boolean)')
              and pg_get_functiondef(oid) like '%face_retry_failed_at%'
              and pg_get_functiondef(oid) like '%fingerprint_retry_failed_at%')),
  ('function', 'the setter is still closed to the public, anon and signed-in users',
    to_regprocedure('app.biometric_set_credential(uuid, text, text, text, boolean)') is not null
    and not has_function_privilege('anon', to_regprocedure('app.biometric_set_credential(uuid, text, text, text, boolean)'), 'execute')
    and not has_function_privilege('authenticated', to_regprocedure('app.biometric_set_credential(uuid, text, text, text, boolean)'), 'execute')),
  ('data', 'no face is left marked failed while it has an enrollment date',
    not exists (select 1 from public.biometric_enrollment_ids where face_status = 'failed' and face_enrolled_at is not null)),
  ('data', 'no fingerprint is left marked failed while it has an enrollment date',
    not exists (select 1 from public.biometric_enrollment_ids where fingerprint_status = 'failed' and fingerprint_enrolled_at is not null))
)
select section, check_name, case when coalesce(ok, false) then 'PASS' else 'FAIL' end as result
from checks
order by (case when coalesce(ok, false) then 1 else 0 end), section, check_name;
