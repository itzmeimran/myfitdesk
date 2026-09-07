-- Audit finding M-4 (medium): nothing detects a duplicate payment, and
-- migration 0025 narrowed payments_select so a staff member sees only rows
-- they recorded themselves. Two staff at one desk therefore have no way to
-- know a colleague already took the money — and three same-member,
-- same-amount, same-day pairs already exist in live data, including a
-- 2,000.00 cash payment recorded twice for one member on 2026-09-06.
--
-- Widening payments_select to fix this would undo P0.2: if staff can read
-- the rows, they can aggregate the gym's takings themselves, which is
-- exactly what that migration exists to prevent.
--
-- So this returns a BOOLEAN about one specific candidate payment instead.
-- The caller already knows the member, amount and method — they are typing
-- them — so the answer leaks nothing they don't have, while still answering
-- "has someone just recorded this?". No amounts, no totals, no other rows.
--
-- Scoped to the caller's own org AND branch via the same predicates every
-- RLS policy in this app uses, so it cannot be used to probe another tenant.

create or replace function public.recent_duplicate_payment_exists(
  p_member_id uuid,
  p_amount_minor bigint,
  p_method text,
  p_window_minutes integer default 15
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from payments p
    where p.member_id = p_member_id
      and p.organization_id = any (app.current_user_org_ids())
      and p.branch_id = any (app.current_user_branch_ids())
      and p.amount_minor = p_amount_minor
      and p.method = p_method
      and p.status in ('succeeded', 'pending_confirmation')
      and p.created_at >= now() - make_interval(mins => greatest(p_window_minutes, 0))
  );
$$;

-- Both revokes, per the lesson recorded in 0038/0040.
revoke execute on function public.recent_duplicate_payment_exists(uuid, bigint, text, integer) from public, anon;
grant execute on function public.recent_duplicate_payment_exists(uuid, bigint, text, integer) to authenticated, service_role;
