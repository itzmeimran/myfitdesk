-- 0124 Smart Access: new enrollment IDs start at 1 — read-only verification.
-- Paste into the SQL Editor of each project. Returns ONE result table of
-- PASS/FAIL rows. Changes nothing.

with checks(section, check_name, ok) as (
  values
  ('prerequisites', '0122 is applied (the floor column exists)',
    exists (select 1 from information_schema.columns where table_schema = 'public'
              and table_name = 'biometric_integrations' and column_name = 'enrollment_id_floor')),
  ('default', 'a new gym''s numbering starts at 1',
    (select column_default from information_schema.columns where table_schema = 'public'
        and table_name = 'biometric_integrations' and column_name = 'enrollment_id_floor') = '1'),
  ('data', 'no gym is still on the old 1001 starting point',
    not exists (select 1 from public.biometric_integrations where enrollment_id_floor = 1001)),
  ('data', 'every floor is still inside the allowed range',
    not exists (select 1 from public.biometric_integrations where enrollment_id_floor not between 1 and 999999))
)
select section, check_name, case when coalesce(ok, false) then 'PASS' else 'FAIL' end as result
from checks
order by (case when coalesce(ok, false) then 1 else 0 end), section, check_name;
