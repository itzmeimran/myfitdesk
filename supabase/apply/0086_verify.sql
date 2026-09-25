-- ===========================================================================
-- VERIFY: migrations 0085 (scheduled WhatsApp broadcast campaigns, tenant-fair
-- queue claim, the same-branch multi-broadcast fix) and 0086 (the three
-- WhatsApp cron jobs reading their secret from Vault instead of a database
-- GUC that could not be set on this project).
--
-- Run this in the Supabase SQL Editor any time you want to confirm the whole
-- feature landed correctly — after applying, after a rotation, or just to
-- check current health.
--
-- Strictly READ-ONLY. It inserts nothing, updates nothing, deletes nothing
-- and changes no policy — including section 5, which reads vault.secrets
-- (names/timestamps only) and NEVER vault.decrypted_secrets, so the actual
-- secret value is never printed into a result set.
--
-- Read the PASS/FAIL table in result set 1: every row must say PASS.
-- Section 5 is the one check that can legitimately say NOT SET — that means
-- the two `select vault.create_secret(...)` calls haven't been run yet, not
-- that anything is broken.
-- ===========================================================================

-- ── 1. Schema / function / index checks ─────────────────────────────────────
with col as (
  select column_name, data_type, is_nullable, column_default
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'bulk_communication_runs'
),
fn as (
  select p.proname,
         p.prosecdef,
         pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'app')
     and p.proname in ('claim_due_broadcast_campaigns',
                       'release_broadcast_campaign_claim',
                       'cancel_broadcast_campaign',
                       'refresh_bulk_communication_run',
                       'claim_whatsapp_queue_batch',
                       'prune_cron_job_run_details')
),
idx as (
  select indexname, indexdef
    from pg_indexes
   where schemaname = 'public'
     and tablename = 'bulk_communication_runs'
),
checks as (
  select 1 as ord, 'pg_net extension installed' as check_name,
         exists (select 1 from pg_extension where extname = 'pg_net') as ok,
         'lets pg_cron call this app''s own HTTP routes' as detail

  union all select 2, 'supabase_vault extension installed',
         exists (select 1 from pg_extension where extname = 'supabase_vault'),
         'what 0086 reads the cron secret from'

  union all select 3, 'bulk_communication_runs.scheduled_at exists',
         exists (select 1 from col where column_name = 'scheduled_at'),
         'null for an immediate "send now" broadcast'

  union all select 4, 'bulk_communication_runs.timezone exists, not null',
         exists (select 1 from col where column_name = 'timezone' and is_nullable = 'NO'),
         'defaults Asia/Kolkata'

  union all select 5, 'bulk_communication_runs.credits_required exists',
         exists (select 1 from col where column_name = 'credits_required'),
         'the upfront estimate shown before sending'

  union all select 6, 'bulk_communication_runs.credits_consumed exists',
         exists (select 1 from col where column_name = 'credits_consumed'),
         'kept in sync by refresh_bulk_communication_run'

  union all select 7, 'bulk_communication_runs.queued_count exists',
         exists (select 1 from col where column_name = 'queued_count'),
         null

  union all select 8, 'bulk_communication_runs.claimed_at exists',
         exists (select 1 from col where column_name = 'claimed_at'),
         'set when the scheduler claims a due campaign'

  union all select 9, 'bulk_communication_runs.cancelled_at/cancelled_by exist',
         exists (select 1 from col where column_name = 'cancelled_at')
           and exists (select 1 from col where column_name = 'cancelled_by'),
         null

  union all select 10, 'bulk_communication_runs.error_message exists',
         exists (select 1 from col where column_name = 'error_message'),
         'why a scheduled campaign failed outright'

  union all select 11, 'status check constraint has all 8 statuses',
         (select pg_get_constraintdef(oid) from pg_constraint
           where conname = 'bulk_communication_runs_status_check')
           like '%scheduled%queuing%partially_failed%cancelled%',
         'draft/scheduled/queuing/running/completed/partially_failed/failed/cancelled'

  union all select 12, 'bulk_communication_runs_scheduled_idx exists',
         exists (select 1 from idx where indexname = 'bulk_communication_runs_scheduled_idx'),
         'partial index the scheduler''s claim query uses'

  union all select 13, 'bulk_communication_runs_one_active (non-broadcast) exists',
         exists (select 1 from idx
                  where indexname = 'bulk_communication_runs_one_active'
                    and indexdef like '%category <> ''broadcast''%'),
         'unchanged rule for due/expiring_soon/expired'

  union all select 14, 'bulk_communication_runs_one_active_broadcast exists',
         exists (select 1 from idx
                  where indexname = 'bulk_communication_runs_one_active_broadcast'
                    and indexdef like '%group_id%'),
         'the same-branch multi-broadcast bug fix'

  union all select 15, 'claim_due_broadcast_campaigns exists, SECURITY DEFINER',
         coalesce((select prosecdef from fn where proname = 'claim_due_broadcast_campaigns'), false),
         'the ONE global scheduler''s only job'

  union all select 16, 'release_broadcast_campaign_claim exists, SECURITY DEFINER',
         coalesce((select prosecdef from fn where proname = 'release_broadcast_campaign_claim'), false),
         null

  union all select 17, 'cancel_broadcast_campaign exists, SECURITY DEFINER',
         coalesce((select prosecdef from fn where proname = 'cancel_broadcast_campaign'), false),
         'owner-callable cancel'

  union all select 18, 'refresh_bulk_communication_run redefined (still present)',
         exists (select 1 from fn where proname = 'refresh_bulk_communication_run'),
         'now produces partially_failed and never resurrects a terminal run'

  union all select 19, 'claim_whatsapp_queue_batch redefined (still present)',
         exists (select 1 from fn where proname = 'claim_whatsapp_queue_batch'),
         'now claims fairly across tenants, not strict FIFO'

  union all select 20, 'app.prune_cron_job_run_details exists',
         exists (select 1 from fn where proname = 'prune_cron_job_run_details'),
         'keeps cron.job_run_details from growing unbounded'

  -- Privilege checks resolve the function to an oid FIRST via to_regprocedure,
  -- which returns null for a missing function rather than raising — a text
  -- signature into has_function_privilege() raises instead, which would abort
  -- this whole table and print misleadingly-healthy-looking rows after it.
  union all select 21, 'claim_due_broadcast_campaigns: anon cannot execute',
         coalesce((select not has_function_privilege('anon', oid, 'execute')
                     from (select to_regprocedure('public.claim_due_broadcast_campaigns(integer)') as oid) t
                    where t.oid is not null), false),
         'both revokes — revoke from anon alone is a no-op'

  union all select 22, 'claim_due_broadcast_campaigns: service_role can execute',
         coalesce((select has_function_privilege('service_role', oid, 'execute')
                     from (select to_regprocedure('public.claim_due_broadcast_campaigns(integer)') as oid) t
                    where t.oid is not null), false),
         'only the scheduler route calls this'

  union all select 23, 'release_broadcast_campaign_claim: anon cannot execute',
         coalesce((select not has_function_privilege('anon', oid, 'execute')
                     from (select to_regprocedure('public.release_broadcast_campaign_claim(uuid,timestamptz)') as oid) t
                    where t.oid is not null), false),
         null

  union all select 24, 'cancel_broadcast_campaign: anon cannot execute',
         coalesce((select not has_function_privilege('anon', oid, 'execute')
                     from (select to_regprocedure('public.cancel_broadcast_campaign(uuid)') as oid) t
                    where t.oid is not null), false),
         null

  union all select 25, 'cancel_broadcast_campaign: authenticated CAN execute',
         coalesce((select has_function_privilege('authenticated', oid, 'execute')
                     from (select to_regprocedure('public.cancel_broadcast_campaign(uuid)') as oid) t
                    where t.oid is not null), false),
         'the owner cancels their own campaign from the app'

  union all select 26, 'claim_whatsapp_queue_batch: anon cannot execute',
         coalesce((select not has_function_privilege('anon', oid, 'execute')
                     from (select to_regprocedure('public.claim_whatsapp_queue_batch(integer,integer)') as oid) t
                    where t.oid is not null), false),
         null

  union all select 27, 'claim_whatsapp_queue_batch: authenticated cannot execute',
         coalesce((select not has_function_privilege('authenticated', oid, 'execute')
                     from (select to_regprocedure('public.claim_whatsapp_queue_batch(integer,integer)') as oid) t
                    where t.oid is not null), false),
         'only the drain-whatsapp-queue route (service role) claims'

  union all select 28, 'prune_cron_job_run_details: anon cannot execute',
         coalesce((select not has_function_privilege('anon', oid, 'execute')
                     from (select to_regprocedure('app.prune_cron_job_run_details(integer)') as oid) t
                    where t.oid is not null), false),
         null

  -- ── cron.job state ──
  union all select 29, 'process-whatsapp-scheduled-campaigns: active, every minute',
         exists (select 1 from cron.job
                  where jobname = 'process-whatsapp-scheduled-campaigns'
                    and active and schedule = '* * * * *'),
         null

  union all select 30, 'drain-whatsapp-queue: active, every minute',
         exists (select 1 from cron.job
                  where jobname = 'drain-whatsapp-queue'
                    and active and schedule = '* * * * *'),
         'this is what actually fixed the once/day Vercel Hobby limit'

  union all select 31, 'discover-whatsapp-reminders: active, daily 04:00',
         exists (select 1 from cron.job
                  where jobname = 'discover-whatsapp-reminders'
                    and active and schedule = '0 4 * * *'),
         null

  union all select 32, 'prune-cron-job-run-details: active, daily 03:00',
         exists (select 1 from cron.job
                  where jobname = 'prune-cron-job-run-details'
                    and active and schedule = '0 3 * * *'),
         null

  union all select 33, 'all three WhatsApp jobs read from Vault (0086 applied)',
         (select count(*) from cron.job
           where jobname in ('process-whatsapp-scheduled-campaigns',
                             'drain-whatsapp-queue',
                             'discover-whatsapp-reminders')
             and command like '%vault.decrypted_secrets%') = 3,
         'if this fails, 0086 has not landed — you are still on the broken GUC approach'

  union all select 34, 'none of them still reference the old GUC',
         (select count(*) from cron.job
           where jobname in ('process-whatsapp-scheduled-campaigns',
                             'drain-whatsapp-queue',
                             'discover-whatsapp-reminders')
             and command like '%app.settings.cron_secret%') = 0,
         '0085''s abandoned alter-database approach should be fully gone'
)
select case when ok then 'PASS' else '*** FAIL ***' end as result,
       check_name,
       detail
  from checks
 order by ord;

