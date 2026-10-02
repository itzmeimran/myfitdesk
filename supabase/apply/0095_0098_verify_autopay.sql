-- READ ONLY. Run in DEV Supabase project pgedlnxuuelmtpmbkdwm after 0095-0098.
-- Replace the UUID below ONCE with your disposable DEV gym ORGANIZATION id,
-- not a package/cycle id. Without it, global setup checks still work.
-- The final SELECT is a summary. For individual sections, include BEGIN + SET
-- above and COMMIT below in the same selected SQL execution.
-- No API calls, payments, row updates, Vault values or raw payloads are emitted.
begin read only;
set local myfitdesk.verify_organization_id = '00000000-0000-0000-0000-000000000000';

-- 1. Database objects and cadence constraint. The definition must allow 1,3,6.
select to_regclass('public.platform_billing_operations') is not null as operations_table_present,
       has_schema_privilege('service_role', 'app', 'USAGE') as service_role_app_usage,
       to_regclass('public.platform_payments_pricing_review_idx') is not null as pricing_review_index_present,
       to_regclass('public.platform_billing_operations_open_uq') is not null as one_open_setup_index_present,
       to_regclass('public.platform_payments_recurring_period_uq') is not null as recurring_period_dedupe_index_present;

select pg_get_constraintdef(oid) as supported_cadence_constraint
from pg_constraint
where conrelid = 'public.platform_packages'::regclass and conname = 'recurring_cycle_supported';

-- All listed RPCs should appear; anon/authenticated EXECUTE should be false.
with expected(name) as (values
  ('reserve_platform_autopay'), ('prepare_platform_autopay_repricing'),
  ('claim_platform_autopay_price_changes'), ('confirm_platform_pricing_refund'),
  ('reserve_platform_renewal_plan'), ('claim_platform_renewal_plan'),
  ('finish_platform_renewal_plan'), ('claim_platform_billing_event'),
  ('sync_platform_autopay'), ('settle_platform_recurring_charge'), ('settle_platform_manual_payment')
)
select e.name, p.oid is not null as present,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_can_execute
from expected e
left join pg_namespace n on n.nspname = 'public'
left join pg_proc p on p.pronamespace = n.oid and p.proname = e.name
order by e.name;

-- Private helper EXECUTE also stays service-only. 0098 fixes schema USAGE;
-- it does not grant helper execution to browser roles or expose app to REST.
select p.proname as private_helper, has_function_privilege('service_role', p.oid, 'EXECUTE') as service_can_execute,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'app' and p.proname in ('platform_renewal_price','prepare_platform_autopay_repricing','sync_platform_autopay_base')
order by p.proname;

-- 2. Catalogue readiness. Matching rows should have cadence_ready=true.
-- Counts normally: monthly 120, quarterly 40, half-yearly 20, annual 10.
-- Null TEST plan ids are NORMAL before first Enable AutoPay. Current offer
-- prices can differ from price_minor; checkout uses current_amount_minor.
with expected(duration_days, period, interval_count) as (
  values (30, 'monthly', 1), (90, 'monthly', 3), (180, 'monthly', 6), (365, 'yearly', 1)
)
select p.id, p.name, p.plan_id, p.billing_period, p.duration_days,
       p.price_minor as list_amount_minor,
       case when p.plan_id is null then p.price_minor else eff.effective_price_minor end as current_amount_minor,
       p.currency, p.recurring_period, p.recurring_interval, p.recurring_total_count,
       p.razorpay_plan_test_id,
       case when e.duration_days is null then null else
         coalesce(p.recurring_period = e.period and p.recurring_interval = e.interval_count
           and p.recurring_total_count > 0, false) end as cadence_ready,
       case when p.plan_id is null then true else pl.status = 'active' and pl.is_purchasable end as plan_purchasable
from public.platform_packages p
left join expected e on e.duration_days = p.duration_days
left join public.plans pl on pl.id = p.plan_id
left join lateral public.plan_effective_price(p.id) eff on p.plan_id is not null
where p.status = 'active' and p.is_purchasable
order by p.sort_order, p.name, p.duration_days;

