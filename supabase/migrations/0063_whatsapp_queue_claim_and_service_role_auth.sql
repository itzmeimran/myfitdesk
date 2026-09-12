-- 0063 — WhatsApp first-use blockers: cron credit authorization, a real
-- bounded queue claim, and recovery of rows stranded in 'processing'.
--
-- Closes bugs 2, 5 and 8 in WHATSAPP-INTEGRATION.md. All three are reasons
-- nothing the automated queue does would have worked on first use.

-- ---------------------------------------------------------------------------
-- 1. app.is_service_role() — the check 0062 got wrong.
--
-- 0062 gated the cron's access with `session_user = 'service_role'`,
-- reasoning that SECURITY DEFINER rewrites `current_user` but never
-- `session_user`. That half is true, but it misidentifies what Supabase
-- sets: PostgREST connects as the `authenticator` role and then issues
-- SET ROLE to the role named in the verified JWT. SET ROLE moves
-- `current_user` and leaves `session_user` as `authenticator` — so
-- `session_user` is never 'service_role' through the API, and every
-- cron-queued reminder failed with 42501 "Not authorized" before it could
-- consume a credit. Measured on the live database: SET ROLE service_role
-- leaves session_user unchanged while auth.role() reads 'service_role'.
--
-- The JWT claim is the authority instead. It cannot be spoofed by a client:
-- PostgREST only populates request.jwt.claims from a JWT it has already
-- verified against the project's signing key, and the 'role' claim is what
-- it used to choose the role in the first place.
--
-- session_user/current_user are kept as an additional accepted form purely
-- for direct database connections that carry no JWT at all — a psql session
-- or a local replica test connecting as service_role, which is how 0062's
-- own verification ran and precisely why it did not catch this.
create or replace function app.is_service_role()
returns boolean
language sql
stable
set search_path = public, app, pg_temp
as $$
  select
    coalesce(
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
      ''
    ) = 'service_role'
    or session_user = 'service_role'
    or current_user = 'service_role';
$$;

revoke all on function app.is_service_role() from public, anon;
grant execute on function app.is_service_role() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Re-issue 0062's two credit functions against the corrected check.
-- Bodies are otherwise unchanged from 0062.
create or replace function public.consume_whatsapp_credits(
  p_organization_id uuid,
  p_message_id uuid,
  p_category text default 'utility'
)
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_cost integer;
  v_balance integer;
begin
  if not (
    app.is_service_role()
    or (
      p_organization_id = any (app.current_user_org_ids())
      and app.is_owner_or_staff(p_organization_id)
    )
  ) then
    raise exception 'Not authorized to use WhatsApp credits for this organization.' using errcode = '42501';
  end if;

  select credits_cost into v_cost from public.whatsapp_credit_rates where category = p_category;
  if v_cost is null then
    v_cost := 1;
  end if;

  insert into public.whatsapp_credit_balances (organization_id)
    values (p_organization_id)
  on conflict (organization_id) do nothing;

  select balance into v_balance
    from public.whatsapp_credit_balances
    where organization_id = p_organization_id
    for update;

  if v_balance < v_cost then
    raise exception 'Insufficient WhatsApp credits.' using errcode = 'P0001';
  end if;

  begin
    insert into public.whatsapp_credit_transactions (organization_id, delta, reason, message_id, balance_after)
      values (p_organization_id, -v_cost, 'consumption', p_message_id, v_balance - v_cost);
  exception
    when unique_violation then
      -- A retry of the same message — credits were already spent on the
      -- first attempt. Idempotent no-op: return the balance unchanged.
      return v_balance;
  end;

  update public.whatsapp_credit_balances
    set balance = balance - v_cost, used_total = used_total + v_cost, updated_at = now()
    where organization_id = p_organization_id;

  return v_balance - v_cost;
end;
$$;

