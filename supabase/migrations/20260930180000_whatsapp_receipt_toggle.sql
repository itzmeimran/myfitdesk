-- Automatic WhatsApp payment receipts get their own on/off switch.
--
-- Until now the receipt followed the master switch
-- (auto_notifications_enabled) alone, so a gym could not keep receipts on while
-- turning reminders off, or the reverse. The master switch still gates every
-- automatic send; this is a sub-switch beneath it, exactly like
-- expiry_reminder_enabled and expired_reminder_enabled.
--
-- Defaults to TRUE so every existing gym keeps sending receipts exactly as it
-- did the moment this lands — nobody's behaviour changes until they flip it.

alter table public.whatsapp_integrations
  add column if not exists receipt_enabled boolean not null default true;

comment on column public.whatsapp_integrations.receipt_enabled is
  'Sub-switch of auto_notifications_enabled: whether a succeeded payment automatically sends the member a WhatsApp receipt. Default true so existing gyms are unchanged.';
