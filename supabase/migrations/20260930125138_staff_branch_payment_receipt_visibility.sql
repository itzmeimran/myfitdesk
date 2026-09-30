-- Staff payment receipt visibility.
--
-- Migration 0025 deliberately limited staff SELECTs to payments they had
-- recorded themselves. That made the front desk unable to see a member's
-- complete receipt history when an owner or colleague took the payment, and
-- could make a paid membership appear to have an outstanding balance.
--
-- The current product decision supersedes that own-till receipt-read rule:
-- owners and staff may read itemized receipts in their allowed branches;
-- trainers still receive no payment rows. Organization and branch predicates
-- remain mandatory, so this does not create cross-branch or cross-tenant read
-- access.
--
-- This migration intentionally changes SELECT only. In particular it does
-- not replace payments_insert (recorded_by remains auth.uid()), confirmation,
-- edit/void/refund controls, immutability triggers, or owner-only reporting.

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