create or replace function public.purchase_whatsapp_credits(
  p_organization_id uuid,
  p_amount integer
)
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_balance integer;
begin
  if not (app.is_service_role() or app.is_owner(p_organization_id)) then
    raise exception 'Only the gym owner can add WhatsApp credits.' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be a positive number of credits.' using errcode = '22023';
  end if;

  insert into public.whatsapp_credit_balances (organization_id, balance, purchased_total)
    values (p_organization_id, p_amount, p_amount)
  on conflict (organization_id) do update
    set balance = whatsapp_credit_balances.balance + excluded.balance,
        purchased_total = whatsapp_credit_balances.purchased_total + excluded.purchased_total,
        updated_at = now()
  returning balance into v_balance;

  insert into public.whatsapp_credit_transactions (organization_id, delta, reason, balance_after, created_by)
    values (p_organization_id, p_amount, 'purchase', v_balance, auth.uid());

  return v_balance;
end;
$$;

-- Both revokes, per the trap this project has now hit four times (0038,
-- 0040, 0052, 0056): revoking from `anon` alone is a no-op because EXECUTE
-- is granted to PUBLIC by default, and revoking from `public` alone is also
-- not enough because Supabase's default privileges add explicit per-role
-- grants at creation time. Confirm with has_function_privilege afterwards.
revoke all on function public.consume_whatsapp_credits(uuid, uuid, text) from public, anon;
grant execute on function public.consume_whatsapp_credits(uuid, uuid, text) to authenticated, service_role;
revoke all on function public.purchase_whatsapp_credits(uuid, integer) from public, anon;
grant execute on function public.purchase_whatsapp_credits(uuid, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. claim_whatsapp_queue_batch — a claim that actually honours its limit.
--
-- The queue previously claimed rows with
--   update whatsapp_messages ... .eq(status,'queued') ... .limit(batchSize)
-- through PostgREST. Measured against this project's own API: PostgREST
-- IGNORES `limit` on an UPDATE — asked for 2 of 5 queued rows, all 5 were
-- updated and returned, with and without an accompanying `order`. So every
-- "bounded batch" claimed the entire backlog in one statement, which makes
-- batchSize and maxBatches meaningless and means one timed-out invocation
-- strands every queued message in 'processing' at once.
--
-- FOR UPDATE SKIP LOCKED is the correct primitive and cannot be expressed
-- through PostgREST at all: it both enforces the limit and lets two
-- concurrent workers claim disjoint sets without either blocking.
--
-- It also recovers rows stranded in 'processing' (bug 5): `locked_at` was
-- written by the old claim and never read by anything, so a crash mid-batch
-- removed those messages from the queue permanently. A row locked longer
-- than p_stale_lock_minutes is treated as abandoned and re-claimed. That
-- window is deliberately generous — a send that genuinely reached Meta but
-- died before recording its result would be retried, so the window must be
-- comfortably longer than any real in-flight request rather than tight.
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
begin
  -- Queue processing has no signed-in user and spans every tenant, so this
  -- is service-role only — unlike the credit functions, there is no
  -- owner/staff path into it.
  if not app.is_service_role() then
    raise exception 'Only the queue worker can claim WhatsApp messages.' using errcode = '42501';
  end if;
  if p_batch_size is null or p_batch_size <= 0 or p_batch_size > 500 then
    raise exception 'Batch size must be between 1 and 500.' using errcode = '22023';
  end if;

  return query
  with claimable as (
    select m.id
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
     limit p_batch_size
     for update skip locked
  )
  update public.whatsapp_messages m
     set status = 'processing',
         locked_at = v_now
    from claimable c
   where m.id = c.id
  returning m.*;
end;
$$;

revoke all on function public.claim_whatsapp_queue_batch(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_whatsapp_queue_batch(integer, integer) to service_role;

-- Supports the claim's ordering and the stale-lock sweep.
create index if not exists whatsapp_messages_queue_claim_idx
  on public.whatsapp_messages (status, next_attempt_at, created_at)
  where direction = 'outbound';
