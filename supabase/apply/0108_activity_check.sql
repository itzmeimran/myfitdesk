-- READ ONLY: an optional snapshot, not a migration or worker trigger.
-- Run in the chosen project's SQL Editor before and after a quiet test window.
-- Actual HTTP invocation counts and Active CPU must be checked in Vercel.
with queue_work as (
  select count(*) filter (where status = 'queued') as waiting_messages,
    count(*) filter (where status = 'processing') as processing_messages,
    count(*) filter (where status = 'queued' and greatest(
      coalesce(scheduled_for, '-infinity'::timestamptz),
      coalesce(next_attempt_at, '-infinity'::timestamptz)) <= now()) as messages_due_now
  from public.whatsapp_messages
  where direction = 'outbound' and status in ('queued', 'processing')
), campaign_work as (
  select count(*) filter (where status = 'scheduled') as scheduled_campaigns,
    count(*) filter (where status = 'scheduled' and scheduled_at <= now()) as campaigns_due_now,
    count(*) filter (where status = 'queuing') as campaigns_being_prepared
  from public.bulk_communication_runs where status in ('scheduled', 'queuing')
), owner_work as (
  select count(*) as owner_records,
    count(*) filter (where least(daily_at, credit_at) <= now()
      and (claimed_at is null or claimed_at < now() - interval '5 minutes')) as owners_due_now,
    count(*) filter (where claimed_at is not null) as claimed_owners,
    min(least(daily_at, credit_at)) as next_owner_due
  from app.whatsapp_owner_due
), timers as (
  select jobname, active, schedule,
    command like 'select app.dispatch_whatsapp_work(%' as dispatch_timer,
    command = 'select app.recover_whatsapp_dispatch();' as database_only_recovery
  from cron.job where jobname in ('drain-whatsapp-queue',
    'process-whatsapp-scheduled-campaigns', 'discover-owner-whatsapp-notifications',
    'recover-whatsapp-dispatch') order by jobname
), dispatch as (
  select lane, request_id is not null as request_in_flight,
    wake_at, failures, last_status, last_error
  from app.whatsapp_dispatch order by lane
)
select jsonb_build_object(
  'checked_at_ist', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') || ' IST',
  'queue', (select to_jsonb(r) from queue_work r),
  'campaigns', (select to_jsonb(r) from campaign_work r),
  'owners', (select to_jsonb(r) from owner_work r),
  'timers', coalesce((select jsonb_agg(to_jsonb(r)) from timers r), '[]'::jsonb),
  'dispatch', coalesce((select jsonb_agg(to_jsonb(r)) from dispatch r), '[]'::jsonb)
) as activity_snapshot;
