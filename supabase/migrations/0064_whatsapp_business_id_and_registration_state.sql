-- 0064 — capture the Business Portfolio id, and record whether the phone
-- number was actually registered for Cloud API sending.
--
-- Embedded Signup associates a number with the WABA but does NOT enable it
-- for sending. Until POST /{phone_number_id}/register succeeds, every send
-- fails with Meta error 133010 ("Phone number not registered") — which is
-- why nothing could have sent on a freshly connected number before this.
-- Recording when it succeeded makes that state visible in Settings rather
-- than only discoverable by watching a send fail.
alter table public.whatsapp_integrations
  add column if not exists business_id text,
  add column if not exists phone_registered_at timestamptz;

comment on column public.whatsapp_integrations.business_id is
  'Meta Business Portfolio (owner_business_info.id) that owns this WABA. Captured at connect time; informational.';
comment on column public.whatsapp_integrations.phone_registered_at is
  'When POST /{phone_number_id}/register succeeded. Null means the number was never registered for Cloud API sending, which makes every send fail with Meta error 133010.';
