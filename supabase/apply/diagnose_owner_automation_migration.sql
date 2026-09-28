-- ===========================================================================
-- DIAGNOSTIC: how much of 20260927074316_owner_whatsapp_automation.sql has
-- actually landed on the live database?
--
-- Strictly READ-ONLY. Safe to re-run any time.
-- ===========================================================================
select 'owner_whatsapp_automation_settings table' as thing,
       exists (select 1 from information_schema.tables
                where table_schema = 'public' and table_name = 'owner_whatsapp_automation_settings') as present
union all
select 'owner_activity_state table',
       exists (select 1 from information_schema.tables
                where table_schema = 'public' and table_name = 'owner_activity_state')
union all
select 'whatsapp_messages.recipient_role column',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'whatsapp_messages' and column_name = 'recipient_role')
union all
select 'whatsapp_messages.notification_type column',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'whatsapp_messages' and column_name = 'notification_type')
union all
select 'whatsapp_messages.scheduled_for column',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'whatsapp_messages' and column_name = 'scheduled_for')
union all
select 'whatsapp_messages.idempotency_key column',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'whatsapp_messages' and column_name = 'idempotency_key')
union all
select 'whatsapp_messages.deep_link column',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'whatsapp_messages' and column_name = 'deep_link')
union all
select 'whatsapp_messages.web_fallback_url column',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'whatsapp_messages' and column_name = 'web_fallback_url')
union all
select 'enqueue_owner_whatsapp_notifications function',
       to_regprocedure('public.enqueue_owner_whatsapp_notifications(jsonb)') is not null
union all
select 'touch_owner_activity function',
       to_regprocedure('public.touch_owner_activity(uuid)') is not null
union all
select 'whatsapp_platform_status.last_owner_notification_scan_at column',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'whatsapp_platform_status'
                  and column_name = 'last_owner_notification_scan_at')
union all
select 'discover-owner-whatsapp-notifications cron job',
       exists (select 1 from cron.job where jobname = 'discover-owner-whatsapp-notifications');
