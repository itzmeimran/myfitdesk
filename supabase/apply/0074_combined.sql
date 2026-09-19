-- ===========================================================================
-- PASTE-READY: scheduled/pending subscription package (migration 0074)
--
-- Generated verbatim from
-- supabase/migrations/0074_scheduled_subscription_package.sql, with `public.`
-- schema qualification added and idempotent guards on the column/constraint
-- adds so this is safe to re-run. If that source migration ever changes,
-- regenerate this file rather than hand-editing it here.
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste the whole file ->
--   Run. Then run supabase/apply/0074_verify.sql and read its PASS/FAIL table.
--
-- WHAT IT FIXES
--   admin_myfitdesk's "Change package" action reassigns
--   organization_subscriptions.package_id immediately, without touching
--   current_period_end -- there is no billing engine here to compute a fair
--   mid-cycle credit. For a gym still inside a live period (trialing, or
--   already on a paid package), that left the assignment inert rather than
--   deferred: caps changed today, but nothing scheduled what happens at the
--   existing renewal date -- so when that date arrived the gym silently
--   dropped into grace/read_only exactly as if no package had ever been
--   assigned.
--
-- WHAT IT TOUCHES
--   organization_subscriptions
--     + pending_package_id  uuid references platform_packages(id) on delete restrict
--     + pending_period_start timestamptz
--     + pending_period_end   timestamptz
--     + check organization_subscriptions_pending_consistent
--       (all three null, or all three set and consistent -- never half-written)
--   + function activate_due_pending_subscription_packages() returns integer
--     SECURITY INVOKER, service_role-only execute. Promotes every
--     subscription whose current period has ended and which has a package
--     queued for exactly that moment -- one statement, not a per-row loop,
--     so a crash mid-promotion can never leave a half-applied row.
--   No policy is added, changed or dropped on any table. No data is
--   backfilled, updated or deleted by this file itself.
--
-- WHO CALLS IT: a new daily cron, src/app/api/cron/activate-pending-
-- subscriptions (already in this repo's vercel.json), via the service-role
-- client. Nothing else in the app calls this function.
--
-- SAFE TO RE-RUN. `add column if not exists`, `drop constraint if exists`
-- before re-adding it, and `create or replace function`.
--
-- DEPLOY ORDER IS NOT STRICTLY LOAD-BEARING, but until this is applied the
-- new cron route will fail every run with "function ... does not exist"
-- (logged, harmless -- it has nothing to promote yet either way) rather than
-- silently doing nothing, so apply it before or shortly after deploying the
-- app code that adds the cron.
-- ===========================================================================

begin;

alter table public.organization_subscriptions
  add column if not exists pending_package_id uuid references public.platform_packages(id) on delete restrict,
  add column if not exists pending_period_start timestamptz,
  add column if not exists pending_period_end timestamptz;

-- All three null, or all three set and consistent -- never a half-written
-- pending assignment sitting on the row.
alter table public.organization_subscriptions
  drop constraint if exists organization_subscriptions_pending_consistent;
alter table public.organization_subscriptions
  add constraint organization_subscriptions_pending_consistent check (
    (pending_package_id is null and pending_period_start is null and pending_period_end is null)
    or (
      pending_package_id is not null
      and pending_period_start is not null
      and pending_period_end is not null
      and pending_period_end > pending_period_start
    )
  );

-- Promotes every subscription whose current period has actually ended and
-- which has a package queued for exactly that moment. Bulk, single
-- statement, not a per-row loop from the calling code -- a crash between
-- reading a row's pending_* columns and writing package_id/current_period_*
-- from them is exactly the kind of half-applied state this app has been
-- burned by before (sell_membership_write / 0056, settle_whatsapp_credit_
-- purchase / 0065).
--
-- The new period is anchored to the row's ACTUAL current_period_end at
-- activation time, not the pending_period_start recorded when the package
-- was scheduled -- so an admin extending a trial after scheduling a package
-- still pushes the package's start out with it, rather than letting a stale
-- schedule fire early. The package's *duration* (pending_period_end minus
-- pending_period_start) is still the one captured at scheduling time.
--
-- No SECURITY DEFINER needed: this table has no write policy for any client
-- role at all (0028's own comment -- "a gym extending its own
-- current_period_end by calling PostgREST is exactly the attack this table
-- exists to prevent"), and the only caller is the service-role client from
-- the cron route, which already bypasses RLS as SECURITY INVOKER. Locked to
-- service_role by explicit revoke/grant regardless, per this project's own
-- "both revokes" rule, so a stray authenticated grant can never let a gym
-- promote its own pending package early.
create or replace function public.activate_due_pending_subscription_packages()
returns integer
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  with activated as (
    update public.organization_subscriptions os
    set
      package_id = os.pending_package_id,
      status = 'active',
      current_period_start = os.current_period_end,
      current_period_end = os.current_period_end + (os.pending_period_end - os.pending_period_start),
      pending_package_id = null,
      pending_period_start = null,
      pending_period_end = null,
      cancelled_at = null,
      updated_at = now()
    where os.pending_package_id is not null
      and os.current_period_end <= now()
    returning os.organization_id
  )
  select count(*) into v_count from activated;
  return v_count;
end;
$$;

revoke all on function public.activate_due_pending_subscription_packages() from public, anon, authenticated;
grant execute on function public.activate_due_pending_subscription_packages() to service_role;

commit;
