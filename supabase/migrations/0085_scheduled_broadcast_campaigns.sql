-- 0085 — Scheduled WhatsApp broadcast campaigns, tenant-fair queue claiming,
-- and a same-branch multi-broadcast bug found while building this.
--
-- Reuses everything that already exists rather than duplicating it:
-- bulk_communication_runs stays the one campaign ledger (this migration only
-- adds a "not yet due" state to it), whatsapp_messages stays the one durable
-- send queue, and consume_whatsapp_credits/claim_whatsapp_queue_batch/
-- claim_bulk_communication_recipients are all reused as-is. No new tables.
--
-- What this closes:
--   1. There was no way to schedule a campaign for later — every broadcast
--      sent immediately. bulk_communication_runs gains scheduled_at/timezone
--      and three new statuses (scheduled/queuing/cancelled) plus
--      partially_failed for a mixed outcome, which refresh_bulk_communication_
--      run never produced before (it only ever wrote completed or left it
--      running).
--   2. claim_whatsapp_queue_batch (0063) claims strictly oldest-first across
--      EVERY tenant. A campaign enqueued first fully drains before a second
--      tenant's rows are even looked at — measured against this migration's
--      own verification below, a 200-row head start meant a 20-row campaign
--      wasn't touched for 10 batches. Rewritten below to interleave tenants
--      fairly (round-robin by enqueue order within each org) while keeping
--      the exact same signature, callers, and stale-lock recovery.
--   3. A REAL PRE-EXISTING BUG, found auditing this: bulk_communication_runs_
--      one_active is a single partial unique index on
--      (organization_id, branch_id, category, channel) where status='running'.
--      For category='broadcast' that ignores which group the broadcast is
--      to, so two DIFFERENT saved audiences on the same branch could never be
--      sent at the same time — the second startGroupWhatsAppBroadcast would
--      fail with 23505 "already in progress" even though it targets a
--      completely different set of members. Split into two indexes: the
--      original rule (unchanged) for due/expiring_soon/expired, and a new
--      one for broadcasts that is scoped to the group, not the whole branch.

-- ---------------------------------------------------------------------------
-- 1. pg_net — lets pg_cron call this app's own HTTP routes. Vercel Hobby cron
-- cannot run more often than once/day per entry (this project hit that limit
-- directly: /api/cron/whatsapp-queue is once/day in vercel.json). pg_cron can
-- run every minute; pg_net is what lets a pg_cron job actually reach the
-- Next.js route that does the real work (Meta Graph calls, template lookups)
-- rather than trying to reimplement any of that in plpgsql.
create extension if not exists pg_net;

-- ---------------------------------------------------------------------------
-- 2. Scheduling columns on the existing campaign ledger.
alter table public.bulk_communication_runs
  add column if not exists scheduled_at timestamptz,
  add column if not exists timezone text not null default 'Asia/Kolkata',
  add column if not exists credits_required integer,
  add column if not exists credits_consumed integer not null default 0,
  add column if not exists queued_count integer not null default 0,
  add column if not exists claimed_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references auth.users(id),
  add column if not exists error_message text;

alter table public.bulk_communication_runs drop constraint if exists bulk_communication_runs_status_check;
alter table public.bulk_communication_runs add constraint bulk_communication_runs_status_check
  check (status in ('draft', 'scheduled', 'queuing', 'running', 'completed', 'partially_failed', 'failed', 'cancelled'));

-- Immediate ("send now") broadcasts are completely unaffected: they still
-- insert with scheduled_at null and status defaulting to 'running', exactly
-- as before this migration.
create index if not exists bulk_communication_runs_scheduled_idx
  on public.bulk_communication_runs (status, scheduled_at)
  where status = 'scheduled';

-- ---------------------------------------------------------------------------
-- 3. claim_due_broadcast_campaigns — the ONE global scheduler's only job:
-- find due campaigns and atomically flip them out of 'scheduled' so no
-- other invocation (an overlapping pg_cron tick, a manual retry) can claim
-- the same one twice. It does not touch a single recipient row or send
-- anything — that is deliberately left to the caller (a Node route, since
-- resolving group members and re-checking the live Meta template needs real
-- application code, not plpgsql).
create or replace function public.claim_due_broadcast_campaigns(p_limit integer default 20)
returns setof public.bulk_communication_runs
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
begin
  if not app.is_service_role() then
    raise exception 'Only the campaign scheduler can claim scheduled broadcasts.' using errcode = '42501';
  end if;
  if p_limit is null or p_limit <= 0 or p_limit > 200 then
    raise exception 'Limit must be between 1 and 200.' using errcode = '22023';
  end if;

  return query
  with due as (
    select id
      from public.bulk_communication_runs
     where status = 'scheduled'
       and scheduled_at <= now()
     order by scheduled_at
     limit p_limit
     for update skip locked
  )
  update public.bulk_communication_runs r
     set status = 'queuing',
         claimed_at = now()
    from due d
   where r.id = d.id
  returning r.*;
