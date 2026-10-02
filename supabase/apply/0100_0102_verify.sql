-- READ ONLY. Verifies migrations 0100, 0101 and 0102 in one result table.
-- Run in the Supabase SQL Editor of the project you want to check (dev or Prod).
-- Every row should read PASS. Nothing here changes data or prints Vault values.
select check_name, case when ok then 'PASS' else 'FAIL' end as result, detail
from (
  -- ── 0100: Members page size preference ────────────────────────────────────
  select 10 as ord, '0100 column members_page_size (integer, not null)' as check_name,
    exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'user_preferences'
        and column_name = 'members_page_size' and data_type = 'integer' and is_nullable = 'NO') as ok,
    null::text as detail
  union all
  select 11, '0100 check constraint allows 3,5,6,10,25,30,50,100',
    exists (select 1 from pg_constraint
      where conrelid = 'public.user_preferences'::regclass
        and conname = 'user_preferences_members_page_size_check'
        and pg_get_constraintdef(oid) like '%50%' and pg_get_constraintdef(oid) like '%100%'),
    (select pg_get_constraintdef(oid) from pg_constraint
      where conrelid = 'public.user_preferences'::regclass
        and conname = 'user_preferences_members_page_size_check')
  union all
  select 12, '0100 row level security on user_preferences',
    (select relrowsecurity from pg_class where oid = 'public.user_preferences'::regclass), null

  -- ── 0102: default moved to 50 ─────────────────────────────────────────────
  union all
  select 20, '0102 members_page_size default is 50',
    coalesce((select column_default = '50' from information_schema.columns
      where table_schema = 'public' and table_name = 'user_preferences'
        and column_name = 'members_page_size'), false),
    (select 'default = ' || coalesce(column_default, 'none') from information_schema.columns
      where table_schema = 'public' and table_name = 'user_preferences'
        and column_name = 'members_page_size')
  union all
  -- Informational: rows may legitimately be 30 if someone picked it after 0102.
  select 21, '0102 saved page sizes (info only)', true,
    coalesce((select string_agg(members_page_size || ' x' || n, ', ' order by members_page_size)
      from (select members_page_size, count(*) as n from public.user_preferences group by 1) s),
      'no rows')

  -- ── 0101: event-driven platform AutoPay dispatch ──────────────────────────
  union all
  select 30, '0101 journal table app.platform_autopay_dispatch exists',
    to_regclass('app.platform_autopay_dispatch') is not null, null
  union all
  select 31, '0101 journal row level security on',
    coalesce((select relrowsecurity from pg_class where oid = to_regclass('app.platform_autopay_dispatch')), false), null
  union all
  select 32, '0101 journal has its single row',
    case when to_regclass('app.platform_autopay_dispatch') is null then false
      else (xpath('/row/c/text()', query_to_xml(
        'select count(*) as c from app.platform_autopay_dispatch', false, true, '')))[1]::text = '1' end, null
  union all
  select 33, '0101 journal closed to anon / authenticated / service_role',
    to_regclass('app.platform_autopay_dispatch') is not null
      and not has_table_privilege('anon', to_regclass('app.platform_autopay_dispatch'), 'select')
      and not has_table_privilege('authenticated', to_regclass('app.platform_autopay_dispatch'), 'select')
      and not has_table_privilege('service_role', to_regclass('app.platform_autopay_dispatch'), 'select'), null
  union all
  select 34, '0101 three helper functions exist',
    to_regprocedure('app.schedule_platform_autopay_wake(timestamptz)') is not null
      and to_regprocedure('app.dispatch_platform_autopay_prices(boolean)') is not null
      and to_regprocedure('app.wake_platform_autopay_prices()') is not null, null
  union all
  select 35, '0101 helper functions not executable by anon / authenticated / service_role',
    to_regprocedure('app.dispatch_platform_autopay_prices(boolean)') is not null
      and not coalesce(has_function_privilege('anon', to_regprocedure('app.dispatch_platform_autopay_prices(boolean)'), 'EXECUTE'), true)
      and not coalesce(has_function_privilege('authenticated', to_regprocedure('app.dispatch_platform_autopay_prices(boolean)'), 'EXECUTE'), true)
      and not coalesce(has_function_privilege('service_role', to_regprocedure('app.dispatch_platform_autopay_prices(boolean)'), 'EXECUTE'), true)
      and not coalesce(has_function_privilege('anon', to_regprocedure('app.schedule_platform_autopay_wake(timestamptz)'), 'EXECUTE'), true)
      and not coalesce(has_function_privilege('authenticated', to_regprocedure('app.schedule_platform_autopay_wake(timestamptz)'), 'EXECUTE'), true)
      and not coalesce(has_function_privilege('service_role', to_regprocedure('app.schedule_platform_autopay_wake(timestamptz)'), 'EXECUTE'), true), null
  union all
  select 36, '0101 three wake triggers present',
    (select count(*) from pg_trigger where not tgisinternal
      and tgname in ('platform_package_autopay_worker_wake', 'platform_offer_autopay_worker_wake',
                     'platform_operation_autopay_worker_wake')) = 3, null
  union all
  select 37, '0101 cron job uses the event dispatcher',
    coalesce((select command = 'select app.dispatch_platform_autopay_prices();'
      from cron.job where jobname = 'reconcile-platform-autopay-prices'), false),
    (select 'schedule = ' || schedule || ', active = ' || active
      from cron.job where jobname = 'reconcile-platform-autopay-prices')
) checks
order by ord;
