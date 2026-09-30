-- ===========================================================================
-- APPLY: migration 0093 (subscription_paid_minor role gate)
--
-- Paste this whole file into the Supabase SQL Editor for the DEV project
-- (pgedlnxuuelmtpmbkdwm) and run it. Safe to run more than once -- both
-- statements are idempotent (CREATE OR REPLACE, and REVOKE/GRANT of an
-- unchanged privilege set is a no-op).
--
-- What this fixes: subscription_paid_minor() was SECURITY DEFINER and only
-- checked org/branch scope, not role -- so it bypassed payments_select RLS
-- (0025) entirely, and a trainer session (which payments_select explicitly
-- denies all payment access) could call it directly and read the real sum
-- of succeeded payments against any subscription on their branch. This adds
-- the same app.is_owner_or_staff(...) check payments_select itself already
-- enforces.
-- ===========================================================================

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
-- 0040/0041/0052/0056/0072...) -- CREATE OR REPLACE does not reliably
-- preserve a function's prior grants across every Postgres/Supabase
-- configuration, and this is the one place where getting it wrong would
-- silently reopen exactly the hole this script exists to close.
revoke execute on function public.subscription_paid_minor(uuid) from public, anon;
grant execute on function public.subscription_paid_minor(uuid) to authenticated, service_role;

select 'subscription_paid_minor role gate applied' as status;
