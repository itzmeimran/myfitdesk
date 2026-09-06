-- Enables Supabase Realtime change events for the notification tables.
--
-- P2.1: a new notification should update the list and bump the bell's
-- badge live, and marking one read should clear the badge live, both
-- without a manual reload. Neither table was in the publication before —
-- realtime delivery still respects each table's own RLS (notifications is
-- org-scoped select, notification_reads is per-user select), so a client
-- only ever receives events for rows it could already SELECT itself; this
-- is the same guarantee the existing payments/member_subscriptions
-- subscriptions already rely on.
alter publication supabase_realtime add table public.notifications;
alter publication supabase_realtime add table public.notification_reads;
