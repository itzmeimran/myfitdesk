-- DEV ONLY: select Supabase project pgedlnxuuelmtpmbkdwm before executing.
-- Requires migrations 0095, 0096 and 0097. This is catalogue configuration, not a
-- migration. It does not enable mandates, charge owners or change paid dates.
-- Example mandate policy: up to 10 years (120 months / 40 quarters /
-- 20 half-years / 10 years).
-- Adjust these finite counts before running if you want a different policy.
-- The application creates/reuses the TEST Razorpay plan on Enable AutoPay;
-- no manually copied plan IDs or credentials are needed in this script.

begin;

with cadence(duration_days, period, interval_count, total_count) as (
  values (30, 'monthly', 1, 120),
         (90, 'monthly', 3, 40),
         (180, 'monthly', 6, 20),
         (365, 'yearly', 1, 10)
)
update public.platform_packages p
set recurring_period = c.period,
    recurring_interval = c.interval_count,
    recurring_total_count = c.total_count
from cadence c
where p.duration_days = c.duration_days
  and p.status = 'active'
  and p.is_purchasable
  and p.recurring_period is null
  and p.recurring_interval is null
  and p.recurring_total_count is null;

-- Custom durations remain manual-only in this implementation.
-- Existing configured cadence/counts and TEST/LIVE plan mappings are preserved.
select id, name, billing_period, duration_days, price_minor, currency,
       recurring_period, recurring_interval, recurring_total_count,
       razorpay_plan_test_id
from public.platform_packages
where status = 'active' and is_purchasable
order by sort_order, name, duration_days;

commit;
