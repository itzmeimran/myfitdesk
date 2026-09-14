-- ===========================================================================
-- PASTE-READY: bulk-reminder claim that honours its limit (migration 0072)
--
-- Generated verbatim from
-- supabase/migrations/0072_bulk_communication_claim.sql with a transaction
-- wrapper added. If that migration changes, regenerate this file rather than
-- editing it here -- two copies that can drift is exactly the failure mode
-- this project keeps recording.
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste the whole file ->
--   Run. Then run supabase/apply/0072_verify.sql and read its PASS/FAIL table.
--
-- WHAT IT FIXES
--   processBulkCommunicationBatch claimed its chunk with a PostgREST UPDATE
--   carrying a `limit`, and PostgREST IGNORES `limit` on an UPDATE (measured
--   on this project; same trap 0063 fixed for whatsapp_messages). BATCH_SIZE
--   is 4 (WhatsApp) / 8 (SMS), so for any run bigger than one batch:
--     - every pending recipient flipped to 'sending' on the first poll;
--     - only the first few were actually sent;
--     - the rest sat in 'sending', a status no later claim looks for, so they
--       were never sent and never retried;
--     - summarize() counts 'sending' as outstanding, so the run never reached
--       'completed' and the client polled a wedged run forever.
--   A 30-member run sent 4 messages and span, reporting no error.
--
-- NOT YET HIT IN PRODUCTION: no organization has a connected WhatsApp number
-- or a configured MSG91 template, and the live database had zero bulk runs, so
-- this has never run for real. Section 3 of the verify script re-checks that
-- against your actual data rather than taking it on trust.
--
-- WHAT IT TOUCHES
--   bulk_communication_recipients  + claimed_at timestamptz (nullable)
--   + function claim_bulk_communication_recipients(uuid, integer, integer)
--   + function release_bulk_communication_claims(uuid[])
--   No policy is added, changed or dropped. No data is backfilled or deleted.
--
-- SAFE TO RE-RUN. `add column if not exists` plus two `create or replace`.
--
-- DEPLOY ORDER IS NOT LOAD-BEARING. The app calls both functions through
-- supabase.rpc() and falls back to a bounded two-step claim on a
-- missing-function error, so the deployed code is correct either side of this.
-- What you gain by applying it is the atomic SKIP LOCKED claim and stale-claim
-- recovery; what you keep without it is a claim that is at least bounded.
-- ===========================================================================

begin;

alter table public.bulk_communication_recipients
  add column if not exists claimed_at timestamptz;

comment on column public.bulk_communication_recipients.claimed_at is
  'When this recipient was last claimed into status=''sending'' by '
  'claim_bulk_communication_recipients. Read by that same function to recover '
  'rows abandoned by a crashed/timed-out batch; null while pending or once a '
  'send has been recorded. Not an audit field — attempted_at is that.';

create or replace function public.claim_bulk_communication_recipients(
  p_run_id uuid,
  p_limit integer default 8,
  p_stale_minutes integer default 15
)
returns setof public.bulk_communication_recipients
language plpgsql
-- SECURITY INVOKER, deliberately unlike 0063's DEFINER equivalent: the only
-- caller is a Server Action running as the gym's owner, who already holds the
-- select and update policies from 0059, so RLS keeps doing the authorization
-- rather than this function re-implementing an ownership check.
security invoker
set search_path = public, app, pg_temp
as $$
declare
  v_now timestamptz := now();
begin
  if p_limit is null or p_limit <= 0 or p_limit > 200 then
    raise exception 'Batch size must be between 1 and 200.' using errcode = '22023';
  end if;
  if p_stale_minutes is null or p_stale_minutes < 1 then
    raise exception 'Stale window must be at least 1 minute.' using errcode = '22023';
  end if;

  return query
  with claimable as (
    select r.id
      from public.bulk_communication_recipients r
     where r.run_id = p_run_id
       and (
         r.status = 'pending'
         or (
           r.status = 'sending'
           and r.attempted_at is null
           and r.claimed_at is not null
           and r.claimed_at < v_now - make_interval(mins => p_stale_minutes)
         )
       )
     order by r.created_at, r.id
     limit p_limit
     for update skip locked
  )
  update public.bulk_communication_recipients r
     set status = 'sending',
         claimed_at = v_now
    from claimable c
   where r.id = c.id
  returning r.*;
end;
$$;

revoke all on function public.claim_bulk_communication_recipients(uuid, integer, integer) from public, anon;
grant execute on function public.claim_bulk_communication_recipients(uuid, integer, integer) to authenticated, service_role;

create or replace function public.release_bulk_communication_claims(
  p_recipient_ids uuid[]
)
returns integer
language plpgsql
security invoker
set search_path = public, app, pg_temp
as $$
declare
  v_released integer;
begin
  if p_recipient_ids is null or array_length(p_recipient_ids, 1) is null then
    return 0;
  end if;

  with released as (
    update public.bulk_communication_recipients r
       set status = 'pending',
           claimed_at = null
     where r.id = any (p_recipient_ids)
       and r.status = 'sending'
       and r.attempted_at is null
    returning 1
  )
  select count(*)::integer into v_released from released;

  return v_released;
end;
$$;

revoke all on function public.release_bulk_communication_claims(uuid[]) from public, anon;
grant execute on function public.release_bulk_communication_claims(uuid[]) to authenticated, service_role;

commit;
