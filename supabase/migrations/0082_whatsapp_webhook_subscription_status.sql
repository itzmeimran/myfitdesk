-- ===========================================================================
-- 0082 — Make the managed WhatsApp webhook subscription's own outcome
--        observable, instead of only a console.error in Vercel function logs.
--
-- Reported symptom: payment receipts fail to send ("This message template
-- doesn't exist") and the Health panel shows "Webhook: No delivery-status
-- events received yet" with no way to tell whether that means "Meta was
-- never even asked to send events here" versus "asked, but Meta rejected the
-- subscription" versus "subscribed fine, but the App Dashboard's own Webhook
-- Callback URL was never configured so Meta has nowhere to send them."
--
-- ensureManagedWebhookSubscription (sender-resolution.ts) already calls
-- Meta's POST /{waba_id}/subscribed_apps before every managed send, but its
-- result — success or the exact Meta error — was only ever console.error'd,
-- never persisted anywhere the dashboard could read. This closes that gap
-- the same way 0076 closed it for the cron/queue-drain machinery: one more
-- pair of columns on the existing platform-wide singleton (this is the
-- shared managed sender's own subscription, equally true for every org,
-- never tenant data).
--
-- The write path is the important part. The columns 0076 already added to
-- this table (last_queue_drain_at, etc.) are only ever written by the cron
-- routes' service-role client, so 0076 deliberately gave the table NO
-- insert/update policy for any client role at all. But the call site that
-- actually needs to record a subscription outcome is NOT only the cron —
-- it is every single/auto-receipt send too (messaging-service.ts's
-- sendWhatsAppMessage, called from recordPaymentCore/confirmPayment's
-- after()), which runs with the caller's own RLS-scoped client, not
-- service-role. A plain client-side upsert from that path would be silently
-- refused by RLS (upsertPlatformStatus swallows the error, so it would look
-- like this fix did nothing rather than raising an error). So this needs
-- the same shape every other "RLS session needs one narrowly-scoped
-- elevated write" case in this app already uses (consume_whatsapp_credits,
-- sell_membership_write, attach_invoice_number, …): a SECURITY DEFINER
-- function any authenticated session can call, not a relaxed table policy.
-- ===========================================================================

alter table public.whatsapp_platform_status
  add column if not exists managed_webhook_subscribed_at timestamptz,
  add column if not exists managed_webhook_subscription_error text;

comment on column public.whatsapp_platform_status.managed_webhook_subscribed_at is
  'When this app last successfully confirmed with Meta (POST /{waba_id}/subscribed_apps) that it is subscribed to receive webhook events for the managed WABA. Null means never confirmed. A non-null value does not by itself prove Meta is actually delivering events — the App Dashboard''s own Webhook Callback URL/Verify Token must also be configured for that; see whatsapp_integrations.last_webhook_at for proof events have actually arrived.';
comment on column public.whatsapp_platform_status.managed_webhook_subscription_error is
  'The most recent error message from Meta when subscribing the app to the managed WABA''s webhook events failed (e.g. invalid token, missing whatsapp_business_management permission). Cleared to null the next time the subscription attempt succeeds. Null alongside managed_webhook_subscribed_at also null means it has simply never been attempted yet (no managed send has happened).';

-- No tenant scoping is possible or needed here — this is the one global row
-- (id = 'singleton') and both new columns describe the shared managed
-- sender's own state, identical for every organization on this deployment.
-- `authenticated` is deliberately broad, matching whatsapp_platform_status's
-- own existing select policy ("Readable by any signed-in user, no tenant
-- data whatsoever" — see 0076); the worst a malicious authenticated caller
-- could do with this function is overwrite this one observability row with
-- a bogus message, which is the same class of nuisance the table's already-
-- open read policy already accepts, not a new exposure.
create or replace function public.record_managed_webhook_subscription(
  p_ok boolean,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
begin
  insert into public.whatsapp_platform_status (id, managed_webhook_subscribed_at, managed_webhook_subscription_error, updated_at)
    values (
      'singleton',
      case when p_ok then now() else null end,
      case when p_ok then null else p_error end,
      now()
    )
  on conflict (id) do update
    set managed_webhook_subscribed_at = case when p_ok then now() else whatsapp_platform_status.managed_webhook_subscribed_at end,
        managed_webhook_subscription_error = case when p_ok then null else p_error end,
        updated_at = now();
end;
$$;

-- Both revokes, per the trap this project has now hit repeatedly (0038,
-- 0040, 0052, 0056, 0063, 0079): revoking from `anon` alone is a no-op
-- because EXECUTE is granted to PUBLIC by default, and revoking from
-- `public` alone is also not enough because Supabase's default privileges
-- add explicit per-role grants at creation time. Confirm with
-- has_function_privilege afterwards.
revoke all on function public.record_managed_webhook_subscription(boolean, text) from public, anon;
grant execute on function public.record_managed_webhook_subscription(boolean, text) to authenticated, service_role;
