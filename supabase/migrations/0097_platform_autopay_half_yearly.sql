-- Extends the already-applied 0095/0096 schema. DEV first.
-- Razorpay monthly / interval 6 means a full cycle charge every six months.
begin;

alter table public.platform_packages drop constraint recurring_cycle_supported;
alter table public.platform_packages add constraint recurring_cycle_supported check (
  (recurring_period is null and recurring_interval is null and recurring_total_count is null)
  or (recurring_period is not null and recurring_interval is not null and recurring_total_count is not null
      and ((recurring_period = 'monthly' and recurring_interval in (1,3,6))
        or (recurring_period = 'yearly' and recurring_interval = 1)))
);

-- Matches the existing catalogue's 180-day half-yearly term. Keep the same
-- ten-year mandate policy used by DEV setup: 20 six-month charges maximum.
-- This configures available cycles; owners must still authorize individually.
-- Do not change existing configured counts, prices, mappings or access dates.
update public.platform_packages
set recurring_period = 'monthly', recurring_interval = 6, recurring_total_count = 20
where duration_days = 180 and status = 'active' and is_purchasable
  and recurring_period is null and recurring_interval is null and recurring_total_count is null;

commit;
