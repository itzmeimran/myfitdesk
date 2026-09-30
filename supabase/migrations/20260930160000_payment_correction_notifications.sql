-- Payment edit / void now write a notification, so the owner hears about them.
--
-- Before this, editRecordedPayment and voidRecordedPayment changed what the
-- gym reported as collected and told nobody: the only trace was the
-- owner-only Activity (audit) screen, which an owner has to go and look at.
-- The app now writes `payment_edited` / `payment_voided` notifications.
--
-- Both carry the formatted amount in `description` (and a member name), so
-- they are money lines in exactly the sense migration 0071 defined: withheld
-- from anyone who may not read the payment itself. 0071's policy names the
-- money types in a literal list, so the two new types have to be added HERE or
-- a trainer would receive "Payment voided — ₹2,800.00" live, which is the very
-- leak 0071 closed for `payment_received` / `payment_refunded`.
--
-- The rule is unchanged, only the list grew:
--   owner   — everything (so an owner sees a void/edit made by anyone).
--   staff   — every non-money row, plus money rows they wrote themselves.
--   trainer — every non-money row; no money rows at all.
-- Branch scope is unchanged (branch_id null or a branch the caller may see).
--
-- Nothing else needs to change: `notifications.type` is unconstrained `text`,
-- there is no insert-policy type list, and `unread_notification_count` is
-- SECURITY INVOKER so it inherits this predicate automatically.
--
-- Safe to apply before or after the app deploys. Before: no such rows exist
-- yet. After (not yet applied): the app-side filter in
-- features/notifications/visibility.ts still hides them from a trainer on the
-- page and feed; only the live toast would be exposed until this runs.

drop policy if exists "notifications_select" on public.notifications;
create policy "notifications_select" on public.notifications for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and (branch_id is null or branch_id = any (app.current_user_branch_ids()))
    and (
      app.is_owner(organization_id)
      -- Everything that is not a money line stays a shared team feed.
      or type not in ('payment_received', 'payment_refunded', 'payment_edited', 'payment_voided')
      -- A money line is visible to whoever wrote it. Pinned to the caller at
      -- insert time by notifications_insert (0045), so this cannot be widened
      -- from the client.
      or created_by = (select auth.uid())
    )
  );
