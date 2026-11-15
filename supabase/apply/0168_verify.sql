-- 0168 verification. Expected result: six PASS rows.
with checks as (
  select 1 as sort, 'plan-group access columns' as check_name,
         (select count(*) = 4 from information_schema.columns
           where table_schema = 'public' and table_name = 'plan_groups'
             and column_name in ('access_mode','entry_early_minutes','entry_late_minutes','access_schedule_revision')) as ok
  union all
  select 2, 'access windows table', to_regclass('public.plan_group_access_windows') is not null
  union all
  select 3, 'access windows RLS forced',
         (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.plan_group_access_windows'::regclass)
  union all
  select 4, 'schedule save RPC',
         to_regprocedure('public.save_plan_group_access_schedule(uuid,text,integer,integer,jsonb)') is not null
  union all
  select 5, 'decision function private',
         to_regprocedure('app.member_access_decision_at(uuid,timestamp with time zone)') is not null
           and not has_function_privilege('authenticated',
             'app.member_access_decision_at(uuid,timestamp with time zone)', 'execute')
  union all
  select 6, 'existing groups remain unrestricted',
         not exists(select 1 from public.plan_groups where access_mode <> 'unrestricted')
)
select check_name, case when ok then 'PASS' else 'FAIL' end as result from checks order by sort;
