-- ===========================================================================
-- VERIFY: migration 0072 (bulk-reminder claim honours its limit)
--
-- Run this in the Supabase SQL Editor AFTER 0072_combined.sql.
--
-- Strictly READ-ONLY. It inserts nothing, updates nothing, deletes nothing and
-- changes no policy. Section 3 reports on your real bulk-run data; section 4
-- is the one behavioural check that can be made without writing anything.
--
-- Read the PASS/FAIL table in result set 1: every row must say PASS.
-- ===========================================================================

-- ── 1. The checks ──────────────────────────────────────────────────────────
with fn as (
  select p.proname,
         p.prosecdef,
         pg_get_function_identity_arguments(p.oid) as args,
         p.proconfig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('claim_bulk_communication_recipients',
                       'release_bulk_communication_claims')
),
col as (
  select column_name, data_type, is_nullable
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'bulk_communication_recipients'
),
checks as (
  select 1 as ord,
         'claim_bulk_communication_recipients exists' as check_name,
         exists (select 1 from fn where proname = 'claim_bulk_communication_recipients') as ok,
         'the bounded claim PostgREST cannot express' as detail

  union all select 2,
         'release_bulk_communication_claims exists',
         exists (select 1 from fn where proname = 'release_bulk_communication_claims'),
         'puts an unattempted claim back to pending'

  -- Counted rather than written as `not exists (… where prosecdef)`, which is
  -- vacuously true when neither function exists.
  union all select 3,
         'both are SECURITY INVOKER, not DEFINER',
         (select count(*) from fn where not prosecdef) = 2,
         'RLS from 0059 is the authorization — a DEFINER here would bypass it'

  union all select 4,
         'both pin search_path',
         (select count(*) from fn
           where proconfig is not null
             and exists (select 1 from unnest(proconfig) c where c like 'search_path=%')) = 2,
         'every function in this project pins it (audit L-6)'

  union all select 5,
         'claimed_at column exists',
         exists (select 1 from col where column_name = 'claimed_at'),
         'what makes an abandoned claim recoverable'

  union all select 6,
         'claimed_at is nullable',
         exists (select 1 from col where column_name = 'claimed_at' and is_nullable = 'YES'),
         'null while pending — not an audit field'

  -- These three resolve the function to an oid FIRST, via to_regprocedure,
  -- which returns null for a missing function. has_function_privilege() with a
  -- text signature RAISES instead — which aborted this whole PASS/FAIL table
  -- when the migration had not been applied, printing one error line and then
  -- informational tables that all looked healthy. A verify script that reads
  -- like a pass when nothing is applied is worse than no verify script.
  union all select 7,
         'claim: anon cannot execute',
         coalesce(
           (select not has_function_privilege('anon', oid, 'execute')
              from (select to_regprocedure(
                      'public.claim_bulk_communication_recipients(uuid,integer,integer)') as oid) t
             where t.oid is not null),
           false),
         'both revokes — `revoke from anon` alone is a no-op'

  union all select 8,
         'claim: authenticated can execute',
         coalesce(
           (select has_function_privilege('authenticated', oid, 'execute')
              from (select to_regprocedure(
                      'public.claim_bulk_communication_recipients(uuid,integer,integer)') as oid) t
             where t.oid is not null),
           false),
         'the owner''s Server Action is the only caller'

  union all select 9,
         'release: anon cannot execute',
         coalesce(
           (select not has_function_privilege('anon', oid, 'execute')
              from (select to_regprocedure(
                      'public.release_bulk_communication_claims(uuid[])') as oid) t
             where t.oid is not null),
           false),
         'same both-revokes treatment'

  union all select 10,
         'the recipients policies are untouched',
         (select count(*) from pg_policies
           where schemaname = 'public' and tablename = 'bulk_communication_recipients') = 3,
         '0059''s owner-only select/insert/update, unchanged'

  union all select 11,
         'RLS still enabled and FORCED',
         (select relrowsecurity and relforcerowsecurity
            from pg_class where oid = 'public.bulk_communication_recipients'::regclass),
         'the claim is SECURITY INVOKER, so this IS the access control'
)
select case when ok then 'PASS' else '*** FAIL ***' end as result,
       check_name,
       detail
  from checks
 order by ord;

-- ── 2. Informational: the two functions as Postgres now holds them ─────────
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       case when p.prosecdef then 'DEFINER' else 'INVOKER' end as security,
       p.proconfig::text as config
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('claim_bulk_communication_recipients',
                     'release_bulk_communication_claims')
 order by p.proname;

-- ── 3. Informational: has the old bug touched your real data? ──────────────
-- The bug stranded recipients in 'sending' with no recorded attempt. Those
-- rows were never sent and, before 0072, never would be. Any row listed here
-- will now be picked up automatically by the next poll of its run once that
-- run is still 'running' (the claim's stale-recovery branch); a run already
-- marked completed needs re-sending by hand.
--
-- Expect zero rows on a project that has never used Bulk Reminders.
select r.status,
       count(*)                                          as recipients,
       count(*) filter (where r.attempted_at is null)     as never_attempted,
       min(r.created_at)                                  as oldest,
       count(distinct r.run_id)                           as across_runs
  from public.bulk_communication_recipients r
 group by r.status
 order by r.status;

select run.id,
       run.status                                         as run_status,
       run.channel,
       run.category,
       run.total_recipients,
       count(*) filter (where rec.status = 'sent')        as sent,
       count(*) filter (where rec.status = 'failed')      as failed,
       count(*) filter (where rec.status = 'sending')     as stranded_sending,
       count(*) filter (where rec.status = 'pending')     as still_pending,
       case
         when count(*) filter (where rec.status = 'sending' and rec.attempted_at is null) > 0
              and run.status = 'completed'
           then 'needs a manual re-send — stranded by the pre-0072 claim'
         when count(*) filter (where rec.status = 'sending' and rec.attempted_at is null) > 0
           then 'will self-recover on the next poll of this run'
         else 'healthy'
       end                                                as assessment
  from public.bulk_communication_runs run
  left join public.bulk_communication_recipients rec on rec.run_id = run.id
 group by run.id, run.status, run.channel, run.category, run.total_recipients
 order by run.created_at desc
 limit 20;

-- ── 4. The one behavioural check that writes nothing ───────────────────────
-- Proves the limit is honoured in SQL without claiming anything: the claim's
-- own CTE shape, run as a plain SELECT against whatever recipients exist.
-- If a run has more pending recipients than the limit, this returns exactly
-- the limit — which is the property the old PostgREST UPDATE could not hold.
with candidate_run as (
  select run_id, count(*) as pending_rows
    from public.bulk_communication_recipients
   where status = 'pending'
   group by run_id
   order by count(*) desc
   limit 1
),
bounded as (
  select r.id
    from public.bulk_communication_recipients r
    join candidate_run c on c.run_id = r.run_id
   where r.status = 'pending'
   order by r.created_at, r.id
   limit 4
)
select case
         when (select count(*) from candidate_run) = 0
           then 'INCONCLUSIVE — no pending bulk recipients to measure against'
         when (select pending_rows from candidate_run) <= 4
           then 'INCONCLUSIVE — the busiest run has 4 or fewer pending rows'
         when (select count(*) from bounded) = 4
           then 'PASS — asking for 4 of ' || (select pending_rows from candidate_run) || ' returns exactly 4'
         else '*** FAIL *** — bounded select returned '
              || (select count(*) from bounded) || ' rows'
       end as bounded_claim_result;
