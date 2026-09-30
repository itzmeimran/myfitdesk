-- ===========================================================================
-- APPLY: staff branch payment receipt visibility
-- Source migration:
--   20260930125138_staff_branch_payment_receipt_visibility.sql
--
-- This is safe to run after the equivalent policy change was applied
-- manually: DROP POLICY + CREATE POLICY produces the same final definition.
-- Only the SELECT policy changes. Payment writes and owner-only financial
-- actions are intentionally untouched.
-- ===========================================================================

drop policy if exists payments_select on public.payments;

create policy payments_select
on public.payments
for select
to authenticated
using (
  organization_id = any (app.current_user_org_ids())
  and branch_id = any (app.current_user_branch_ids())
  and app.is_owner_or_staff(organization_id)
);
