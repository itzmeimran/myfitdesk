-- Audit findings H-7 (high) and L-9 (low), one edit because they are the
-- same two policies.
--
-- H-7: `notifications_update` (0016) allows ANY member of the organization
-- to update ANY notification row in it — title, description, type,
-- entity_id, created_by, the lot. Verified during the audit: a staff token
-- rewrote all 6 notifications in the org. Since the feed is what an owner
-- reads to see "payment received", "member added", "plan changed", a staff
-- member could rewrite or fabricate that record of their own actions.
--
-- The policy is also vestigial. It existed for the shared-inbox read state
-- that 0016 put on `notifications.read_at`; 0024 moved read state into
-- `notification_reads` and left `read_at` unused. Nothing in the codebase
-- has updated a notification row since — confirmed across
-- create-notification.ts, notifications/actions.ts and
-- notifications/queries.ts, which only ever insert notifications and
-- upsert notification_reads. So this is a drop, not a narrowing: there is
-- nothing left for it to hold up.
--
-- `notifications_insert` stays (every mutation site writes a notification
-- as the signed-in user) but gets two guards it never had:
--   * created_by must be the caller — a notification cannot be attributed
--     to someone else, which is what made forgery indistinguishable from a
--     real event. Every call site already passes ctx.userId.
--   * a trainer cannot write one at all, and nobody can write one onto a
--     branch they cannot see. Trainers have no write access to members,
--     subscriptions or payments (0005), so they never legitimately produce
--     one of these events.
--
-- L-9: both policies were created without a `to` clause, so they applied
-- to `public` — every role including `anon`. RLS still required a real
-- membership so `anon` matched nothing, but naming `authenticated` is what
-- every other policy in this schema does and stops the planner evaluating
-- them for a role that can never satisfy them. Recreated with `to
-- authenticated`, matching 0001/0005/0025.
--
-- The service role is unaffected throughout: it bypasses RLS, which is how
-- the payments webhook still records a "payment received" notification
-- with no signed-in user (created_by null).

drop policy if exists "notifications_update" on public.notifications;

drop policy if exists "notifications_select" on public.notifications;
create policy "notifications_select" on public.notifications for select to authenticated
  using (organization_id = any (app.current_user_org_ids()));

drop policy if exists "notifications_insert" on public.notifications;
create policy "notifications_insert" on public.notifications for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
    and created_by = (select auth.uid())
    and (branch_id is null or branch_id = any (app.current_user_branch_ids()))
  );

-- There has never been a delete policy, so notifications remain
-- undeletable by any client role. Left that way deliberately: the feed is
-- the closest thing an owner has to a plain-language activity record until
-- the audit_log (0042) gets a screen.

-- Same L-9 correction for the read-state table (0024), which was written
-- without a `to` clause too. The predicates are unchanged — a user may
-- still only see, create or remove their own read marks — this only stops
-- them being considered for roles that can never satisfy them.
drop policy if exists "notification_reads_select_own" on public.notification_reads;
create policy "notification_reads_select_own" on public.notification_reads for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "notification_reads_insert_own" on public.notification_reads;
create policy "notification_reads_insert_own" on public.notification_reads for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.notifications n
      where n.id = notification_id
        and n.organization_id = any (app.current_user_org_ids())
    )
  );

drop policy if exists "notification_reads_delete_own" on public.notification_reads;
create policy "notification_reads_delete_own" on public.notification_reads for delete to authenticated
  using (user_id = (select auth.uid()));
