-- ===========================================================================
-- PASTE-READY: narrow notifications_select (migration 0071)
--
-- Generated verbatim from
-- supabase/migrations/0071_notifications_select_narrowing.sql with a
-- transaction wrapper added. If that migration changes, regenerate this file
-- rather than editing it here -- two copies that can drift is exactly the
-- failure mode this project keeps recording.
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste the whole file ->
--   Run. Then run supabase/apply/0071_verify.sql and read its PASS/FAIL table.
--
-- WHAT IT FIXES
--   `payment_received` / `payment_refunded` notifications carry the formatted
--   amount as their ENTIRE description, and notifications_select (0016/0045)
--   was scoped to the organization and nothing finer -- so every member of a
--   gym, including a trainer who is denied every payment row by 0025, could
--   read a running log of its income. It was reachable on three surfaces:
--   /dashboard/notifications, Overview's activity feed, and the live toast
--   that pops for every org member the instant a payment lands.
--
-- THE RULE AFTER THIS
--   owner   -- every notification in the organization (unchanged)
--   staff   -- every non-payment row, plus payment rows they recorded
--   trainer -- every non-payment row, and no payment rows at all
--   ...plus branch scope, which the read policy was missing while the insert
--   policy (0045) already had it.
--
-- WHAT IT TOUCHES: exactly one policy, `notifications_select`. No table, no
-- column, no function, no data. Nothing is backfilled and nothing is deleted.
--
-- SAFE TO RE-RUN. `drop policy if exists` then `create policy`, so running it
-- twice leaves the same single policy in place.
--
-- DEPLOY ORDER IS NOT LOAD-BEARING. The app already filters these rows
-- itself (features/notifications/visibility.ts), so the deployed code is
-- correct whether or not you have run this yet -- what changes is whether a
-- trainer calling PostgREST directly with their own token can still read the
-- amounts. Applying it before or after the matching deploy is fine either way.
--
-- ONE VISIBLE CHANGE TO EXPECT, which is correct rather than a regression: a
-- staff member's notification list and unread badge both get shorter, because
-- payment lines a colleague recorded are no longer theirs to see. They still
-- see every payment they recorded themselves, and /dashboard/payments is
-- unchanged (0025 already scoped it the same way).
-- ===========================================================================

begin;

drop policy if exists "notifications_select" on public.notifications;
create policy "notifications_select" on public.notifications for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and (branch_id is null or branch_id = any (app.current_user_branch_ids()))
    and (
      app.is_owner(organization_id)
      -- Everything that is not a money line stays a shared team feed.
      or type not in ('payment_received', 'payment_refunded')
      -- A money line is visible to whoever recorded it. Pinned to the caller
      -- at insert time by notifications_insert (0045), so this cannot be
      -- widened from the client.
      or created_by = (select auth.uid())
    )
  );

commit;