-- ── 2. Informational: the four cron jobs as Postgres now holds them ────────
select jobid, jobname, schedule, active,
       (command like '%vault.decrypted_secrets%') as reads_from_vault
  from cron.job
 where jobname in ('process-whatsapp-scheduled-campaigns',
                   'drain-whatsapp-queue',
                   'discover-whatsapp-reminders',
                   'prune-cron-job-run-details')
 order by jobname;

-- ── 3. Informational: the two new functions' security/args ─────────────────
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       case when p.prosecdef then 'DEFINER' else 'INVOKER' end as security
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public', 'app')
   and p.proname in ('claim_due_broadcast_campaigns',
                     'release_broadcast_campaign_claim',
                     'cancel_broadcast_campaign',
                     'refresh_bulk_communication_run',
                     'claim_whatsapp_queue_batch',
                     'prune_cron_job_run_details')
 order by p.proname;

-- ── 4. Informational: have the jobs actually run, and did the HTTP call
--    succeed? A run that returns non-2xx (or errors outright) almost always
--    means the Vault secret isn't set yet, or CRON_SECRET doesn't match what
--    the app checks — see section 5 and the app's own CRON_SECRET env var.
select job.jobname,
       run.status,
       run.return_message,
       run.start_time,
       run.end_time
  from cron.job_run_details run
  join cron.job job on job.jobid = run.jobid
 where job.jobname in ('process-whatsapp-scheduled-campaigns',
                       'drain-whatsapp-queue',
                       'discover-whatsapp-reminders')
 order by run.start_time desc
 limit 15;

-- ── 5. The actual gate: do the two Vault secrets exist? Reads vault.secrets
--    (name/timestamps) ONLY — never vault.decrypted_secrets — so the real
--    secret value is never printed here.
select expected.name,
       case when s.id is null then 'NOT SET — run select vault.create_secret(...) for this name'
            else 'set (created ' || s.created_at::date || ', updated ' || s.updated_at::date || ')'
       end as status
  from (values ('cron_secret'), ('myfitdesk_base_url')) as expected(name)
  left join vault.secrets s on s.name = expected.name;
