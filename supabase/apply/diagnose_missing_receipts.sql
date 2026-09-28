-- ===========================================================================
-- DIAGNOSTIC: why isn't a payment receipt showing in WhatsApp history?
--
-- Strictly READ-ONLY. Safe to run any time, as many times as you like.
-- Run each section and read the notes underneath it.
-- ===========================================================================

-- ── 1. Has the automatic receipt system EVER inserted a row, for anyone? ───
-- If this is empty, no payment has ever gone through the automatic path at
-- all -- whatever the member received before was sent by the manual "Share
-- receipt" WhatsApp button (which opens WhatsApp on your own device and is
-- never logged here, by design), not by MyFitDesk's own automatic system.
select w.id, w.organization_id, o.name as gym_name, w.status, w.created_at,
       w.locked_at, w.sent_at, w.error_code, w.error_message, w.credits_used
  from public.whatsapp_messages w
  join public.organizations o on o.id = w.organization_id
 where w.origin = 'auto_receipt'
 order by w.created_at desc
 limit 20;

-- ── 2. Every payment made in the last 24 hours, and whether it got a row ───
-- Left join: a payment with a NULL whatsapp row never even attempted a send.
-- A payment with a row but status != 'sent'/'delivered'/'read' shows exactly
-- what went wrong for that one payment.
select p.id as payment_id, p.organization_id, o.name as gym_name,
       p.status as payment_status, p.amount_minor, p.paid_at,
       m.first_name || ' ' || coalesce(m.last_name, '') as member_name,
       m.phone_e164,
       w.id as whatsapp_message_id, w.status as whatsapp_status,
       w.error_code, w.error_message, w.created_at as whatsapp_created_at
  from public.payments p
  join public.organizations o on o.id = p.organization_id
  left join public.members m on m.id = p.member_id
  left join public.whatsapp_messages w
    on w.payment_id = p.id and w.origin = 'auto_receipt'
 where p.created_at > now() - interval '24 hours'
 order by p.created_at desc
 limit 20;

-- ── 3. Your organization's current WhatsApp automation state, exactly as ───
--      resolveAutoNotificationState (the code) computes it
select o.id as organization_id, o.name as gym_name,
       wi.status as integration_status,
       wi.auto_notifications_enabled,
       wi.expiry_reminder_enabled,
       wcb.balance as credit_balance,
       wcr.credits_cost as utility_message_cost,
       case
         when wi.auto_notifications_enabled is not true then 'OFF -- the toggle itself is off'
         when coalesce(wcb.balance, 0) < coalesce(wcr.credits_cost, 1) then 'OFF -- not enough credits'
         else 'should be ON'
       end as expected_state
  from public.organizations o
  left join public.whatsapp_integrations wi on wi.organization_id = o.id
  left join public.whatsapp_credit_balances wcb on wcb.organization_id = o.id
  left join public.whatsapp_credit_rates wcr on wcr.category = 'utility'
 order by o.created_at desc
 limit 10;

-- ── 4. Confirm the 0091 UPDATE policy is really the live one ───────────────
select policyname, cmd, roles
  from pg_policies
 where schemaname = 'public' and tablename = 'whatsapp_messages'
 order by cmd;
