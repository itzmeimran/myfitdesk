-- ═══════════════════════════════════════════════════════════════════════
-- Closes a real gap in the platform-billing workflow (migration 0028):
-- admin_myfitdesk's "Change package" action (its own migration 1004,
-- admin_change_subscription_package) reassigns organization_subscriptions.
-- package_id immediately, without touching current_period_end — by
-- explicit, documented design ("this app has no billing engine to compute
-- a fair mid-cycle credit"). For a gym that is still inside a live period
-- (trialing, or already on a paid package), that leaves the assignment
-- inert rather than deferred: the caps change today, but nothing schedules
-- what happens at the existing renewal date, so when that date arrives the
-- gym silently drops into grace/read_only exactly as if no package had
-- ever been assigned — resolveBillingAccess() only ever reads package_id
-- for its CAPS, never for whether to keep the account open past
-- current_period_end.
--
-- Fixed the same way this app fixes every other "what happens on this
-- gym's own timeline" problem: a second, explicit slot on the same row for
-- what comes NEXT, activated by dates rather than by a stored flag.
--
--   package_id / status / current_period_end   → what is true RIGHT NOW.
--   pending_package_id / pending_period_*       → what starts the moment
--                                                  current_period_end
--                                                  arrives, once assigned.
--
-- A pending package never touches today's access, price or caps — it is
-- purely "queued", exactly matching what the gym owner asked for: "it
-- shouldn't replace the trial, it should show as an upcoming package that
-- starts when the trial ends." activate_due_pending_subscription_packages()
-- below is what actually promotes it once its moment arrives — called by
-- a new daily cron (src/app/api/cron/activate-pending-subscriptions), the
-- same "derive from dates, materialize on a schedule" shape the WhatsApp
-- expiry reminders (0069) and recurring expenses (0058) already use.
-- ═══════════════════════════════════════════════════════════════════════

alter table organization_subscriptions
  add column pending_package_id uuid references platform_packages(id) on delete restrict,
  add column pending_period_start timestamptz,
  add column pending_period_end timestamptz;

-- All three null, or all three set and consistent — never a half-written
-- pending assignment sitting on the row.
alter table organization_subscriptions
  add constraint organization_subscriptions_pending_consistent check (
    (pending_package_id is null and pending_period_start is null and pending_period_end is null)
    or (
      pending_package_id is not null
      and pending_period_start is not null
      and pending_period_end is not null
      and pending_period_end > pending_period_start
    )
  );

-- ─────────────────────────────────────────────────────────────────────────
-- Promotes every subscription whose current period has actually ended and
-- which has a package queued for exactly that moment. Bulk, single
-- statement, not a per-row loop from the calling code — the same
-- "one statement = the whole write" reasoning as sell_membership_write
-- (0056) and settle_whatsapp_credit_purchase (0065): a crash between
-- reading a row's pending_* columns and writing package_id/current_period_*
-- from them is exactly the kind of half-applied state this app has been
-- burned by before.
--
-- The new period is anchored to the row's ACTUAL current_period_end at
-- activation time, not the pending_period_start recorded when the package
-- was scheduled — so an admin extending a trial with admin_extend_
-- subscription (admin_myfitdesk 1004) after scheduling a package still
-- pushes the package's start out with it, rather than letting a stale
-- schedule fire early. The package's *duration* (pending_period_end minus
-- pending_period_start) is still the one captured at scheduling time —
-- same "a later price/duration change never rewrites what was already
-- promised" rule platform_payments already follows for a real purchase.
--
-- No SECURITY DEFINER needed: this table has no write policy for any
-- client role at all (0028's own comment — "a gym extending its own
-- current_period_end by calling PostgREST is exactly the attack this table
-- exists to prevent"), and the only caller is the service-role client from
-- the cron route, which already bypasses RLS as SECURITY INVOKER. Locked
-- to service_role by explicit revoke/grant regardless, per this project's
-- own "both revokes" rule (CLAUDE.md), so a stray authenticated grant can
-- never let a gym promote its own pending package early.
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
    update organization_subscriptions os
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
