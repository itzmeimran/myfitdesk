-- ===========================================================================
-- VERIFY: migration 0078 (WhatsApp credit fallback stops under-charging)
--
-- Run this in the Supabase SQL Editor AFTER 0078_combined.sql.
--
-- Strictly READ-ONLY. Section 1 checks the function's shape and privileges.
-- Section 2 is the one behavioural check that can be made without spending a
-- real credit: it calls the function for a category that has no rates row
-- (a value the check constraint on whatsapp_credit_rates itself refuses, so
-- this can never collide with a real category) inside a transaction that is
-- always rolled back -- nothing is written.
--
-- Read the PASS/FAIL table in result set 1: every row must say PASS.
-- ===========================================================================

-- ── 1. The checks ──────────────────────────────────────────────────────────
with fn as (
  select p.proname,
         p.prosecdef,
         pg_get_functiondef(p.oid) as def,
         p.proconfig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname = 'consume_whatsapp_credits'
),
checks as (
  select 1 as ord,
         'consume_whatsapp_credits exists' as check_name,
         exists (select 1 from fn) as ok,
         'unchanged signature from migration 0062' as detail

  union all select 2,
         'is SECURITY DEFINER',
         coalesce((select prosecdef from fn), false),
         'unchanged -- the balance/ledger tables have no client write policy'

  union all select 3,
         'pins search_path',
         coalesce((select proconfig is not null
                     and exists (select 1 from unnest(proconfig) c where c like 'search_path=%')
                   from fn), false),
         'every function in this project pins it (audit L-6)'

  union all select 4,
         'no longer defaults a missing rate to 1 credit',
         coalesce((select def not like '%v_cost := 1%' from fn), false),
         'that silent default is the bug this migration removes'

  union all select 5,
         'raises a named error for a missing rate',
         coalesce((select def like '%is not configured%' from fn), false),
         'fails loudly instead of quietly under-charging'

  union all select 6,
         'anon cannot execute',
         coalesce(
           (select not has_function_privilege('anon', oid, 'execute')
              from (select to_regprocedure('public.consume_whatsapp_credits(uuid,uuid,text)') as oid) t
             where t.oid is not null),
           false),
         'both revokes -- unchanged from 0062'

  union all select 7,
         'authenticated can execute',
         coalesce(
           (select has_function_privilege('authenticated', oid, 'execute')
              from (select to_regprocedure('public.consume_whatsapp_credits(uuid,uuid,text)') as oid) t
             where t.oid is not null),
           false),
         'the normal RLS-scoped send path'

  union all select 8,
         'service_role can execute',
         coalesce(
           (select has_function_privilege('service_role', oid, 'execute')
              from (select to_regprocedure('public.consume_whatsapp_credits(uuid,uuid,text)') as oid) t
             where t.oid is not null),
           false),
         'the cron queue worker has no signed-in user'
)
select case when ok then 'PASS' else '*** FAIL ***' end as result,
       check_name,
       detail
  from checks
 order by ord;

-- ── 2. Behavioural: an unconfigured category now raises, not charges 1 ─────
-- Wrapped in its own explicit transaction that is ALWAYS rolled back
-- afterward, on purpose: if 0078 has NOT been applied yet, the OLD function
-- does not raise at all for a missing rate -- it silently succeeds and
-- writes a real balance/ledger row (v_cost := 1). Relying on PL/pgSQL's own
-- exception-savepoint here would only undo writes on the branch that
-- raises, which is exactly the branch that does NOT write anything -- so
-- this needs an outer ROLLBACK regardless of which branch runs, or this
-- "read-only" verify script could spend a real credit on the unfixed
-- version of the function. 'bogus_check' is not a value
-- whatsapp_credit_rates.category's check constraint allows, so this can
-- never collide with a real utility/marketing/authentication send.
begin;

do $$
declare
  v_org uuid;
  v_result integer;
  v_raised boolean := false;
  v_message text := null;
begin
  select organization_id into v_org from public.whatsapp_credit_balances limit 1;
  if v_org is null then
    select id into v_org from public.organizations limit 1;
  end if;

  if v_org is null then
    raise notice 'INCONCLUSIVE -- no organization row to test against';
    return;
  end if;

  begin
    v_result := public.consume_whatsapp_credits(v_org, gen_random_uuid(), 'bogus_check');
  exception
    when others then
      v_raised := true;
      v_message := sqlerrm;
  end;

  if v_raised and v_message like '%is not configured%' then
    raise notice 'PASS -- unconfigured category raised: %', v_message;
  elsif v_raised then
    raise notice '*** FAIL *** -- raised, but not the expected message: %', v_message;
  else
    raise notice '*** FAIL *** -- an unconfigured category silently returned % credits instead of raising (this is the pre-0078 function -- apply 0078_combined.sql)', v_result;
  end if;
end $$;

rollback;

-- If this reads "WARNING: there is no transaction in progress" for the
-- ROLLBACK above, your SQL editor already wrapped the whole paste in its
-- own transaction and committed it as one unit when the script finished --
-- in that case, re-run this file a second time by itself (not appended to
-- 0078_combined.sql) so the ROLLBACK above lands inside its own transaction
-- and this section is genuinely undone.
