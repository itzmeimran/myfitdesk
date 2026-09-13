-- ===========================================================================
-- VERIFY: migration 0069 (WhatsApp auto notifications)
--
-- Run this in the Supabase SQL Editor AFTER 0069_combined.sql.
--
-- Strictly READ-ONLY. It inserts nothing, updates nothing and deletes nothing,
-- so it is safe against the live database and safe to re-run. It inspects the
-- catalog and counts existing rows; it never fabricates test data.
--
-- Read the first result set: every row must say PASS. Anything saying FAIL
-- names what is missing. The three result sets after it are informational —
-- they show the actual index definitions and the current per-gym switch state,
-- which is what you want to eyeball rather than take on trust.
-- ===========================================================================

-- ── 1. The checks ──────────────────────────────────────────────────────────
with col as (
  select table_name, column_name, data_type
    from information_schema.columns
   where table_schema = 'public'
),
con as (
  select conname, pg_get_constraintdef(oid) as def, conrelid::regclass::text as tbl
    from pg_constraint
   where connamespace = 'public'::regnamespace
),
idx as (
  select indexname, indexdef, tablename
    from pg_indexes
   where schemaname = 'public'
),
checks as (
  select 1 as ord,
         'whatsapp_integrations.auto_notifications_enabled exists' as check_name,
         exists (select 1 from col where table_name = 'whatsapp_integrations'
                   and column_name = 'auto_notifications_enabled') as ok,
         'the master switch for every automated send' as detail

  union all select 2,
         'whatsapp_messages.subscription_id exists',
         exists (select 1 from col where table_name = 'whatsapp_messages' and column_name = 'subscription_id'),
         'which membership a reminder is about'

  union all select 3,
         'whatsapp_messages.reminder_offset_days exists',
         exists (select 1 from col where table_name = 'whatsapp_messages' and column_name = 'reminder_offset_days'),
         'which rung of the 3/2/1 ladder'

  union all select 4,
         'whatsapp_messages.payment_id exists',
         exists (select 1 from col where table_name = 'whatsapp_messages' and column_name = 'payment_id'),
         'which payment an automatic receipt is for'

  union all select 5,
         'status check accepts ''skipped''',
         exists (select 1 from con where conname = 'whatsapp_messages_status_check' and def like '%skipped%'),
         'never attempted, never charged - excluded from the dedupe indexes'

  union all select 6,
         'origin check accepts ''auto_receipt''',
         exists (select 1 from con where conname = 'whatsapp_messages_origin_check' and def like '%auto_receipt%'),
         'automatic payment receipts'

  union all select 7,
         'reminder_offset_days is range-checked 1-60',
         exists (select 1 from con where conname = 'whatsapp_messages_reminder_offset_check'),
         'offset 0 is refused - the expiry day is never a rung'

  union all select 8,
         'payments has a (id, organization_id) unique key',
         exists (select 1 from con where conname = 'payments_id_organization_id_key' and def like 'UNIQUE%'),
         'what the composite tenancy FK below needs to exist at all'

  union all select 9,
         'whatsapp_messages -> member_subscriptions composite FK',
         exists (select 1 from con where conname = 'whatsapp_messages_subscription_fk'),
         'a row can never reference another gym''s membership'

  union all select 10,
         'whatsapp_messages -> payments composite FK',
         exists (select 1 from con where conname = 'whatsapp_messages_payment_fk'),
         'a row can never reference another gym''s payment'

  union all select 11,
         'reminder dedupe index exists',
         exists (select 1 from idx where indexname = 'whatsapp_messages_reminder_dedupe_uq'),
         'the whole "a duplicate cron run must not double-send" guarantee'

  union all select 12,
         'reminder dedupe index is keyed on subscription + offset',
         exists (select 1 from idx where indexname = 'whatsapp_messages_reminder_dedupe_uq'
                   and indexdef like '%subscription_id%' and indexdef like '%reminder_offset_days%'),
         'without the offset the 3-day ladder collapses back to one message'

  union all select 13,
         'reminder dedupe index no longer keys on member_id',
         not exists (select 1 from idx where indexname = 'whatsapp_messages_reminder_dedupe_uq'
                       and indexdef like '%member_id%'),
         'the pre-0069 key, replaced - keyed on member it collided across plan groups'

  union all select 14,
         'reminder dedupe index excludes ''skipped'' rows',
         exists (select 1 from idx where indexname = 'whatsapp_messages_reminder_dedupe_uq'
                   and indexdef like '%skipped%'),
         'so a reminder skipped for want of credits can be re-created later'

  union all select 15,
         'one-automatic-receipt-per-payment index exists',
         exists (select 1 from idx where indexname = 'whatsapp_messages_auto_receipt_uq'),
         'Razorpay sends payment.captured AND order.paid for one transaction'

  union all select 16,
         'member_subscriptions expiry-scan index exists',
         exists (select 1 from idx where indexname = 'member_subscriptions_expiry_scan_idx'),
         'stops the daily cron sequential-scanning every gym''s memberships'

  union all select 17,
         'whatsapp_messages pending-count index exists',
         exists (select 1 from idx where indexname = 'whatsapp_messages_org_pending_idx'),
         'the per-gym credit budget reads this once per run'

  union all select 18,
         'backfill left no gym with reminders on but automation off',
         not exists (select 1 from public.whatsapp_integrations
                      where expiry_reminder_enabled = true and auto_notifications_enabled = false),
         'every gym that already had expiry reminders keeps getting them'
)
select ord               as "#",
       case when ok then 'PASS' else 'FAIL' end as status,
       check_name,
       detail
  from checks
 order by ord;


-- ── 2. The index definitions, to read rather than trust ────────────────────
select indexname, indexdef
  from pg_indexes
 where schemaname = 'public'
   and indexname in (
     'whatsapp_messages_reminder_dedupe_uq',
     'whatsapp_messages_auto_receipt_uq',
     'member_subscriptions_expiry_scan_idx',
     'whatsapp_messages_org_pending_idx'
   )
 order by indexname;


-- ── 3. Per-gym switch state ────────────────────────────────────────────────
-- Expiry reminders need status='connected' AND auto_notifications_enabled AND
-- expiry_reminder_enabled AND credits. Automatic receipts need everything
-- except expiry_reminder_enabled. `eligible_now` is the cron's own filter.
select o.name                                as gym,
       i.status,
       i.auto_notifications_enabled          as auto_on,
       i.expiry_reminder_enabled             as reminders_on,
       i.expiry_reminder_days                as ladder_height,
       coalesce(b.balance, 0)                as credits,
       (i.status = 'connected'
        and i.auto_notifications_enabled
        and i.expiry_reminder_enabled
        and coalesce(b.balance, 0) > 0)      as eligible_now
  from public.whatsapp_integrations i
  join public.organizations o on o.id = i.organization_id
  left join public.whatsapp_credit_balances b on b.organization_id = i.organization_id
 order by o.name;


-- ── 4. What the message log currently holds, by origin and status ──────────
-- All zeroes on a first run is correct and expected: nothing automatic has
-- been sent yet.
select origin,
       status,
       count(*) as messages,
       sum(credits_used) as credits_spent
  from public.whatsapp_messages
 group by origin, status
 order by origin, status;
