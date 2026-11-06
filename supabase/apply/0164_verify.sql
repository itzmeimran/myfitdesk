-- Read-only. One PASS/FAIL table for migration 0164. The SQL Editor runs as a
-- superuser (bypasses RLS), so access is checked by privileges, not by selecting.
select check_name, case when passed then 'PASS' else 'FAIL' end as result
from (values
  ('visitors table exists', to_regclass('public.visitors') is not null),
  ('pageviews table exists', to_regclass('public.pageviews') is not null),
  ('visitors primary key is (visitor_id, gym_id)', exists(
    select 1 from pg_index i where i.indrelid = to_regclass('public.visitors') and i.indisprimary
      and (select array_agg(a.attname::text order by a.attname) from pg_attribute a
           where a.attrelid = i.indrelid and a.attnum = any (i.indkey)) = array['gym_id','visitor_id'])),
  ('pageviews primary key is event_id', exists(
    select 1 from pg_index i where i.indrelid = to_regclass('public.pageviews') and i.indisprimary
      and (select array_agg(a.attname::text) from pg_attribute a
           where a.attrelid = i.indrelid and a.attnum = any (i.indkey)) = array['event_id'])),
  ('pageviews (gym_id, created_at) index exists', exists(
    select 1 from pg_indexes where schemaname='public' and indexname='pageviews_gym_created_idx')),
  ('pageviews (gym_id, visitor_id) index exists', exists(
    select 1 from pg_indexes where schemaname='public' and indexname='pageviews_gym_visitor_idx')),
  ('RLS enabled on both tables', coalesce((select bool_and(relrowsecurity) from pg_class
    where oid in (to_regclass('public.visitors'), to_regclass('public.pageviews'))), false)),
  ('no RLS policies defined (service role only)', not exists(
    select 1 from pg_policies where schemaname='public' and tablename in ('visitors','pageviews'))),
  ('anon/authenticated have no table privileges',
    to_regclass('public.pageviews') is not null and not coalesce(has_table_privilege('anon', to_regclass('public.pageviews'), 'select,insert,update,delete'), false)
    and not coalesce(has_table_privilege('authenticated', to_regclass('public.pageviews'), 'select,insert,update,delete'), false)
    and not coalesce(has_table_privilege('anon', to_regclass('public.visitors'), 'select,insert,update,delete'), false)
    and not coalesce(has_table_privilege('authenticated', to_regclass('public.visitors'), 'select,insert,update,delete'), false)),
  ('track_pageview is service_role only',
    coalesce(has_function_privilege('service_role', to_regprocedure('public.track_pageview(uuid,uuid,uuid,text)'), 'execute'), false)
    and not coalesce(has_function_privilege('anon', to_regprocedure('public.track_pageview(uuid,uuid,uuid,text)'), 'execute'), false)
    and not coalesce(has_function_privilege('authenticated', to_regprocedure('public.track_pageview(uuid,uuid,uuid,text)'), 'execute'), false)),
  ('visitor_stats is not callable by anon',
    coalesce(has_function_privilege('service_role', to_regprocedure('public.visitor_stats(uuid,timestamptz,timestamptz)'), 'execute'), false)
    and not coalesce(has_function_privilege('anon', to_regprocedure('public.visitor_stats(uuid,timestamptz,timestamptz)'), 'execute'), false)),
  ('helper app.is_platform_admin() exists (visitor_stats gate)',
    to_regprocedure('app.is_platform_admin()') is not null),
  ('helper app.is_service_role() exists (visitor_stats gate)',
    to_regprocedure('app.is_service_role()') is not null)
) as checks(check_name, passed)
order by check_name;
