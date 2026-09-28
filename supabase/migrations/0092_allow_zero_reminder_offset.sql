-- ===========================================================================
-- 0092 — Allow a reminder on the expiry day itself (offset 0).
--
-- 0069/0073 deliberately refused reminder_offset_days = 0 — "the expiry day
-- itself is never a rung either direction," since at the time nothing
-- messaged a member on their actual end_date. Owner decision, 2026-09-28:
-- the before-expiry ladder should now run through the expiry day itself
-- (previously stopped at 1 day before), so 0 needs to become a legitimate
-- rung of the ladder rather than a refused value.
--
-- This is purely relaxing the CHECK constraint the 0073 header already
-- documented as the "only schema change needed" for the negative
-- (after-expiry) case — the same reasoning applies here for the zero case.
-- No index change: (organization_id, subscription_id, template_name,
-- reminder_due_date, reminder_offset_days) already treats 0 like any other
-- offset value, it was only ever the CHECK stopping it from being written.
-- ===========================================================================

alter table public.whatsapp_messages
  drop constraint if exists whatsapp_messages_reminder_offset_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_reminder_offset_check
  check (reminder_offset_days is null or reminder_offset_days between -60 and 60);

comment on column public.whatsapp_messages.reminder_offset_days is
  'Which rung of a reminder this is. Positive = days BEFORE the membership''s end date (the expiry ladder, 0069). Zero = the expiry day itself (the ladder''s last rung, 0092). Negative = days AFTER it (the expired-member message, 0073). Part of the reminder dedupe identity alongside subscription_id/template_name/reminder_due_date.';
