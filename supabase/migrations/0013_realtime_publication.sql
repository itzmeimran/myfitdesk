-- Enables Supabase Realtime change events for the tables the dashboard
-- subscribes to client-side (src/core/realtime/use-realtime-invalidation.ts)
-- so Payments/Members/Overview/the notifications badge refresh without a
-- manual reload when data changes from another tab, device, or staff
-- member. RLS still applies to realtime delivery — a client only receives
-- events for rows it could already SELECT.
alter publication supabase_realtime add table public.payments;
alter publication supabase_realtime add table public.member_subscriptions;
