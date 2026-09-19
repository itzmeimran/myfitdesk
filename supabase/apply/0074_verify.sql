-- ===========================================================================
-- VERIFY: migration 0074 (scheduled/pending subscription package)
--
-- Run this in the Supabase SQL Editor to check whether
-- supabase/migrations/0074_scheduled_subscription_package.sql has already
-- been applied to this project.
--
-- Strictly READ-ONLY. It inserts nothing, updates nothing, deletes nothing
-- and changes no policy or column, so it is safe to run any number of times
-- against the live database.
--
-- Read the PASS/FAIL table in result set 1: every row must say PASS. If any
-- row says FAIL, the migration has not (fully) landed -- run
-- supabase/apply/0074_combined.sql, then re-run this file to confirm.
-- ===========================================================================

-- ── 1. The checks ──────────────────────────────────────────────────────────
with col as (
  select column_name, data_type, is_nullable
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'organization_subscriptions'
),
con as (
  select conname, contype, confdeltype,
         confrelid::regclass::text as references_table
    from pg_constraint
   where conrelid = 'public.organization_subscriptions'::regclass
),
-- to_regprocedure resolves to an oid, or NULL if the function does not exist
-- yet -- unlike has_function_privilege() with a text signature, which RAISES
-- on a missing function and would abort this whole script before it ever
-- printed a FAIL row (the exact trap 0072's own verify script was rewritten
-- to avoid).
fn as (
  select to_regprocedure('public.activate_due_pending_subscription_packages()') as oid
),
fn_detail as (
  select p.prosecdef, p.prorettype::regtype::text as ret, p.proconfig
    from pg_proc p, fn
   where p.oid = fn.oid
),
checks as (
  select 1 as ord,
         'pending_package_id column exists' as check_name,
         exists (select 1 from col where column_name = 'pending_package_id') as ok,
         'uuid, nullable -- the queued package, set only while waiting' as detail

  union all select 2,
         'pending_period_start column exists',
         exists (select 1 from col where column_name = 'pending_period_start'),
         'timestamptz, nullable'

  union all select 3,
         'pending_period_end column exists',
         exists (select 1 from col where column_name = 'pending_period_end'),
         'timestamptz, nullable'

  union all select 4,
         'all three pending_* columns are nullable',
         (select count(*) from col
           where column_name in ('pending_package_id', 'pending_period_start', 'pending_period_end')
             and is_nullable = 'YES') = 3,
         'never set until an admin actually schedules a package'

  union all select 5,
         'pending_package_id has an FK to platform_packages',
         exists (select 1 from con
                  where contype = 'f' and references_table = 'platform_packages'),
         'the same table package_id itself points at'

  union all select 6,
         'that FK is ON DELETE RESTRICT',
         exists (select 1 from con
                  where contype = 'f' and references_table = 'platform_packages'
                    and confdeltype = 'r'),
         'a package still queued for a gym cannot be deleted out from under it'

  union all select 7,
         'organization_subscriptions_pending_consistent check exists',
         exists (select 1 from con where conname = 'organization_subscriptions_pending_consistent'
                                       and contype = 'c'),
         'all three pending_* columns null, or all three set -- never half-written'

  union all select 8,
         'activate_due_pending_subscription_packages() exists',
         (select oid from fn) is not null,
         'the function the daily cron calls'

  union all select 9,
         'it returns integer',
         coalesce((select ret from fn_detail) = 'integer', false),
         'the count of organizations it promoted this run'

  union all select 10,
         'it is SECURITY INVOKER, not DEFINER',
         coalesce((select not prosecdef from fn_detail), false),
         'organization_subscriptions has no client write policy at all (0028) -- '
         'the service-role cron caller already bypasses RLS, so DEFINER would '
         'only widen who could ever call it'

  union all select 11,
         'it pins search_path',
         coalesce(
           (select exists (select 1 from unnest(proconfig) c where c like 'search_path=%')
              from fn_detail),
           false),
         'every function in this project pins it (audit L-6)'

  -- Both revokes, per this project''s own recorded trap: `revoke from anon`
  -- alone is a no-op (EXECUTE is PUBLIC by default), and `revoke from public`
  -- alone is also not enough (Supabase''s default privileges add a separate
  -- direct grant to anon/authenticated on function creation). Confirm both
  -- rather than assuming from the SQL.
  union all select 12,
         'anon cannot execute it',
         coalesce(
           (select not has_function_privilege('anon', oid, 'execute') from fn where oid is not null),
           false),
         'no gym-facing role should ever be able to fire this directly'

  union all select 13,
         'authenticated cannot execute it',
         coalesce(
           (select not has_function_privilege('authenticated', oid, 'execute') from fn where oid is not null),
           false),
         'a gym owner promoting their own pending package early is exactly '
         'the attack 0028''s own comment already warns about for this table'

  union all select 14,
         'service_role can execute it',
         coalesce(
           (select has_function_privilege('service_role', oid, 'execute') from fn where oid is not null),
           false),
         'the only real caller: the daily cron route, via the service client'

  union all select 15,
         'organization_subscriptions RLS is still enabled and forced',
         (select relrowsecurity and relforcerowsecurity
            from pg_class where oid = 'public.organization_subscriptions'::regclass),
         'unrelated to this migration -- a sanity check that nothing else moved'
)
select case when ok then 'PASS' else '*** FAIL ***' end as result,
       check_name,
       detail
  from checks
 order by ord;

-- ── 2. Informational: the function as Postgres now holds it ────────────────
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       p.prorettype::regtype::text as returns,
       case when p.prosecdef then 'DEFINER' else 'INVOKER' end as security,
       p.proconfig::text as config
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname = 'activate_due_pending_subscription_packages';

-- ── 3. Informational: real data this migration/cron will act on ────────────
-- Expect zero rows until admin_myfitdesk''s "Change package" action is used
-- on a gym that is still inside a live (trialing or paid) period.
select organization_id,
       status,
       package_id,
       current_period_end,
       pending_package_id,
       pending_period_start,
       pending_period_end,
       case
         when pending_package_id is not null and current_period_end <= now()
           then 'due now -- the next cron run will activate this'
         when pending_package_id is not null
           then 'queued, not due yet'
         else 'no pending package'
       end as assessment
  from public.organization_subscriptions
 where pending_package_id is not null
 order by current_period_end;
