-- ===========================================================================
-- PASTE-READY: allow a WhatsApp reminder on the expiry day itself (0092)
--
-- Generated verbatim from
-- supabase/migrations/0092_allow_zero_reminder_offset.sql with a
-- transaction wrapper added. If that migration changes, regenerate this
-- file rather than editing it here.
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste the whole file ->
--   Run. Then run 0092_verify.sql and read its PASS/FAIL table.
--
-- WHAT IT FIXES
--   The before-expiry reminder ladder (whatsapp_integrations.expiry_reminder_
--   days, default 3) sent one message per day counting down to the expiry
--   date, but stopped one day short of it -- day 0, the expiry date itself,
--   was refused by a CHECK constraint on reminder_offset_days
--   (`<> 0`), written when nothing in the app messaged a member on their
--   actual expiry day. Owner decision, 2026-09-28: the ladder should now run
--   through the expiry day, so a member gets -3, -2, -1, 0 (expires today),
--   then the separate post-expiry message 1 day after.
--
-- WHAT IT TOUCHES
--   One CHECK constraint on whatsapp_messages.reminder_offset_days --
--   relaxed to allow 0 alongside every other value from -60 to 60. Nothing
--   else changes: the existing dedupe index (organization_id, subscription_
--   id, template_name, reminder_due_date, reminder_offset_days) already
--   treats 0 like any other value in that key, it was only ever this CHECK
--   stopping a row with offset 0 from being written at all.
--
-- SAFE TO RE-RUN. Drops the constraint first if it already exists, then
-- recreates it.
--
-- DEPLOY ORDER MATTERS HERE, the other direction from most migrations in
-- this app: the app code (src/features/whatsapp/expiry-reminders.ts) now
-- tries to enqueue an offset-0 row on the expiry day. Until this migration
-- is applied, that specific insert fails its CHECK constraint and that one
-- day's message is skipped -- every other rung of the ladder, and the
-- post-expiry message, are unaffected either way.
-- ===========================================================================

begin;

alter table public.whatsapp_messages
  drop constraint if exists whatsapp_messages_reminder_offset_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_reminder_offset_check
  check (reminder_offset_days is null or reminder_offset_days between -60 and 60);

comment on column public.whatsapp_messages.reminder_offset_days is
  'Which rung of a reminder this is. Positive = days BEFORE the membership''s end date (the expiry ladder, 0069). Zero = the expiry day itself (the ladder''s last rung, 0092). Negative = days AFTER it (the expired-member message, 0073). Part of the reminder dedupe identity alongside subscription_id/template_name/reminder_due_date.';

commit;