-- 3. Price-change worker. After 0101 it uses the event dispatcher and is
-- inactive when idle; an active calendar timer means a response check, retry,
-- or future offer boundary is pending. These booleans reveal no secret values.
select jobid, jobname, schedule, active
from cron.job where jobname = 'reconcile-platform-autopay-prices';

select coalesce(bool_or(name = 'myfitdesk_base_url'
         and decrypted_secret ~ '^https://dev[.]myfitdesk[.]app/?$'), false) as dev_base_url_matches,
       coalesce(bool_or(name = 'cron_secret' and length(trim(decrypted_secret)) > 0), false) as cron_secret_present,
       coalesce(bool_or(name = 'vercel_protection_bypass' and length(trim(decrypted_secret)) > 0), false) as automation_bypass_present
from vault.decrypted_secrets
where name in ('myfitdesk_base_url', 'cron_secret', 'vercel_protection_bypass');

-- Cron success means HTTP was queued, not that the route returned 200. Confirm
-- /api/cron/billing-autopay responses in the application's API/Vercel logs too.
select r.jobid, r.status, r.start_time, r.end_time
from cron.job_run_details r join cron.job j on j.jobid = r.jobid
where j.jobname = 'reconcile-platform-autopay-prices'
order by r.start_time desc limit 20;

-- 4. Selected gym: paid dates remain unchanged on mandate authorization.
select organization_id, package_id, status, current_period_start, current_period_end,
       auto_renew, provider_subscription_id, provider_plan_id, recurring_environment,
       recurring_status, mandate_status, recurring_payment_method, next_billing_at,
       cancel_at_period_end, cancelled_at, recurring_cancel_requested_at,
       last_successful_payment_at, last_failed_payment_at, recurring_failure_code,
       renewal_price_minor, renewal_currency, renewal_price_effective_at, renewal_price_status, renewal_price_error
from public.organization_subscriptions
where organization_id = current_setting('myfitdesk.verify_organization_id')::uuid;

select id, organization_id, package_id, environment, provider_plan_id,
       provider_subscription_id, state, amount_minor, currency, start_at, created_at,
       price_change_amount_minor, price_change_currency, price_change_effective_at, price_change_requested_at,
       price_change_status, price_change_started_at, price_change_checked_at, price_change_error, price_change_notice_claimed_at
from public.platform_billing_operations
where organization_id = current_setting('myfitdesk.verify_organization_id')::uuid
order by created_at desc;

select id, status, amount_minor, currency, provider_payment_id, provider_subscription_id,
       provider_invoice_id, provider_order_id, invoice_number, period_start, period_end,
       paid_at, receipt_claimed_at, pricing_review_required
from public.platform_payments
where organization_id = current_setting('myfitdesk.verify_organization_id')::uuid
order by created_at desc;

select organization_id, saas_receipts_enabled
from public.owner_whatsapp_automation_settings
where organization_id = current_setting('myfitdesk.verify_organization_id')::uuid;

select id, origin, notification_type, recipient_role, status, idempotency_key,
       template_name, meta_message_id, scheduled_for, sent_at
from public.whatsapp_messages
where organization_id = current_setting('myfitdesk.verify_organization_id')::uuid
  and notification_type = 'saas_subscription_receipt'
order by scheduled_for desc;

select action, table_name, record_id, "after"->>'event' as event, at
from public.audit_log
where organization_id = current_setting('myfitdesk.verify_organization_id')::uuid
  and "after"->>'event' like 'autopay.%'
order by at desc limit 50;

-- 5. Every duplicate check should return ZERO rows.
select provider_payment_id, count(*) as copies
from public.platform_payments where provider_payment_id is not null
group by provider_payment_id having count(*) > 1;

select provider_subscription_id, period_start, count(*) as copies
from public.platform_payments where provider_subscription_id is not null and status = 'succeeded'
group by provider_subscription_id, period_start having count(*) > 1;

select organization_id, count(*) as open_operations
from public.platform_billing_operations where state in ('reserved','submitted','linked')
group by organization_id having count(*) > 1;

