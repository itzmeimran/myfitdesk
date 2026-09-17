-- Add the tables this app relies on for Supabase Realtime (Postgres
-- Changes) to the `supabase_realtime` publication. Every new Supabase
-- project already has this publication (initially empty); we only add our
-- own tables to it here. The `realtime.messages_*` partitions and
-- `supabase_realtime_messages_publication` are platform-managed and never
-- created by application migrations.

ALTER PUBLICATION supabase_realtime ADD TABLE public.expenses;
ALTER PUBLICATION supabase_realtime ADD TABLE public.inventory_sales;
ALTER PUBLICATION supabase_realtime ADD TABLE public.member_subscriptions;
ALTER PUBLICATION supabase_realtime ADD TABLE public.members;
ALTER PUBLICATION supabase_realtime ADD TABLE public.notification_reads;
ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
ALTER PUBLICATION supabase_realtime ADD TABLE public.payments;
ALTER PUBLICATION supabase_realtime ADD TABLE public.report_category_views;