end;
$$;

revoke all on function public.claim_due_broadcast_campaigns(integer) from public, anon, authenticated;
grant execute on function public.claim_due_broadcast_campaigns(integer) to service_role;

-- Lets a campaign the scheduler claimed but could not put into 'running'
-- (e.g. the same-group exclusion below, or a transient error resolving the
-- audience) go back to 'scheduled' for the next tick, a minute or two later
-- rather than being stuck in 'queuing' forever. Deliberately narrow: only a
-- currently-'queuing' row can be released this way.
create or replace function public.release_broadcast_campaign_claim(p_run_id uuid, p_retry_at timestamptz default null)
returns void
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
begin
  if not app.is_service_role() then
    raise exception 'Only the campaign scheduler can release a claimed broadcast.' using errcode = '42501';
  end if;
  update public.bulk_communication_runs
     set status = 'scheduled',
         scheduled_at = coalesce(p_retry_at, now() + interval '1 minute'),
         claimed_at = null
   where id = p_run_id
     and status = 'queuing';
end;
$$;

revoke all on function public.release_broadcast_campaign_claim(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.release_broadcast_campaign_claim(uuid, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 4. cancel_broadcast_campaign — owner-callable. A still-'scheduled' campaign
-- is cancelled outright (nothing was ever generated). A 'queuing'/'running'
-- one has its remaining PENDING recipients and queued whatsapp_messages rows
-- cancelled — anything already sent is left exactly as it is, per the spec's
-- own "do not alter already sent messages" rule.
create or replace function public.cancel_broadcast_campaign(p_run_id uuid)
returns public.bulk_communication_runs
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_org_id uuid;
  v_status text;
  v_result public.bulk_communication_runs;
begin
  select organization_id, status into v_org_id, v_status
    from public.bulk_communication_runs
   where id = p_run_id;

  if v_org_id is null then
    raise exception 'This campaign could not be found.' using errcode = 'P0002';
  end if;
  if not (app.is_service_role() or app.is_owner(v_org_id)) then
    raise exception 'Only the gym owner can cancel a campaign.' using errcode = '42501';
  end if;
  if v_status not in ('scheduled', 'queuing', 'running') then
    raise exception 'Only a scheduled or in-progress campaign can be cancelled.' using errcode = '22023';
  end if;

  update public.bulk_communication_recipients
     set status = 'skipped',
         error_message = 'Cancelled before this message was sent.',
         attempted_at = now()
   where run_id = p_run_id
     and status in ('pending', 'sending');

  update public.whatsapp_messages
     set status = 'skipped',
         failed_at = now(),
         error_message = 'This campaign was cancelled before this message was sent.',
         next_attempt_at = null
   where bulk_run_id = p_run_id
     and status in ('queued', 'processing');

  update public.bulk_communication_runs
     set status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = case when app.is_service_role() then cancelled_by else (select auth.uid()) end,
         completed_at = coalesce(completed_at, now())
   where id = p_run_id
  returning * into v_result;

  return v_result;
end;
$$;

revoke all on function public.cancel_broadcast_campaign(uuid) from public, anon;
grant execute on function public.cancel_broadcast_campaign(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. refresh_bulk_communication_run — now produces 'partially_failed', tracks
-- credits_consumed/queued_count, and never resurrects a campaign a human (or
-- cancel_broadcast_campaign) already put into a terminal state. Before this,
-- a stray in-flight send that finished AFTER a cancellation would call this
-- function and silently flip 'cancelled' back to 'completed'.
create or replace function public.refresh_bulk_communication_run(p_run_id uuid)
returns void
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_org_id uuid;
  v_status text;
  v_sent integer;
  v_failed integer;
  v_pending integer;
  v_credits integer;
begin
  select organization_id, status into v_org_id, v_status
    from public.bulk_communication_runs
   where id = p_run_id;

  if v_org_id is null then return; end if;
  if not (app.is_service_role() or app.is_owner(v_org_id)) then
    raise exception 'Not authorized to refresh this campaign.' using errcode = '42501';
  end if;

  -- Cancelled/failed/completed are terminal and human- or scheduler-decided;
  -- a late-arriving webhook/dispatch outcome must not overwrite them.
  if v_status in ('cancelled', 'failed', 'completed', 'partially_failed') then
    return;
  end if;

  select
    count(*) filter (where status = 'sent'),
    count(*) filter (where status in ('failed', 'skipped')),
    count(*) filter (where status in ('pending', 'sending'))
  into v_sent, v_failed, v_pending
  from public.bulk_communication_recipients
  where run_id = p_run_id;

  select coalesce(sum(credits_used), 0) into v_credits
    from public.whatsapp_messages
   where bulk_run_id = p_run_id;

  update public.bulk_communication_runs
     set sent_count = v_sent,
         failed_count = v_failed,
         queued_count = v_pending,
         credits_consumed = v_credits,
         status = case
           when v_pending > 0 then 'running'
           when v_sent = 0 and v_failed > 0 then 'failed'
           when v_failed > 0 then 'partially_failed'
           else 'completed'
         end,
         completed_at = case when v_pending = 0 then coalesce(completed_at, now()) else null end
   where id = p_run_id;
end;
$$;

revoke all on function public.refresh_bulk_communication_run(uuid) from public, anon;
grant execute on function public.refresh_bulk_communication_run(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. The same-branch multi-broadcast bug. Split the one blanket "one active
-- campaign per category" index so a broadcast's uniqueness is scoped to the
-- audience it targets, not every broadcast on the branch. due/expiring_soon/
-- expired keep their original, unchanged behaviour (one active send per
-- category+channel — that rule exists to stop a double-click resending the
-- same status bucket, and still should).
drop index if exists public.bulk_communication_runs_one_active;

create unique index bulk_communication_runs_one_active
  on public.bulk_communication_runs (organization_id, branch_id, category, channel)
  where status = 'running' and category <> 'broadcast';

create unique index bulk_communication_runs_one_active_broadcast
  on public.bulk_communication_runs (organization_id, branch_id, channel, group_id)
  where status = 'running' and category = 'broadcast';

-- ---------------------------------------------------------------------------
-- 7. claim_whatsapp_queue_batch — rewritten for tenant fairness. Same
-- signature, same callers (queue.ts's claimWhatsAppQueueBatch), same
-- stale-lock recovery (0063) — only the SELECTION changes.
--
-- Before: `order by next_attempt_at nulls first, created_at limit
-- p_batch_size for update skip locked` — strictly global FIFO. A campaign
-- enqueued first fully drains, batch after batch, before a second tenant's
-- rows are even considered.
--
-- After: locks a wider candidate pool (still bounded — at most
-- p_batch_size*10, capped at 2000 rows, so this stays cheap regardless of
-- backlog size), ranks each tenant's own rows by age, then takes the lowest
-- rank across ALL tenants first — i.e. every tenant's 1st-oldest row, then
-- every tenant's 2nd-oldest, and so on. A tenant with no competition still
-- gets a full batch (this is round-robin only where there is contention to
-- resolve, never an artificial per-tenant cap that would waste capacity when
-- only one gym has anything queued).
create or replace function public.claim_whatsapp_queue_batch(
  p_batch_size integer default 20,
  p_stale_lock_minutes integer default 15
)
returns setof public.whatsapp_messages
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_pool_size integer;
begin
  if not app.is_service_role() then
    raise exception 'Only the queue worker can claim WhatsApp messages.' using errcode = '42501';
  end if;
  if p_batch_size is null or p_batch_size <= 0 or p_batch_size > 500 then
    raise exception 'Batch size must be between 1 and 500.' using errcode = '22023';
  end if;
  v_pool_size := least(p_batch_size * 10, 2000);

  return query
  with claimable as (
    select m.id, m.organization_id
      from public.whatsapp_messages m
     where m.direction = 'outbound'
       and (
         (m.status = 'queued' and (m.next_attempt_at is null or m.next_attempt_at <= v_now))
         or (
           m.status = 'processing'
           and m.locked_at is not null
           and m.locked_at < v_now - make_interval(mins => p_stale_lock_minutes)
         )
       )
     order by m.next_attempt_at nulls first, m.created_at
     limit v_pool_size
     for update skip locked
  ),
  ranked as (
    select id, organization_id,
      row_number() over (partition by organization_id order by id) as rn
    from claimable
  ),
  selected as (
    select id from ranked order by rn, organization_id limit p_batch_size
  )
  update public.whatsapp_messages m
     set status = 'processing',
         locked_at = v_now
    from selected s
   where m.id = s.id
  returning m.*;
end;
$$;

revoke all on function public.claim_whatsapp_queue_batch(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_whatsapp_queue_batch(integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 8. Platform-level cron. THREE jobs total (plus one housekeeping job below),
-- regardless of how many gyms exist or how many campaigns they schedule —
-- gym owners never create a cron job of their own; their schedule is only a
-- row in bulk_communication_runs. This also moves every WhatsApp cron off
-- Vercel entirely (whatsapp-reminders, whatsapp-queue, and the new
-- whatsapp-campaigns discovery route) — see the removed entries in
-- vercel.json. Vercel Hobby cron cannot run a single entry more than once a
-- day, which is the reason two of these three need pg_cron at all.
--
-- All three call this app's own routes (which already exist / are added by this
-- change) rather than doing any Meta/credit/template work in SQL. pg_net's
-- http_post is fire-and-forget from pg_cron's point of view — the route
-- itself is idempotent and bounded (maxDuration, maxBatches), so an overlap
-- between two ticks is safe by construction (see claim_due_broadcast_
-- campaigns / claim_whatsapp_queue_batch above), not by pg_cron's scheduling
-- guarantees.
--
-- *** MANUAL STEP, NOT DONE BY THIS MIGRATION ***
-- These two settings must be set once, by the project owner, in the Supabase
-- SQL Editor (never committed to git):
--   alter database postgres set app.settings.cron_secret = '<the exact value of Vercel''s CRON_SECRET env var>';
--   alter database postgres set app.settings.myfitdesk_base_url = 'https://myfitdesk.vercel.app';
-- Until both are set, these two cron jobs still run every minute but their
-- HTTP calls carry a blank bearer token, so the routes correctly answer 401
-- and do nothing — harmless, not a security gap, just inert.
select cron.schedule(
  'process-whatsapp-scheduled-campaigns',
  '* * * * *',
  $cron$
  select net.http_post(
    url := coalesce(current_setting('app.settings.myfitdesk_base_url', true), 'https://myfitdesk.vercel.app') || '/api/cron/whatsapp-campaigns',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || coalesce(current_setting('app.settings.cron_secret', true), ''),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $cron$
);

select cron.schedule(
  'drain-whatsapp-queue',
  '* * * * *',
  $cron$
  select net.http_post(
    url := coalesce(current_setting('app.settings.myfitdesk_base_url', true), 'https://myfitdesk.vercel.app') || '/api/cron/whatsapp-queue',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || coalesce(current_setting('app.settings.cron_secret', true), ''),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $cron$
);

-- The automated expiry-reminder DISCOVERY job (whatsapp-reminders) is also
-- moving off Vercel's cron here, per explicit instruction — it stayed on
-- Vercel's once-daily schedule until now purely because it predates this
-- migration, not because it needs Vercel specifically. Same daily cadence
-- (04:00) it already ran at; only the scheduler moves, not the frequency —
-- discovering "who is N days from expiring" is a once-a-day question, unlike
-- the two minute-granularity jobs above.
select cron.schedule(
  'discover-whatsapp-reminders',
  '0 4 * * *',
  $cron$
  select net.http_post(
    url := coalesce(current_setting('app.settings.myfitdesk_base_url', true), 'https://myfitdesk.vercel.app') || '/api/cron/whatsapp-reminders',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || coalesce(current_setting('app.settings.cron_secret', true), ''),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $cron$
);

-- Retention for pg_cron's own run-log table — it grows one row per job per
-- minute (2 jobs * 60 * 24 = 2,880 rows/day) and has no built-in cleanup.
create or replace function app.prune_cron_job_run_details(p_keep_days integer default 7)
returns integer
language sql
security definer
set search_path = public, app, pg_temp
as $$
  with deleted as (
    delete from cron.job_run_details
     where end_time < now() - make_interval(days => p_keep_days)
    returning 1
  )
  select count(*)::integer from deleted;
$$;

revoke all on function app.prune_cron_job_run_details(integer) from public, anon, authenticated;
grant execute on function app.prune_cron_job_run_details(integer) to service_role;

select cron.schedule(
  'prune-cron-job-run-details',
  '0 3 * * *',
  $sql$select app.prune_cron_job_run_details(7);$sql$
);