select organization_id, idempotency_key, count(*) as copies
from public.whatsapp_messages
where origin = 'owner_notification' and notification_type = 'saas_subscription_receipt'
group by organization_id, idempotency_key having count(*) > 1;

-- 6. Recent platform webhook deliveries. No raw payloads or signatures.
select id, event_type, provider_event_id, signature_verified, received_at,
       processing_started_at, processed_at, processing_error
from public.payment_provider_events
where provider = 'razorpay' and provider_event_id like 'platform:%'
order by received_at desc limit 50;

-- 7. Final summary shown by SQL Editors that display only the last result.
-- Before authorization, gym state may be null and payment counts zero: normal.
with cadence(duration_days, period, interval_count) as (
  values (30, 'monthly', 1), (90, 'monthly', 3), (180, 'monthly', 6), (365, 'yearly', 1)
), configured as (
  select p.duration_days, coalesce(p.recurring_period = c.period and p.recurring_interval = c.interval_count
    and p.recurring_total_count > 0, false) as ready
  from public.platform_packages p join cadence c on c.duration_days = p.duration_days
  where p.status = 'active' and p.is_purchasable
), gym as (
  select * from public.organization_subscriptions
  where organization_id = current_setting('myfitdesk.verify_organization_id')::uuid
)
select jsonb_build_object(
  'service_role_app_usage', has_schema_privilege('service_role', 'app', 'USAGE'),
  'half_yearly_constraint_ready', exists(select 1 from pg_constraint where conrelid = 'public.platform_packages'::regclass
    and conname = 'recurring_cycle_supported' and pg_get_constraintdef(oid) ~ '\m6\M'),
  'configured_cycle_counts', jsonb_build_object(
    'monthly', (select count(*) from configured where duration_days = 30 and ready),
    'quarterly', (select count(*) from configured where duration_days = 90 and ready),
    'half_yearly', (select count(*) from configured where duration_days = 180 and ready),
    'annual', (select count(*) from configured where duration_days = 365 and ready)),
  'unconfigured_supported_cycles', (select count(*) from configured where not ready),
  'price_worker_configured', exists(select 1 from cron.job where jobname = 'reconcile-platform-autopay-prices'
    and command = 'select app.dispatch_platform_autopay_prices();'),
  'dev_worker_base_url_matches', coalesce((select bool_or(decrypted_secret ~ '^https://dev[.]myfitdesk[.]app/?$')
    from vault.decrypted_secrets where name = 'myfitdesk_base_url'), false),
  'gym_uuid_supplied', current_setting('myfitdesk.verify_organization_id') <> '00000000-0000-0000-0000-000000000000',
  'gym_found', exists(select 1 from gym),
  'gym_recurring_environment', (select recurring_environment from gym),
  'gym_mandate_status', (select mandate_status from gym),
  'gym_recurring_status', (select recurring_status from gym),
  'gym_pricing_review_payments', (select count(*) from public.platform_payments
    where organization_id = current_setting('myfitdesk.verify_organization_id')::uuid and status = 'succeeded' and pricing_review_required),
  'duplicate_groups', jsonb_build_object(
    'payments', (select count(*) from (select provider_payment_id from public.platform_payments where provider_payment_id is not null group by provider_payment_id having count(*) > 1) d),
    'recurring_periods', (select count(*) from (select provider_subscription_id, period_start from public.platform_payments where provider_subscription_id is not null and status = 'succeeded' group by provider_subscription_id, period_start having count(*) > 1) d),
    'open_setups', (select count(*) from (select organization_id from public.platform_billing_operations where state in ('reserved','submitted','linked') group by organization_id having count(*) > 1) d),
    'whatsapp_receipts', (select count(*) from (select organization_id, idempotency_key from public.whatsapp_messages where origin = 'owner_notification' and notification_type = 'saas_subscription_receipt' group by organization_id, idempotency_key having count(*) > 1) d)),
  'note', 'Database checks only. Verify TEST credentials, webhook reachability, HTTP worker responses and a real TEST renewal separately.'
) as autopay_verification;

commit;
