-- Trainer-role permissions audit (trainer-roles.md, finding #2) —
-- `subscription_paid_minor` (0043) is SECURITY DEFINER and only checked org/
-- branch scope, not role. Being SECURITY DEFINER it bypasses `payments_select`
-- (0025) entirely, so any authenticated member of the org/branch — trainer
-- included — could call it directly and get back the real sum of succeeded
-- payments against any subscription on their branch, even though `payments_
-- select`/`canHandlePayments` explicitly deny trainers any payment data at
-- all. This is the exact "a SECURITY DEFINER function's own predicate is
-- looser than the table policy it stands in for" trap this project's own
-- CLAUDE.md warns about elsewhere, just not yet caught here.
--
-- Fix: gate on `app.is_owner_or_staff`, matching what `payments_select`
-- itself allows (owner sees everything, staff sees their own till — this
-- function exists specifically so staff can get a true aggregate without
-- summing rows they individually can't see, per 0043's own comment — so the
-- fix narrows to is_owner_or_staff, not all the way to owner-only).
create or replace function public.subscription_paid_minor(p_subscription_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(p.amount_minor), 0)::bigint
  from payments p
  where p.subscription_id = p_subscription_id
    and p.organization_id = any (app.current_user_org_ids())
    and p.branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(p.organization_id)
    and p.status = 'succeeded';
$$;

-- Both revokes, per the lesson recorded repeatedly in this project (0038/
-- 0040/0041/0052/0056/0072...) — restated here since `create or replace`
-- does not reliably preserve a function's prior grants across every
-- Postgres/Supabase configuration, and this is the one place in the
-- codebase where getting it wrong would silently reopen exactly the hole
-- this migration exists to close.
revoke execute on function public.subscription_paid_minor(uuid) from public, anon;
grant execute on function public.subscription_paid_minor(uuid) to authenticated, service_role;
