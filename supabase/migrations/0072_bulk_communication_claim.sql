-- The last instance of the trap `0063` fixed for `whatsapp_messages`, and the
-- one CLAUDE.md's own header still lists as outstanding:
-- **PostgREST ignores `limit` on an UPDATE.** Measured on this project — a
-- claim asking for 2 of 5 rows updated all 5, with and without an `order`.
--
-- `processBulkCommunicationBatch` claimed its chunk exactly that way:
--   update bulk_communication_recipients set status='sending'
--     .eq(run_id, …).eq(status,'pending').select(…).limit(BATCH_SIZE)
-- BATCH_SIZE is 4 (WhatsApp) / 8 (SMS), so for any run bigger than one batch
-- this was not a pacing nuisance — it wedged the run permanently:
--
--   1. EVERY pending recipient flips to 'sending' on the first poll.
--   2. `limit` still caps the returned representation, so the action loops
--      over only the first few. `claimed.length` looks correctly bounded,
--      which is exactly why this was invisible from reading the code.
--   3. Every recipient past that first batch is now 'sending' — a status no
--      later claim looks for (it claims 'pending') — so it is never sent and
--      never retried.
--   4. `summarize()` counts 'sending' as outstanding, so `done` never becomes
--      true: the client polls a run that can no longer progress, forever, and
--      the run never reaches 'completed'.
--
-- So a 30-member reminder run sent 4 messages and then span. Nothing in the
-- app reported an error, because no step failed.
--
-- FOR UPDATE SKIP LOCKED is the correct primitive and cannot be expressed
-- through PostgREST at all: it enforces the limit inside SQL and lets two
-- overlapping polls claim disjoint sets without either blocking.
--
-- ── SECURITY INVOKER, deliberately unlike 0063's equivalent ────────────────
-- `claim_whatsapp_queue_batch` is SECURITY DEFINER because the queue worker is
-- the service role with no signed-in user and no RLS path to the rows. This
-- claim's only caller is a Server Action running as the gym's **owner**, who
-- already holds both `bulk_communication_recipients_select_owner` and
-- `_update_owner` (0059) — so the function needs no privilege of its own, and
-- RLS keeps doing the authorization exactly as it did for the direct UPDATE
-- this replaces. A DEFINER function here would mean re-implementing an
-- ownership check that already exists, which is a thing to get wrong rather
-- than a thing to gain. A claim naming another org's run returns zero rows
-- under RLS rather than raising — the action has already matched the run to
-- the caller's own organization before it gets here, so this is the second
-- lock, not the only one.
--
-- ── Stale-claim recovery is the other half of the fix, not scope creep ─────
-- Even with the limit honoured, a claim that cannot be released re-creates the
-- same permanent stall by a different cause: if the action dies mid-batch (a
-- deploy, a function timeout, a closed tab during the poll loop) its claimed
-- rows sit in 'sending' with nothing left running to finish or release them.
-- `claimed_at` is written by the claim and read by it, so a row held longer
-- than p_stale_minutes is treated as abandoned and re-claimed.
--
-- That window is deliberately generous rather than tight, for the same reason
-- 0063's is: a send that genuinely reached Meta/MSG91 but died before
-- recording its result WILL be retried, and the cost here is a real member
-- getting the same reminder twice. 15 minutes is comfortably longer than any
-- real in-flight request, so recovery only happens to genuinely dead claims.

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
-- SECURITY INVOKER (the default, stated for the avoidance of doubt): see the
-- header. RLS on the table is the authorization, unchanged from 0059.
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
         -- Abandoned by a batch that never finished. `attempted_at is null`
         -- keeps a row whose send was actually recorded out of this branch
         -- regardless of what its status says.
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

-- Both revokes, per the trap recorded in CLAUDE.md's P0 section (0038/0040/
-- 0052): `revoke from anon` alone is a no-op because EXECUTE is granted to
-- PUBLIC by default, and `revoke from public` alone is also not enough because
-- Supabase's default privileges add explicit per-role grants. Not a privilege
-- boundary here — the function is SECURITY INVOKER, so anon could only ever
-- reach rows anon's own RLS allows, which is none — but every function in this
-- project is locked down this way and one exception is how the next SECURITY
-- DEFINER one gets written open by copy-paste.
revoke all on function public.claim_bulk_communication_recipients(uuid, integer, integer) from public, anon;
grant execute on function public.claim_bulk_communication_recipients(uuid, integer, integer) to authenticated, service_role;

-- Releases rows a batch claimed but never attempted — what the action calls
-- when it stops early (the rate limiter backing off), so the next poll can
-- pick them up immediately instead of waiting out p_stale_minutes. Same
-- SECURITY INVOKER reasoning: the owner's own UPDATE policy authorizes it.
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
       -- Never un-send something already recorded: if a send landed between
       -- the claim and this release, attempted_at is set and the row keeps
       -- its real outcome.
       and r.attempted_at is null
    returning 1
  )
  select count(*)::integer into v_released from released;

  return v_released;
end;
$$;

revoke all on function public.release_bulk_communication_claims(uuid[]) from public, anon;
grant execute on function public.release_bulk_communication_claims(uuid[]) to authenticated, service_role;
