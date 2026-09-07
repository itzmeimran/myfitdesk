-- Audit finding M-12 (medium): failed webhook events are recorded and then
-- nobody ever sees them, and nothing ever runs them again.
--
-- The payments webhook writes `processing_error` onto the
-- payment_provider_events row when settlement fails, and always answers
-- 200 — deliberately, because a non-200 makes Razorpay retry the same event
-- forever (plan.md §12.4). The consequence is that the only record of a
-- failure lives in a table with NO RLS policies at all, so no signed-in
-- user can read it, and no screen in the app queries it. A member's payment
-- can sit pending indefinitely with the reason sitting in a row nobody can
-- reach.
--
-- The table stays service-role-only. Widening it with a select policy would
-- hand owners the raw gateway payload — every field Razorpay chose to
-- include about a member's payment instrument — to solve a problem that
-- only needs "which events failed, when, and why". So this is a
-- SECURITY DEFINER summary instead: no payload, no signature, no ids beyond
-- the event's own, and only for an organization the caller owns.

create or replace function public.unresolved_gateway_events(p_org uuid)
returns table (
  id uuid,
  provider text,
  event_type text,
  received_at timestamptz,
  processing_error text,
  attempts integer
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  -- Owner-only, matching 0025's rule that money is owner-only: a failed
  -- settlement is a fact about the gym's takings.
  if p_org is null or not app.is_owner(p_org) then
    raise exception 'unresolved_gateway_events: owner access required'
      using errcode = '42501';
  end if;

  return query
  select e.id, e.provider, e.event_type, e.received_at, e.processing_error, e.attempts
  from public.payment_provider_events e
  where e.organization_id = p_org
    and e.processed_at is null
    and e.processing_error is not null
  order by e.received_at desc
  limit 20;
end;
$$;

-- Both revokes, per the lesson recorded in 0038/0040.
revoke execute on function public.unresolved_gateway_events(uuid) from public, anon;
grant execute on function public.unresolved_gateway_events(uuid) to authenticated, service_role;
