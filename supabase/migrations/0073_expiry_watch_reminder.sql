-- ===========================================================================
-- 0073 — Expiry Watch: an automatic "membership expired" WhatsApp message,
--        independent of the existing before-expiry ladder (0069).
--
-- The reminder ladder (expiry_reminder_enabled/_days) only ever messages a
-- member BEFORE their membership lapses — nothing in this app has ever
-- automatically messaged someone AFTER their end date, only the manual,
-- owner-triggered Bulk Reminders "expired" category (0059). This adds a
-- second, independent switch for exactly that: one automatic
-- `membership_expired` message per membership, RECENTLY_EXPIRED_DAYS
-- (src/core/membership/status.ts) after its end date.
--
-- Reuses the existing reminder machinery rather than inventing a parallel
-- one: same whatsapp_messages queue, same reminder_due_date/
-- reminder_offset_days identity 0069 already built, same dedupe index, same
-- credit-budget/renewed-member/no-phone skip logic. The only schema change
-- needed is the switch itself and relaxing the offset check to allow a
-- negative value — "days AFTER expiry" — alongside the ladder's existing
-- positive "days BEFORE expiry" rungs. 0 stays refused either way: the
-- expiry day itself is never a rung in either direction.
-- ===========================================================================

alter table public.whatsapp_integrations
  add column if not exists expired_reminder_enabled boolean not null default false;

comment on column public.whatsapp_integrations.expired_reminder_enabled is
  'Send one automatic WhatsApp "membership expired" message per membership, RECENTLY_EXPIRED_DAYS (src/core/membership/status.ts) after its end date. Independent of expiry_reminder_enabled (the before-expiry ladder) — a gym can run either, both, or neither. Requires auto_notifications_enabled.';

alter table public.whatsapp_messages
  drop constraint if exists whatsapp_messages_reminder_offset_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_reminder_offset_check
  check (
    reminder_offset_days is null
    or (reminder_offset_days between -60 and 60 and reminder_offset_days <> 0)
  );

comment on column public.whatsapp_messages.reminder_offset_days is
  'Which rung of a reminder this is. Positive = days BEFORE the membership''s end date (the expiry ladder, 0069). Negative = days AFTER it (the expired-member message, 0073). Never 0 — the expiry day itself is not a rung either direction. Part of the reminder dedupe identity alongside subscription_id/template_name/reminder_due_date.';
