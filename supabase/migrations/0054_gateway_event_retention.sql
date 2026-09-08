-- Audit finding L-3 (low): the append-only event tables grow without bound.
--
-- Two halves, and only the second one had been half-addressed:
--
--   1. `payment_provider_events` has no prune function at all. It gains a
--      row for every webhook delivery, forever — and Razorpay retries, so a
--      single failing payment contributes many. Nothing ever removes them.
--
--   2. `query_perf_events`, `audit_log`, `rate_limits` and
--      `reminder_dispatches` all HAVE prune functions (0026, 0042, 0039,
--      0048) — and **nothing has ever called any of them.** A retention
--      function nobody runs is not retention.
--
-- This adds the missing function and gives all five a single entry point,
-- so the daily reminders cron can do retention as its last step rather than
-- each table needing its own schedule. Called from
-- src/app/api/cron/reminders/route.ts.
--
-- Deliberately NOT a pg_cron job: this project has no pg_cron and adding an
-- in-database scheduler for five deletes would be a new moving part to
-- monitor, when a cron route that already runs daily is right there.

create or replace function public.prune_payment_provider_events(p_keep_days integer default 90)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted integer;
begin
  -- Only events that were actually resolved. An unprocessed event with a
  -- processing_error is the one M-12 exists to surface — deleting those
  -- would quietly erase the thing an owner still has to act on, however
  -- old it is.
  delete from public.payment_provider_events
  where received_at < now() - make_interval(days => greatest(p_keep_days, 7))
    and processed_at is not null;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke execute on function public.prune_payment_provider_events(integer) from public, anon, authenticated;
grant execute on function public.prune_payment_provider_events(integer) to service_role;

-- One call for the caller to make, so adding a sixth table later does not
-- mean editing the cron route again. Returns what it removed, so the run
-- can log it rather than deleting silently.
create or replace function public.run_retention()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_result jsonb;
begin
  v_result := jsonb_build_object(
    'payment_provider_events', public.prune_payment_provider_events(),
    'query_perf_events',       public.prune_query_perf_events(),
    'audit_log',               public.prune_audit_log(),
    'reminder_dispatches',     public.prune_reminder_dispatches(),
    'rate_limits',             public.prune_rate_limits()
  );
  return v_result;
end;
$$;

revoke execute on function public.run_retention() from public, anon, authenticated;
grant execute on function public.run_retention() to service_role;
