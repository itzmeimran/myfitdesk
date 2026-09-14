-- ===========================================================================
-- VERIFY: migration 0071 (notifications_select narrowed)
--
-- Run this in the Supabase SQL Editor AFTER 0071_combined.sql.
--
-- Strictly READ-ONLY. It inserts nothing, updates nothing, deletes nothing and
-- changes no policy, so it is safe against the live database and safe to
-- re-run. Section 4 does temporarily `set local role` inside a transaction it
-- then rolls back -- that is how it measures the policy for real instead of
-- taking the catalog's word for it; it still writes nothing.
--
-- Read the PASS/FAIL table in result set 1: every row must say PASS. The rest
-- are informational and worth eyeballing rather than trusting.
-- ===========================================================================

-- ── 1. The checks ──────────────────────────────────────────────────────────
with pol as (
  select policyname, cmd, roles::text as roles, qual
    from pg_policies
   where schemaname = 'public' and tablename = 'notifications'
),
sel as (select * from pol where policyname = 'notifications_select'),
rel as (
  select relrowsecurity, relforcerowsecurity
    from pg_class where oid = 'public.notifications'::regclass
),
checks as (
  select 1 as ord,
         'notifications_select exists' as check_name,
         exists (select 1 from sel) as ok,
         'the policy this migration replaces' as detail

  union all select 2,
         'it is a SELECT policy for authenticated only',
         exists (select 1 from sel where cmd = 'SELECT' and roles = '{authenticated}'),
         'not {public} — anon must never be considered (L-9)'

  union all select 3,
         'payment types are named in the predicate',
         exists (select 1 from sel
                  where qual like '%payment_received%' and qual like '%payment_refunded%'),
         'the two types whose description IS the amount'

  union all select 4,
         'the owner carve-out is present',
         exists (select 1 from sel where qual like '%is_owner%'),
         'an owner still reads every notification in the org'

  union all select 5,
         'the own-till clause is present',
         exists (select 1 from sel where qual like '%created_by%'),
         'staff read payment lines they recorded — the twin of 0025''s recorded_by'

  union all select 6,
         'branch scope is present',
         exists (select 1 from sel where qual like '%current_user_branch_ids%'),
         'now matches notifications_insert (0045), which always had it'

  union all select 7,
         'org scope is still present',
         exists (select 1 from sel where qual like '%current_user_org_ids%'),
         'tenant isolation was never the missing part — confirm it survived'

  union all select 8,
         'no UPDATE or DELETE policy exists',
         not exists (select 1 from pol where cmd in ('UPDATE', 'DELETE')),
         '0045 dropped update; delete has never existed. A notification is a record.'

  union all select 9,
         'exactly 2 policies on the table',
         (select count(*) from pol) = 2,
         'notifications_select + notifications_insert, nothing else'

  union all select 10,
         'RLS is enabled',
         (select relrowsecurity from rel),
         'without this the whole policy is decoration'

  union all select 11,
         'RLS is FORCED',
         (select relforcerowsecurity from rel),
         'forced is what stops the table owner bypassing it'
)
select case when ok then 'PASS' else '*** FAIL ***' end as result,
       check_name,
       detail
  from checks
 order by ord;

-- ── 2. Informational: the policy exactly as Postgres now holds it ──────────
select policyname, cmd, roles::text as roles, qual
  from pg_policies
 where schemaname = 'public' and tablename = 'notifications'
 order by policyname;

-- ── 3. Informational: what this changes on YOUR data ───────────────────────
-- How many money lines exist, and how they are attributed. A row with
-- created_by null is a gateway settlement (no signed-in user wrote it) and is
-- now owner-only, which is intended: a gateway capture is nobody's till.
select count(*)                                             as payment_notifications,
       count(*) filter (where created_by is not null)        as attributed_to_a_person,
       count(*) filter (where created_by is null)            as gateway_or_system_owner_only,
       count(distinct created_by)                            as distinct_recorders
  from public.notifications
 where type in ('payment_received', 'payment_refunded');

-- Per non-owner member: how many notifications they could read before this
-- migration vs. how many now. Recomputed here for display only — the policy
-- above is what enforces it. "before" is the 0045 predicate (org-scoped,
-- everything); "after" applies the branch and money rules.
select m.email,
       m.role,
       (select count(*) from public.notifications n
         where n.organization_id = m.organization_id)        as readable_before_0071,
       (select count(*) from public.notifications n
         where n.organization_id = m.organization_id
           and (n.branch_id is null
                or m.branch_id is null
                or n.branch_id = m.branch_id)
           and (n.type not in ('payment_received', 'payment_refunded')
                or n.created_by = m.user_id))                as readable_after_0071
  from public.staff_memberships m
 where m.role <> 'owner'
 order by m.role, m.email;

-- ── 4. The real behavioural check: impersonate a live non-owner ────────────
-- The SQL Editor runs as a superuser, which BYPASSES RLS — so a plain count
-- here would prove nothing. This sets the JWT claims and role the way
-- PostgREST does, measures, and rolls back. Writes nothing either way.
begin;

-- Pick any real non-owner in this project, preferring a trainer (the strictest
-- case). Captured BEFORE the role switch, while staff_memberships is still
-- fully readable.
select set_config(
         'request.jwt.claims',
         coalesce(
           (select json_build_object('sub', user_id, 'role', 'authenticated')::text
              from public.staff_memberships
             where role <> 'owner'
             order by case role when 'trainer' then 0 else 1 end, created_at
             limit 1),
           '{}'),
         true) as impersonated_claims,
       -- Captured as the superuser, i.e. the true total, so the verdict below
       -- can tell "hidden" apart from "there was nothing to hide".
       set_config(
         'fitdesk.money_rows_total',
         (select count(*)::text from public.notifications
           where type in ('payment_received', 'payment_refunded')),
         true) as money_notifications_in_project;

set local role authenticated;

-- The verdict is role-agnostic on purpose: a trainer must see NO money line,
-- and a staff member must see none they did not record themselves. Both are
-- the same assertion — "no money row visible that this person didn't write" —
-- so this reads correctly whichever kind of non-owner got picked above.
select case
         when (select count(*) from public.staff_memberships) = 0
           then 'INCONCLUSIVE — no non-owner user in this project to test with'
         when current_setting('fitdesk.money_rows_total')::int = 0
           then 'INCONCLUSIVE — no payment notifications exist yet, so nothing to hide'
         when (select count(*) from public.notifications
                where type in ('payment_received', 'payment_refunded')
                  and created_by is distinct from (select auth.uid())) = 0
           then 'PASS — this non-owner reads no payment line they did not record'
         else '*** FAIL *** — this non-owner can still read someone else''s payment amounts'
       end                                                  as behavioural_result,
       (select role from public.staff_memberships limit 1)   as impersonated_role,
       current_setting('fitdesk.money_rows_total')::int      as money_rows_in_project,
       (select count(*) from public.notifications
         where type in ('payment_received', 'payment_refunded'))  as money_rows_they_can_read,
       (select count(*) from public.notifications
         where type not in ('payment_received', 'payment_refunded')) as normal_rows_they_can_read,
       (select count(*) from public.notifications)           as total_rows_they_can_read;

-- The badge must agree with the list, or a trainer gets an unread count they
-- can never clear. unread_notification_count is SECURITY INVOKER, so it
-- inherits the policy above rather than needing its own fix.
select public.unread_notification_count(organization_id) as their_unread_badge,
       organization_id
  from public.staff_memberships
 limit 1;

rollback;

-- Belt and braces: the rollback above already dropped the role change, but if
-- you ran only part of this file, make sure you are yourself again.
reset role;
