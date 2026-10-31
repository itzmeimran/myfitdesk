-- READ ONLY. Verifies the platform subscription grace window introduced by
-- migration 0159 and shows the effective access state of every gym.

with checks as (
  select
    'grace_days default is 2'::text as check_name,
    coalesce(
      (
        select pg_get_expr(d.adbin, d.adrelid) = '2'
        from pg_attribute a
        join pg_attrdef d
          on d.adrelid = a.attrelid
         and d.adnum = a.attnum
        where a.attrelid = 'public.organization_subscriptions'::regclass
          and a.attname = 'grace_days'
      ),
      false
    ) as passed
  union all
  select
    'all existing subscriptions use 2 days',
    not exists (
      select 1
      from public.organization_subscriptions
      where grace_days is distinct from 2
    )
), access_states as (
  select
    o.name as organization_name,
    s.status as stored_status,
    s.current_period_end,
    s.grace_days,
    s.current_period_end + make_interval(days => s.grace_days) as read_only_from,
    case
      when now() < s.current_period_end then
        case when s.status = 'trialing' then 'trialing' else 'active' end
      when now() < s.current_period_end + make_interval(days => s.grace_days) then 'grace'
      else 'read_only'
    end as effective_access
  from public.organization_subscriptions s
  join public.organizations o on o.id = s.organization_id
)
select check_name, passed, null::text as details
from checks
union all
select
  'Oxygen Gym is read-only after the two-day grace',
  effective_access = 'read_only',
  format(
    'state=%s; read_only_from=%s; grace_days=%s',
    effective_access,
    read_only_from,
    grace_days
  )
from access_states
where organization_name = 'The Oxygen Gym'
order by check_name;
