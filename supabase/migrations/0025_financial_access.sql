-- P0.2 — financial data becomes owner-only at the database level.
--
-- Before this migration `payments_select` let any owner *or staff* member
-- read every payment row on their branch. The UI hid the revenue cards
-- from staff, but that is only a UI convention: a staff member holding a
-- valid token could call PostgREST directly
-- (`/rest/v1/payments?select=amount_minor&branch_id=eq...`) and add up the
-- gym's entire month. The requirement is that staff must not receive
-- restricted financial data *even if they bypass the frontend*, so the
-- boundary has to be RLS, not React.
--
-- The line drawn here (owner decision):
--   owner   — every payment on every branch they own. Unchanged.
--   staff   — only payments they themselves recorded. They keep the whole
--             recording workflow (take a payment, see it land, reconcile
--             their own till) but cannot read gym-wide takings.
--   trainer — no payment access whatsoever. Unchanged from 0005.
--
-- Aggregate reporting (revenue, collection, dues) is owner-only in the app
-- as well — see src/core/auth/permissions.ts — but that is now the second
-- lock rather than the only one.

create or replace function app.is_owner(p_org uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.staff_memberships
    where user_id = (select auth.uid())
      and organization_id = p_org
      and role = 'owner'
  )
$$;

drop policy if exists payments_select on payments;
create policy payments_select on payments for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and (
      app.is_owner(organization_id)
      -- A staff member sees only their own till. `recorded_by` is stamped
      -- server-side at insert (see the insert policy below), so this can't
      -- be widened by the client.
      or recorded_by = (select auth.uid())
    )
  );

-- Staff may only ever write a payment *as themselves*. Without this a
-- staff member could insert rows attributed to the owner, and (more to the
-- point) attribute rows to another user to push them out of their own
-- visibility — or pull someone else's into it.
drop policy if exists payments_insert on payments;
create policy payments_insert on payments for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
    and (app.is_owner(organization_id) or recorded_by = (select auth.uid()))
  );

-- Confirm/reject stays owner-only, exactly as before (payments_confirm_owner
-- in 0001) — restated here only so the whole payments policy set is
-- readable in one place.
drop policy if exists payments_confirm_owner on payments;
create policy payments_confirm_owner on payments for update to authenticated
  using (app.is_owner(organization_id)) with check (app.is_owner(organization_id));
