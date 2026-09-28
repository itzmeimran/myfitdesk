-- ===========================================================================
-- VERIFY: owner_whatsapp_automation_combined.sql
--
-- Run this in the Supabase SQL Editor AFTER
-- owner_whatsapp_automation_combined.sql.
--
-- Strictly READ-ONLY. Safe to re-run any time.
-- ===========================================================================

with checks as (
  select 1 as ord, 'whatsapp_messages.recipient_role exists' as check_name,
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'whatsapp_messages'
                    and column_name = 'recipient_role') as ok,
         'this is the column that was silently breaking Message History' as detail

  union all select 2, 'whatsapp_messages.notification_type exists',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'whatsapp_messages'
                    and column_name = 'notification_type'),
         'the other column the History query selects'

  union all select 3, 'whatsapp_messages.scheduled_for / idempotency_key / deep_link / web_fallback_url exist',
         (select count(*) from information_schema.columns
           where table_schema = 'public' and table_name = 'whatsapp_messages'
             and column_name in ('scheduled_for', 'idempotency_key', 'deep_link', 'web_fallback_url')) = 4,
         'the remaining 4 owner-notification columns'

  union all select 4, 'owner_whatsapp_automation_settings table exists',
         exists (select 1 from information_schema.tables
                  where table_schema = 'public' and table_name = 'owner_whatsapp_automation_settings'),
         'the Gym Owner Assistant preferences table'

  union all select 5, 'owner_whatsapp_automation_settings RLS enabled + forced',
         coalesce((select relrowsecurity and relforcerowsecurity
                     from pg_class where oid = 'public.owner_whatsapp_automation_settings'::regclass), false),
         'owner-only, per its own policies'

  union all select 6, 'owner_activity_state table exists',
         exists (select 1 from information_schema.tables
                  where table_schema = 'public' and table_name = 'owner_activity_state'),
         'backs the inactivity-alert automation'

  union all select 7, 'owner_activity_state RLS enabled + forced',
         coalesce((select relrowsecurity and relforcerowsecurity
                     from pg_class where oid = 'public.owner_activity_state'::regclass), false),
         'self-row-only, per its own policy'

  union all select 8, 'enqueue_owner_whatsapp_notifications is service_role-only',
         coalesce((select not has_function_privilege('authenticated', oid, 'execute')
                     and not has_function_privilege('anon', oid, 'execute')
                     and has_function_privilege('service_role', oid, 'execute')
                    from (select to_regprocedure('public.enqueue_owner_whatsapp_notifications(jsonb)') as oid) t
                   where t.oid is not null), false),
         'both revokes -- anon and authenticated must both be false'

  union all select 9, 'touch_owner_activity is authenticated-callable, not anon',
         coalesce((select has_function_privilege('authenticated', oid, 'execute')
                     and not has_function_privilege('anon', oid, 'execute')
                    from (select to_regprocedure('public.touch_owner_activity(uuid)') as oid) t
                   where t.oid is not null), false),
         'every owner session needs this; anon must not'

  union all select 10, 'claim_whatsapp_queue_batch still service_role-only',
         coalesce((select not has_function_privilege('authenticated', oid, 'execute')
                     and not has_function_privilege('anon', oid, 'execute')
                     and has_function_privilege('service_role', oid, 'execute')
                    from (select to_regprocedure('public.claim_whatsapp_queue_batch(integer,integer)') as oid) t
                   where t.oid is not null), false),
         'unchanged from migration 0063 -- this migration only adds scheduled_for to its WHERE clause'

  union all select 11, 'whatsapp_platform_status has the 3 new owner-notification columns',
         (select count(*) from information_schema.columns
           where table_schema = 'public' and table_name = 'whatsapp_platform_status'
             and column_name in ('last_owner_notification_scan_at', 'last_owner_notification_queued',
                                  'last_owner_notification_skipped')) = 3,
         'the new cron''s own observability'

  union all select 12, 'discover-owner-whatsapp-notifications cron job exists and is active',
         coalesce((select active from cron.job where jobname = 'discover-owner-whatsapp-notifications'), false),
         'runs every 15 minutes'

  union all select 13, 'every organization has a settings row',
         (select count(*) from public.organizations) =
         (select count(*) from public.owner_whatsapp_automation_settings),
         'the backfill insert must have covered every existing org, not just new ones'

  union all select 14, 'every active owner has an activity-state row',
         (select count(*) from public.staff_memberships
           where role = 'owner' and deletion_requested_at is null
             and coalesce(access_status, 'active') = 'active') =
         (select count(*) from public.owner_activity_state),
         'the backfill insert must have covered every existing active owner'
)
select case when ok then 'PASS' else '*** FAIL ***' end as result, check_name, detail
  from checks
 order by ord;

-- ── Behavioral: reproduce the exact Message History select and confirm it
--    now succeeds (this is the query that used to 42703 and get silently
--    swallowed into "0 messages") ─────────────────────────────────────────
select
  id, member_id, phone_number_e164, template_name, category, status,
  created_at, sent_at, delivered_at, read_at, origin, recipient_role,
  notification_type, credits_used, error_code, error_message,
  meta_message_id, attempts, max_attempts, next_attempt_at, sender_mode
from public.whatsapp_messages
where direction = 'outbound' and origin = 'auto_receipt'
order by created_at desc
limit 5;
