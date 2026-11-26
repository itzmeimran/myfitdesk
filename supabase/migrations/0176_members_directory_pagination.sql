-- The Members directory keeps its existing RLS scope and date-only status rules.
-- Match src/core/membership/status.ts when changing current-term or coverage logic.
create index if not exists member_subscriptions_directory_term_idx
  on public.member_subscriptions (member_id, group_id, start_date, end_date desc)
  where deleted_at is null and status in ('active', 'frozen', 'expired');

create or replace function public.members_directory_page(
  p_organization_id uuid,
  p_branch_id uuid,
  p_today date,
  p_search text default null,
  p_status text default null,
  p_plan text default null,
  p_expiry_from date default null,
  p_expiry_to date default null,
  p_join_from date default null,
  p_join_to date default null,
  p_pending_payment boolean default false,
  p_sort text default 'newest',
  p_page_size integer default 50,
  p_page integer default 1,
  p_month_start timestamptz default null
) returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with recursive
  options as (
    select nullif(replace(btrim(p_search), '%', ''), '') as search,
           least(greatest(coalesce(p_page_size, 50), 1), 100) as page_size
  ),
  roster as materialized (
    select m.id, m.member_code, m.first_name, m.last_name, m.phone_e164, m.email,
           m.joined_on, m.created_at, coalesce(m.avatar_path, m.avatar_url) as avatar_source,
           btrim(m.first_name || ' ' || coalesce(m.last_name, '')) as member_name
    from public.members m cross join options o
    where m.organization_id = p_organization_id
      and m.branch_id = p_branch_id
      and m.status = 'active' and m.deleted_at is null
      and (o.search is null
        or m.first_name ilike '%' || o.search || '%'
        or m.last_name ilike '%' || o.search || '%'
        or m.phone_e164 ilike '%' || o.search || '%'
        or m.member_code ilike '%' || o.search || '%'
        or m.email::text ilike '%' || o.search || '%')
  ),
  picked as materialized (
    select r.*, term.id as subscription_id, term.status as subscription_status,
           term.plan_name_snapshot as plan_name, term.start_date, term.end_date, term.group_id
    from roster r
    left join lateral (
      select s.id, s.status, s.plan_name_snapshot, s.start_date, s.end_date, s.group_id
      from public.member_subscriptions s
      where s.member_id = r.id and s.organization_id = p_organization_id
        and s.branch_id = p_branch_id and s.deleted_at is null
        and s.status in ('active', 'frozen', 'expired')
      order by
        case when s.status = 'expired' then 2 when s.start_date > p_today then 1
             when s.end_date >= p_today then 0 else 2 end,
        case when s.status in ('active', 'frozen') and s.start_date > p_today then s.start_date end,
        s.end_date desc, s.id desc
      limit 1
    ) term on true
  ),
  coverage(member_id, group_id, ends_on) as (
    select p.id, p.group_id, p.end_date from picked p
    where p.subscription_status = 'active' and p.start_date <= p_today and p.end_date >= p_today
    union all
    select c.member_id, c.group_id, renewal.end_date
    from coverage c
    cross join lateral (
      select s.end_date
      from public.member_subscriptions s
      where s.member_id = c.member_id and s.organization_id = p_organization_id
        and s.branch_id = p_branch_id and s.deleted_at is null
        and s.status in ('active', 'frozen')
        and (c.group_id is null or s.group_id = c.group_id)
        and s.start_date = c.ends_on + 1 and s.end_date > c.ends_on
      order by s.end_date desc
      limit 1
    ) renewal
  ),
  coverage_ends as (
    select member_id, max(ends_on) as ends_on from coverage group by member_id
  ),
  -- The Active KPI includes any qualifying plan group across the branch,
  -- independent of directory search, just like tallyMembership.
  branch_terms as (
    select distinct on (s.member_id, s.group_id)
      s.member_id, s.group_id, s.status, s.start_date, s.end_date
    from public.member_subscriptions s
    join public.members m on m.id = s.member_id and m.organization_id = s.organization_id
    where s.organization_id = p_organization_id and s.branch_id = p_branch_id
      and s.deleted_at is null and s.status in ('active', 'frozen', 'expired')
      and m.deleted_at is null and m.status = 'active'
    order by s.member_id, s.group_id,
      case when s.status = 'expired' then 2 when s.start_date > p_today then 1
           when s.end_date >= p_today then 0 else 2 end,
      case when s.status in ('active', 'frozen') and s.start_date > p_today then s.start_date end,
      s.end_date desc, s.id desc
  ),
  branch_active as (
    select count(distinct b.member_id) as total
    from branch_terms b
    where b.status = 'frozen' or (
      b.status = 'active' and b.start_date <= p_today and (
        b.end_date > p_today or (b.end_date = p_today and exists (
          select 1 from public.member_subscriptions s
          where s.organization_id = p_organization_id and s.branch_id = p_branch_id
            and s.member_id = b.member_id and s.group_id is not distinct from b.group_id
            and s.deleted_at is null and s.status in ('active', 'frozen')
            and s.start_date = p_today + 1 and s.end_date > p_today
        ))
      )
    )
  ),
  annotated as materialized (
    select p.*, coalesce(c.ends_on, p.end_date) as ends_on,
      case
        when p.subscription_id is null then 'No plan'
        when p.subscription_status = 'frozen' then 'Frozen'
        when p.subscription_status = 'expired' then 'Expired'
        when p.start_date > p_today then 'No plan'
        when coalesce(c.ends_on, p.end_date) <= p_today then 'Expired'
        when coalesce(c.ends_on, p.end_date) <= p_today + 7 then 'Expiring'
        else 'Active'
      end as display_status
    from picked p left join coverage_ends c on c.member_id = p.id
  ),
  filtered as materialized (
    select m.* from annotated m
    where (p_status is null or m.display_status = p_status)
      and (p_plan is null or m.plan_name = p_plan)
      and (p_expiry_from is null or m.ends_on >= p_expiry_from)
      and (p_expiry_to is null or m.ends_on <= p_expiry_to)
      and (p_join_from is null or m.joined_on >= p_join_from)
      and (p_join_to is null or m.joined_on <= p_join_to)
      and (not coalesce(p_pending_payment, false) or exists (
        select 1 from public.payments p
        where p.member_id = m.id and p.organization_id = p_organization_id
          and p.branch_id = p_branch_id and p.status = 'pending_confirmation'
      ))
  ),
  bounds as (
    select count(f.id) as total, o.page_size,
           least(greatest(coalesce(p_page, 1), 1),
                 greatest(1, (count(f.id) + o.page_size - 1) / o.page_size)) as page
    from options o left join filtered f on true
    group by o.page_size
  ),
  ranked as (
    select f.*, row_number() over (order by
      case when p_sort = 'oldest' then f.joined_on end asc,
      case when p_sort in ('name_asc', 'oldest') then lower(f.member_name) end asc,
      case when p_sort = 'name_desc' then lower(f.member_name) end desc,
      case when p_sort = 'expiring_soon' then
        case when f.ends_on is null then 2 when f.ends_on <= p_today then 1 else 0 end end,
      case when p_sort = 'recently_expired' then
        case when f.ends_on is null then 2 when f.ends_on <= p_today then 0 else 1 end end,
      case when p_sort = 'recently_expired' and f.ends_on <= p_today then f.ends_on end desc,
      case when p_sort = 'expiring_soon' or (p_sort = 'recently_expired' and f.ends_on > p_today)
        then f.ends_on end asc,
      f.created_at desc, f.id desc
    ) as position
    from filtered f
  )
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'memberCode', m.member_code, 'name', m.member_name,
        'initials', upper(left(m.first_name, 1) || coalesce(left(m.last_name, 1), '')),
        'phone', m.phone_e164, 'email', m.email, 'status', m.display_status, 'planName', m.plan_name,
        'endsOn', m.ends_on, 'startsOn', case when m.start_date > p_today then m.start_date end,
        'joinedOn', m.joined_on, 'avatarSource', m.avatar_source,
        'subscriptionId', m.subscription_id, 'subscriptionStatus', m.subscription_status
      ) order by m.position)
      from ranked m where m.position > (b.page - 1) * b.page_size and m.position <= b.page * b.page_size
    ), '[]'::jsonb),
    'total', b.total,
    'page', b.page,
    'branchActive', (select total from branch_active),
    'revenueMinor', case when p_month_start is not null and app.is_owner(p_organization_id) then (
      select coalesce(sum(p.amount_minor), 0) from public.payments p
      where p.organization_id = p_organization_id and p.branch_id = p_branch_id
        and p.status = 'succeeded' and p.paid_at >= p_month_start
    ) end,
    'summary', (select jsonb_build_object(
      'total', count(*),
      'expiring', count(*) filter (where display_status = 'Expiring'),
      'expired', count(*) filter (where display_status = 'Expired'),
      'frozen', count(*) filter (where display_status = 'Frozen'),
      'planOptions', coalesce(jsonb_agg(distinct plan_name order by plan_name)
        filter (where plan_name is not null and plan_name <> ''), '[]'::jsonb)
    ) from annotated)
  ) from bounds b;
$$;

revoke all on function public.members_directory_page(uuid, uuid, date, text, text, text, date, date, date, date, boolean, text, integer, integer, timestamptz)
  from public, anon, service_role;
grant execute on function public.members_directory_page(uuid, uuid, date, text, text, text, date, date, date, date, boolean, text, integer, integer, timestamptz)
  to authenticated;
