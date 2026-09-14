-- Closes the last open item from the 0070 pass: a trainer could read the
-- gym's takings out of the activity feed.
--
-- `payment_received` / `payment_refunded` notifications carry the formatted
-- amount as their ENTIRE description — `formatMinor(...)` at all four sites
-- that write one (recordPaymentCore, confirmPayment, refundPayment,
-- settleGatewayPayment) — and `notifications_select` (0016, restated in
-- 0045) was scoped to the organization and nothing finer. So every member of
-- a gym could read a running log of its income, one amount at a time, which
-- is exactly what P0.2's narrowing of `payments_select` (0025) exists to
-- prevent. The 0070 pass stopped the *app* from rendering those rows
-- (features/notifications/visibility.ts) but that is presentation: a trainer
-- calling PostgREST directly with their own token still read them. This is
-- the enforcement half.
--
-- It was leaking on three surfaces, not one: /dashboard/notifications, the
-- Overview activity feed, and — the one that needed no navigation at all —
-- UnreadNotificationsProvider's live toast, which pops
-- "Payment received — ₹2,800.00" for every org member the instant a payment
-- lands. Because Realtime evaluates RLS per subscriber, narrowing the policy
-- is what actually silences that third one; no amount of filtering on a page
-- would have.
--
-- ── The rule, and why it is 0025's rule rather than a new one ─────────────
--   owner   — every notification in the organization. Unchanged.
--   staff   — every non-payment notification, plus payment ones THEY wrote.
--   trainer — every non-payment notification. No payment ones at all.
--
-- Staff are narrowed here too, which goes one step past "a trainer cannot
-- read payment notifications" as the item was originally recorded — but it is
-- the same defect in the same policy. 0025 gives staff only the payments they
-- recorded themselves, precisely so they keep their own till and not gym-wide
-- takings; leaving every `payment_received` row in a shared feed hands back
-- the aggregate that policy withholds, one line at a time. `created_by` is
-- the notification-side twin of `payments.recorded_by`, and since 0045 the
-- insert policy pins it to `auth.uid()`, so a client cannot widen its own
-- visibility by attributing a row to someone else.
--
-- Accepted consequence, stated rather than discovered later: when an OWNER
-- confirms a UPI payment a staff member recorded, that "Payment confirmed"
-- row is attributed to the owner, so the staff member does not see it in the
-- feed. They still see the payment itself on /dashboard/payments
-- (`recorded_by` is theirs, which is what 0025 keys on) — they lose the
-- activity line, not the record. Gateway settlements have `created_by` null
-- (no signed-in user) and so are owner-only, which is correct: a gateway
-- capture is nobody's till.
--
-- ── Why ONLY those two types ──────────────────────────────────────────────
-- `plan_changed` also carries money ("Monthly — ₹2,800.00", see
-- recordMembershipCreated) and is deliberately NOT restricted. A trainer
-- already has branch-scoped read on `member_subscriptions` (0005 kept that
-- deliberately — only the write and payments policies changed there), and
-- that table carries `price_minor`/`agreed_price_minor` outright. Hiding a
-- membership price in the feed while leaving it readable one table over would
-- cost real UX for no security gain. Payments are different in kind: 0025
-- denies a trainer every payment row, so the feed was the only place those
-- amounts were still reachable.
--
-- **Keep the type list in sync with PAYMENT_NOTIFICATION_TYPES in
-- src/features/notifications/visibility.ts, and with the NotificationType
-- union in create-notification.ts.** If a future type carries an amount a
-- trainer cannot otherwise read (a `payment_failed`, say), add it to both.
--
-- ── Branch scope, the other half of the asymmetry ─────────────────────────
-- The same policy was org-scoped while `notifications_insert` (0045) already
-- required `branch_id is null or branch_id = any (app.current_user_branch_ids())`
-- — you could not write a notification onto a branch you cannot see, but you
-- could read every branch's. Every other tenant table in this schema is
-- branch-scoped for reads (members, subscriptions, payments), and the feed
-- carries member names, so a branch-scoped staff member was reading another
-- branch's activity. The read predicate now matches the insert one verbatim.
-- An owner is unaffected: their `staff_memberships.branch_id` is null, which
-- `app.current_user_branch_ids()` expands to every branch in the org (see
-- 0001). Org-wide rows (`branch_id is null`) stay visible to everyone,
-- exactly as the insert policy allows them to be written.
--
-- ── What this deliberately does not change ────────────────────────────────
-- * `unread_notification_count` (0024) is SECURITY INVOKER, so it inherits
--   this narrowing with no edit. That FIXES an inconsistency rather than
--   creating one: since 0070 the app hid payment rows from a trainer's list
--   while the badge still counted them, so the number disagreed with the
--   page. Now both derive from the same predicate.
-- * `markAllNotificationsRead` only ever sees rows it may read, so it stops
--   writing read marks for rows the viewer cannot see. Existing marks for
--   now-invisible rows are harmless and are left alone.
-- * `notification_reads_insert_own`'s `exists (... from notifications ...)`
--   check is evaluated with the caller's own RLS, so it narrows in step.
-- * The service role bypasses RLS entirely — the payments webhook still
--   records its notification with `created_by` null.
-- * No insert/update/delete policy changes. There is still no delete policy,
--   so notifications remain undeletable by any client role (0045).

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
