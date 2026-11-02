select check_name, case when passed then 'PASS' else 'FAIL' end as result
from (values
  ('staff attendance is in the realtime publication', exists(
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'staff_attendance_events'
  )),
  ('authenticated users retain read-only attendance access',
    has_table_privilege('authenticated', 'public.staff_attendance_events', 'select')
    and not has_table_privilege('authenticated', 'public.staff_attendance_events', 'insert')
    and not has_table_privilege('authenticated', 'public.staff_attendance_events', 'update')
    and not has_table_privilege('authenticated', 'public.staff_attendance_events', 'delete'))
) as checks(check_name, passed)
order by check_name;
