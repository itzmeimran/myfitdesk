-- Two independent additions, bundled because they both came out of the same
-- design-fidelity pass against the original Claude Design mockup:
--
-- 1. A third role, "trainer" — read-only on members/subscriptions for their
--    branch, no payment access at all (matches the design's Roles screen:
--    "Sees assigned members and their attendance. No payment access."
--    Per-member assignment isn't built — attendance itself is deferred to
--    MVP2 per CLAUDE.md — so for now a trainer sees every member on their
--    branch, same as staff, just without write access to members/
--    subscriptions and with payments hidden entirely).
-- 2. Gym profile fields the design's Settings screen has that the schema
--    didn't: contact details, address/geo, opening hours, plus reminder
--    channel/weekly-digest and membership-policy (grace period, week start)
--    preferences. These are groundwork only, same as the two reminder
--    toggles added in 0003 — nothing reads them yet, there's no scheduled
--    job or auto-expiry logic in this codebase. GST/billing fields from the
--    mockup are deliberately NOT included: tax is explicitly out of MVP
--    scope (see CLAUDE.md "Decisions already made").

-- ─────────────────────────────────────────────────────────────────────────
-- 1. Trainer role
-- ─────────────────────────────────────────────────────────────────────────
alter table staff_memberships drop constraint staff_memberships_role_check;
alter table staff_memberships add constraint staff_memberships_role_check
  check (role in ('owner', 'staff', 'trainer'));

alter table staff_invitations drop constraint staff_invitations_role_check;
alter table staff_invitations add constraint staff_invitations_role_check
  check (role in ('owner', 'staff', 'trainer'));

create or replace function app.is_owner_or_staff(p_org uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.staff_memberships
    where user_id = (select auth.uid())
      and organization_id = p_org
      and role in ('owner', 'staff')
  )
$$;
grant execute on function app.is_owner_or_staff(uuid) to authenticated;

-- Members/subscriptions stay readable by a trainer (branch-scoped, same as
-- staff); only the write and payments policies change.
drop policy members_insert on members;
create policy members_insert on members for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );

drop policy members_update on members;
create policy members_update on members for update to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );

drop policy subscriptions_insert on member_subscriptions;
create policy subscriptions_insert on member_subscriptions for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );

drop policy subscriptions_update on member_subscriptions;
create policy subscriptions_update on member_subscriptions for update to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );

drop policy payments_select on payments;
create policy payments_select on payments for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );

drop policy payments_insert on payments;
create policy payments_insert on payments for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );

-- ─────────────────────────────────────────────────────────────────────────
-- 2. Gym profile fields
-- ─────────────────────────────────────────────────────────────────────────
alter table organizations
  add column contact_phone text,
  add column contact_email citext,
  add column opens_at time,
  add column closes_at time,
  add column address_line text,
  add column country text,
  add column state text,
  add column city text,
  add column postal_code text,
  add column grace_period_days integer not null default 3
    check (grace_period_days >= 0),
  add column week_start text not null default 'Monday'
    check (week_start in ('Monday', 'Sunday'));

alter table notification_preferences
  add column weekly_digest_enabled boolean not null default false,
  add column default_channel text not null default 'WhatsApp'
    check (default_channel in ('WhatsApp', 'SMS'));
